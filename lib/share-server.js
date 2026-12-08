'use strict';

/**
 * Local Link 服务核心模块（CLI 与 Electron 共用）
 *
 *   const { start } = require('./lib/share-server');
 *   const app = await start({ root, port });
 *   app.port / app.urls / app.token / app.close()
 *
 * 路由（除另有说明外，均需携带访问码 token，位于查询串或 Authorization: Bearer）：
 *   GET  /                 上传页面
 *   GET  /api/list         文件列表
 *   GET  /api/info         服务信息（端口、局域网地址）
 *   GET  /qr?u=<url>       二维码 PNG
 *   PUT  /upload?name=xxx  上传（请求体为原始字节）
 *   GET  /d/<文件名>        下载（支持 Range 断点续传）
 *   DELETE /api/file?name= 删除
 */

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const MAX_GB = 8;              // 单文件上限
const IDLE_MS = 60 * 1000;     // 上传空闲超时（防慢速 body / Slowloris）

// 站点图标（内联，免额外文件依赖）
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0%" stop-color="#ffe6c7"/><stop offset="55%" stop-color="#ffb066"/><stop offset="100%" stop-color="#ff8a2a"/>
</linearGradient></defs>
<rect x="6" y="8" width="15" height="15" rx="4.5" fill="none" stroke="url(#g)" stroke-width="3.4"/>
<rect x="27" y="25" width="15" height="15" rx="4.5" fill="none" stroke="url(#g)" stroke-width="3.4"/>
<path d="M25.5 13.2c4.2-.6 7.3.6 8.6 3.2" fill="none" stroke="url(#g)" stroke-width="3.4" stroke-linecap="round"/>
<path d="M23 34.8c-4.2.6-7.3-.6-8.6-3.2" fill="none" stroke="url(#g)" stroke-width="3.4" stroke-linecap="round"/>
</svg>`;

/* ---------------- 工具函数 ---------------- */

function randomToken() {
  // 6 位数字访问码：手机上手输方便，配合登录限流足以抵挡暴力破解
  // （100 万种组合，每分钟 5 次尝试，穷举需约 380 年）
  return String(crypto.randomInt(100000, 1000000));
}

function safeName(raw) {
  if (!raw) return null;
  // 只保留最后一段文件名，杜绝 ../ 穿越
  let n = path.basename(String(raw).replace(/\\/g, '/'));
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim();
  n = n.replace(/[. ]+$/, ''); // Windows 尾随点/空格陷阱（report. / report  ）
  n = n.replace(/^\.+$/, '');  // 全为点的名字视为无效
  if (!n || n === '.' || n === '..') return null;
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + n;
  const ext = path.extname(n);
  const base = (path.basename(n, ext) || 'file').replace(/[. ]+$/, '').slice(0, 120) || 'file';
  const e = ext.replace(/[. ]+$/, '').slice(0, 20);
  return base + e;
}

function inside(root, p) {
  const rel = path.relative(root, p);
  // 只拦截真正的越界（rel === '..' 或以 '..' + 分隔符开头）。
  // 注意不能用 rel.startsWith('..')：Windows 下合法文件名如 '..report.txt'
  // 的 path.relative 结果就是 '..report.txt'，会被误判为越界。
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function fmtTime(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) {
        out.push({ address: n.address, iface: name });
      }
    }
  }
  // 192.168.x.x 通常才是 Wi-Fi 局域网，排前面
  out.sort((a, b) => (b.address.startsWith('192.168.') ? 1 : 0) - (a.address.startsWith('192.168.') ? 1 : 0));
  return out;
}

let qrModule = null;
function getQr() {
  if (qrModule !== null) return qrModule;
  try { qrModule = require('qrcode'); } catch (_) { qrModule = false; }
  return qrModule;
}

async function qrPng(text) {
  const q = getQr();
  if (!q) throw new Error('未安装 qrcode 模块');
  return q.toBuffer(text, { type: 'png', margin: 1, width: 420, errorCorrectionLevel: 'M' });
}

/* ---------------- 启动 ---------------- */

/**
 * @param {object} opts
 * @param {string} opts.root       文件保存目录（必需）
 * @param {number} [opts.port]     端口，默认 8787；被占用时自动 +1 尝试
 * @param {string} [opts.uiFile]   上传页面路径
 * @param {string} [opts.token]    访问码；缺省时自动生成随机 token
 * @param {boolean} [opts.noAuth]  设为 true 可关闭鉴权（不推荐，仅用于向后兼容）
 * @param {number} [opts.maxConnections]        最大连接数，默认 32
 * @param {number} [opts.maxConcurrentUploads]  同时上传数，默认 4
 * @param {(msg:string)=>void} [opts.onLog]
 * @param {(f:{name:string,size:number})=>void} [opts.onUpload]  单个文件上传完成回调
 * @param {()=>void} [opts.onReveal] 在文件管理器中打开目录回调
 * @returns {Promise<{port:number, root:string, urls:string[], token:string|null, server:http.Server, close:()=>Promise<void>}>}
 */
async function start(opts = {}) {
  const ROOT = path.resolve(opts.root || path.join(process.cwd(), 'shared'));
  const UI_FILE = opts.uiFile || path.join(__dirname, '..', 'upload-ui.html');
  const basePort = Number(opts.port || 8787);
  const TOKEN = opts.noAuth ? null : (opts.token || randomToken());
  // 会话标识：由访问码派生，写入 HttpOnly Cookie，避免把访问码本身暴露在页面里
  const SESSION = TOKEN
    ? crypto.createHash('sha256').update('lan-share::' + TOKEN).digest('hex').slice(0, 32)
    : null;
  const MAX_CONN = Number(opts.maxConnections || 32);
  const MAX_CONCURRENT = Number(opts.maxConcurrentUploads || 4);
  const onLog = opts.onLog || ((m) => console.log(m));
  const onUpload = opts.onUpload || (() => {});
  const onReveal = opts.onReveal || (() => {});
  let activeUploads = 0;

  await fsp.mkdir(ROOT, { recursive: true });

  /* 解析真实路径，防止符号链接指向共享目录之外 */
  async function resolveInside(p) {
    try {
      const realRoot = await fsp.realpath(ROOT);
      const realP = await fsp.realpath(p);
      return inside(realRoot, realP);
    } catch (_) {
      return false;
    }
  }

  /* 上传临时文件命名：以 . 开头 + 随机后缀，绝不与其它上传冲突 */
  function tmpPath(name) {
    const rand = Math.random().toString(36).slice(2, 8) + Date.now().toString(36);
    return path.join(ROOT, `.${name}.${rand}.part`);
  }

  /* 磁盘剩余空间（字节），无法获取返回 null */
  async function freeSpace(dir) {
    try {
      const s = await fsp.statfs(dir);
      return s.bavail * s.bsize;
    } catch (_) {
      return null;
    }
  }

  /* 把 tmp 原子落地到 target，目标已存在返回 false；跨平台不覆盖已有文件 */
  async function tryPlace(tmp, target) {
    try {
      // 硬链接：目标已存在则 EEXIST，原子且零拷贝（POSIX/Windows 通用）
      await fsp.link(tmp, target);
      await fsp.rm(tmp, { force: true });
      return true;
    } catch (err) {
      if (err.code === 'EEXIST') return false;
      // 不支持硬链接的文件系统（FAT32/部分网络盘）→ 退化为排他复制
      if (['EPERM', 'ENOSYS', 'EXDEV', 'ENOTSUP', 'EACCES', 'EMLINK'].includes(err.code)) {
        try {
          await fsp.copyFile(tmp, target, fs.constants.COPYFILE_EXCL);
          await fsp.rm(tmp, { force: true });
          return true;
        } catch (e2) {
          if (e2.code === 'EEXIST') return false;
          throw e2;
        }
      }
      throw err;
    }
  }

  /* 原子落地：冲突自动加序号，绝不覆盖已存在文件（跨平台安全） */
  async function finalizeUpload(tmp, name) {
    const ext = path.extname(name);
    const base = path.basename(name, ext);
    for (let i = 1; i < 5000; i++) {
      const target = path.join(ROOT, i === 1 ? name : `${base} (${i})${ext}`);
      if (!inside(ROOT, target)) continue;
      if (await tryPlace(tmp, target)) return target;
    }
    throw new Error('无法生成唯一文件名');
  }

  /* 上传守护流：真实字节限额 + 空闲超时（防超限与慢速 body） */
  function uploadGuardStream(limit, idleMs) {
    let size = 0;
    let timer = null;
    const guard = new Transform({
      transform(chunk, _enc, cb) {
        size += chunk.length;
        if (size > limit) {
          const e = new Error(`超过单文件上限 ${MAX_GB}GB`);
          e.code = 'LIMIT_EXCEEDED';
          return cb(e);
        }
        arm();
        cb(null, chunk);
      },
      final(cb) { disarm(); cb(); },
      destroy(err, cb) { disarm(); cb(err); },
    });
    function disarm() { if (timer) { clearTimeout(timer); timer = null; } }
    function arm() {
      disarm();
      timer = setTimeout(() => {
        const e = new Error('上传空闲超时');
        e.code = 'IDLE_TIMEOUT';
        guard.destroy(e);
      }, idleMs);
    }
    arm();
    return guard;
  }

  /* ---------------- 鉴权 ---------------- */

  function hostPart(host) {
    if (!host) return '';
    let h = String(host).trim();
    if (h.startsWith('[')) { const i = h.indexOf(']'); h = h.slice(1, i); }
    else { const i = h.indexOf(':'); if (i >= 0) h = h.slice(0, i); }
    return h.toLowerCase();
  }

  // 防 DNS rebinding：只允许本机 / 主机名 / 局域网 IP 的 Host
  function isAllowedHost(host) {
    const h = hostPart(host);
    if (!h) return true; // 无 Host 头（HTTP/1.0），本机工具场景放行
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
    if (h === os.hostname().toLowerCase()) return true;
    return lanAddresses().some((a) => a.address === h);
  }

  /* 解析 Cookie 头为对象 */
  function parseCookies(header) {
    const out = {};
    for (const part of String(header || '').split(';')) {
      const i = part.indexOf('=');
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      if (!k) continue;
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    }
    return out;
  }

  function sessionCookie(value, maxAgeSec) {
    // HttpOnly 防 JS 读取；SameSite=Lax 够用（局域网 IP 场景 Secure 不可用）
    const base = `lanshare_s=${value}; Path=/; HttpOnly; SameSite=Lax`;
    return maxAgeSec ? `${base}; Max-Age=${maxAgeSec}` : `${base}; Max-Age=0`;
  }

  function authOk(req, url) {
    if (!TOKEN) return true;
    // 1) Cookie 会话（手机登录后走这里，页面内所有请求自动携带）
    if (parseCookies(req.headers.cookie).lanshare_s === SESSION) return true;
    // 2) 查询串 access=访问码（扫码链接 / 手动输入）
    const q = url.searchParams;
    for (const k of ['access', 'token']) {
      if (q.get(k) === TOKEN) return true;
    }
    // 3) Authorization: Bearer <访问码 | 会话>
    const h = String(req.headers.authorization || '');
    if (h.startsWith('Bearer ')) {
      const v = h.slice(7).trim();
      if (v === TOKEN || v === SESSION) return true;
    }
    return false;
  }

  function accessUrl(addr, port) {
    const base = `http://${addr}:${port}/`;
    return TOKEN ? `${base}?access=${TOKEN}` : base;
  }
  function urlFor(port) {
    return lanAddresses().map((a) => accessUrl(a.address, port));
  }

  /* ---------------- 路由处理 ---------------- */

  async function handleList(req, res) {
    const entries = await fsp.readdir(ROOT, { withFileTypes: true });
    const files = [];
    for (const e of entries) {
      if (e.name.endsWith('.part')) continue; // 隐藏未完成的上传临时文件
      const full = path.join(ROOT, e.name);
      try {
        const st = await fsp.lstat(full); // lstat 不跟随符号链接
        if (!st.isFile()) continue;
        files.push({
          name: e.name,
          dir: false,
          size: st.size,
          mtime: st.mtimeMs,
          mtimeText: fmtTime(st.mtimeMs),
        });
      } catch (_) { /* 跳过无法读取的项 */ }
    }
    files.sort((a, b) => b.mtime - a.mtime);
    const total = files.reduce((s, f) => s + f.size, 0);
    json(res, 200, { files, count: files.length, total });
  }

  async function handleUpload(req, res, url) {
    const name = safeName(url.searchParams.get('name'));
    if (!name) return json(res, 400, { error: '文件名无效' });

    if (activeUploads >= MAX_CONCURRENT) {
      return json(res, 429, { error: '同时上传的文件过多，请稍后再试' });
    }

    const limit = MAX_GB * 1024 ** 3;

    // 快速拒绝明显超限的声明（真正的限制在字节计数流里）
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) {
      return json(res, 413, { error: `超过单文件上限 ${MAX_GB}GB` });
    }

    // 磁盘剩余空间检查
    const free = await freeSpace(ROOT);
    if (free !== null && free < Math.max(declared || 0, 100 * 1024 * 1024) + 50 * 1024 * 1024) {
      return json(res, 507, { error: '电脑磁盘空间不足' });
    }

    const tmp = tmpPath(name);
    const started = Date.now();
    let target = null;
    activeUploads++;
    try {
      await pipeline(req, uploadGuardStream(limit, IDLE_MS), fs.createWriteStream(tmp, { flags: 'wx' }));
      target = await finalizeUpload(tmp, name);
    } catch (err) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      if (err.code === 'LIMIT_EXCEEDED') {
        return json(res, 413, { error: err.message });
      }
      if (err.code === 'IDLE_TIMEOUT') {
        return json(res, 408, { error: '上传超时（连接空闲过久）' });
      }
      onLog(`上传失败: ${name} - ${err.message}`);
      return json(res, 500, { error: '写入失败: ' + err.message });
    } finally {
      activeUploads--;
    }

    let size = 0;
    try { size = (await fsp.stat(target)).size; } catch (_) {}
    const savedAs = path.basename(target);
    const secs = Math.max(0.001, (Date.now() - started) / 1000);
    onLog(`收到 ${savedAs}  ${(size / 1048576).toFixed(2)}MB  ${(size / 1048576 / secs).toFixed(2)}MB/s`);
    try { onUpload({ name: savedAs, size }); } catch (_) {}
    json(res, 200, { ok: true, name: savedAs, size, savedAs });
  }

  async function handleDownload(req, res, url) {
    let name;
    try {
      name = safeName(decodeURIComponent(url.pathname.slice(3)));
    } catch (_) {
      return json(res, 400, { error: '文件名无效' });
    }
    if (!name) return json(res, 400, { error: '文件名无效' });
    const full = path.join(ROOT, name);
    if (!inside(ROOT, full)) return json(res, 400, { error: '非法路径' });

    let st;
    try { st = await fsp.stat(full); } catch (_) { return json(res, 404, { error: '文件不存在' }); }
    if (!st.isFile()) return json(res, 404, { error: '不是一个文件' });
    if (!(await resolveInside(full))) return json(res, 403, { error: '非法路径' });

    const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Disposition': `attachment; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    };

    // Range 支持（断点续传）
    let start = 0, end = st.size - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const s = m[1] === '' ? null : parseInt(m[1], 10);
        const e = m[2] === '' ? null : parseInt(m[2], 10);
        if (s !== null && e !== null) { start = s; end = e; }
        else if (s !== null) { start = s; end = st.size - 1; }
        else if (e !== null) { start = Math.max(0, st.size - e); end = st.size - 1; }
        if (start > end || start >= st.size || end < 0) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
          return res.end();
        }
        end = Math.min(end, st.size - 1);
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
      }
    }
    headers['Content-Length'] = end - start + 1;
    res.writeHead(status, headers);

    const readStream = fs.createReadStream(full, { start, end });
    try {
      await pipeline(readStream, res); // pipeline 在客户端中断时自动销毁源流，杜绝 fd 泄漏
    } catch (_) {
      readStream.destroy();
      if (!res.writableEnded) res.destroy();
    }
  }

  async function handleDelete(req, res, url) {
    const name = safeName(url.searchParams.get('name'));
    if (!name) return json(res, 400, { error: '文件名无效' });
    const full = path.join(ROOT, name);
    if (!inside(ROOT, full)) return json(res, 400, { error: '非法路径' });
    try {
      const st = await fsp.lstat(full);
      if (!st.isFile()) return json(res, 400, { error: '只允许删除文件' });
      if (!(await resolveInside(full))) return json(res, 403, { error: '非法路径' });
    } catch (_) {
      return json(res, 404, { error: '文件不存在' });
    }
    try {
      await fsp.rm(full, { force: true });
      onLog(`已删除 ${name}`);
      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
  }

  /* ---------------- 服务 ---------------- */

  // 访问码失败限流：同一 IP 连续失败 5 次后锁 60 秒
  const failMap = new Map(); // ip -> { n, until }
  const FAIL_MAX = 5;
  const FAIL_LOCK_MS = 60 * 1000;

  function failState(ip) {
    const now = Date.now();
    const s = failMap.get(ip);
    if (!s) return { locked: false, left: FAIL_MAX };
    if (s.until && s.until > now) return { locked: true, wait: Math.ceil((s.until - now) / 1000) };
    if (s.until && s.until <= now) { failMap.delete(ip); return { locked: false, left: FAIL_MAX }; }
    return { locked: false, left: Math.max(0, FAIL_MAX - s.n) };
  }
  function failHit(ip) {
    const now = Date.now();
    const s = failMap.get(ip) || { n: 0, until: 0 };
    s.n += 1;
    if (s.n >= FAIL_MAX) { s.until = now + FAIL_LOCK_MS; s.n = 0; }
    failMap.set(ip, s);
  }
  function failClear(ip) { failMap.delete(ip); }

  function clientIp(req) {
    return (req.socket && req.socket.remoteAddress) || 'unknown';
  }

  async function readBody(req, limit = 4096) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { req.destroy(); return reject(new Error('body too large')); }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch (_) {
      return json(res, 400, { error: '无效请求' });
    }

    try {
      // 防 DNS rebinding
      if (!isAllowedHost(req.headers.host)) {
        return json(res, 403, { error: '非法 Host' });
      }

      const p = url.pathname;

      /* --- 登录接口（本身不要求已登录） --- */
      if (p === '/auth' && req.method === 'POST') {
        const ip = clientIp(req);
        const fs_ = failState(ip);
        if (fs_.locked) {
          return json(res, 429, { error: `尝试次数过多，请 ${fs_.wait} 秒后再试` });
        }
        let code = '';
        try {
          const raw = await readBody(req);
          code = String(JSON.parse(raw || '{}').code || '').trim();
        } catch (_) {
          return json(res, 400, { error: '请求格式错误' });
        }
        if (!TOKEN || code === TOKEN) {
          failClear(ip);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Set-Cookie': sessionCookie(SESSION, 30 * 24 * 3600),
            'Cache-Control': 'no-store',
          });
          return res.end(JSON.stringify({ ok: true }));
        }
        failHit(ip);
        const after = failState(ip);
        return json(res, 401, {
          error: after.left > 0 ? `访问码不正确，还可尝试 ${after.left} 次` : '访问码不正确',
        });
      }

      /* --- 页面本身不要求登录（页面内自带登录框，不含任何文件数据） --- */
      if (p === '/' || p === '/index.html') {
        // 扫码/带访问码的链接：种下会话 Cookie 后重定向，地址栏不再暴露访问码
        const q = url.searchParams;
        if (TOKEN && (q.get('access') === TOKEN || q.get('token') === TOKEN)) {
          failClear(clientIp(req));
          res.writeHead(302, {
            'Location': '/',
            'Set-Cookie': sessionCookie(SESSION, 30 * 24 * 3600),
            'Cache-Control': 'no-store',
          });
          return res.end();
        }
        const html = await fsp.readFile(UI_FILE);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(html);
      }

      /* 站点图标：登录页也能显示，不涉及任何文件数据，故不需鉴权 */
      if (p === '/favicon.svg' || p === '/favicon.ico') {
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
        });
        return res.end(FAVICON_SVG);
      }

      /* --- 以下全部需要登录 --- */
      if (!authOk(req, url)) {
        return json(res, 401, { error: '需要访问码', needAuth: true });
      }

      if (p === '/auth' && req.method === 'DELETE') {
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': sessionCookie('', 0),
          'Cache-Control': 'no-store',
        });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (p === '/api/list' && req.method === 'GET') return await handleList(req, res);
      if (p === '/api/info' && req.method === 'GET') {
        const port = server.address().port;
        const isLoopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
        return json(res, 200, {
          root: isLoopback ? ROOT : path.basename(ROOT), // 对远程请求脱敏绝对路径
          port,
          urls: urlFor(port),
        });
      }
      if (p === '/qr') {
        const port = server.address().port;
        const target = url.searchParams.get('u') || urlFor(port)[0] || `http://127.0.0.1:${port}`;
        try {
          const png = await qrPng(target);
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store' });
          return res.end(png);
        } catch (err) {
          return json(res, 500, { error: err.message });
        }
      }
      if (p === '/upload' && (req.method === 'PUT' || req.method === 'POST')) return await handleUpload(req, res, url);
      if (p.startsWith('/d/') && req.method === 'GET') return await handleDownload(req, res, url);
      if (p === '/api/file' && req.method === 'DELETE') return await handleDelete(req, res, url);
      if (p === '/api/reveal' && req.method === 'POST') {
        try { onReveal(); } catch (_) {}
        return json(res, 200, { ok: true });
      }

      json(res, 404, { error: 'not found' });
    } catch (err) {
      onLog(`请求出错: ${err.message}`);
      if (!res.headersSent) json(res, 500, { error: err.message });
      else res.end();
    }
  });

  server.maxConnections = MAX_CONN; // 限制总连接数
  server.requestTimeout = 0;        // 大文件上传不限制请求体总耗时
  server.headersTimeout = 30000;    // 30 秒收不齐请求头即断开
  server.timeout = 0;
  server.keepAliveTimeout = 5000;

  // 端口被占用时自动往后找，最多试 20 个
  const listen = (port, tries = 0) => new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      if (err.code === 'EADDRINUSE' && tries < 20) resolve(listen(port + 1, tries + 1));
      else reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });

  const port = await listen(basePort);

  return {
    port,
    root: ROOT,
    urls: urlFor(port),
    token: TOKEN,
    server,
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      // 强制断开 keep-alive 连接，避免关闭卡住
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    }),
  };
}

module.exports = { start, lanAddresses, safeName, MAX_GB, randomToken };
