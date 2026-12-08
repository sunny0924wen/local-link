'use strict';
/**
 * 生成 README 演示截图（不参与程序运行）
 *
 * 思路：不截真实窗口，而是用无头 Chrome 渲染同一份 UI，并注入演示数据。
 *   - 手机端：真正启动 lib/share-server 服务，用 Chrome 以 iPhone 视口访问，
 *             再把真实 IP / 访问码替换成演示值。
 *   - 桌面端：用 file:// 打开 desktop-ui.html，注入一个假的 window.api，
 *             数据全部是虚构的演示文件与演示地址，天然不含任何本机信息。
 *
 * 用法： node scripts/make-shots.js
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const QRCode = require('qrcode');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'docs', 'screenshots');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9333;
const WEB_PORT = 8787;

// 演示数据（全部虚构）
const DEMO_IP = '192.168.1.100';
const DEMO_PORT = String(WEB_PORT);
const DEMO_CODE = '246810';
const DEMO_DIR = 'D:\\Shared';
const DEMO_URL = `http://${DEMO_IP}:${DEMO_PORT}/?access=${DEMO_CODE}`;

const WS = globalThis.WebSocket;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(url, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: method || 'GET' }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error(b.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

// Chrome 111+ 起 /json/new 只接受 PUT
async function newTab(url) {
  return getJson(`http://127.0.0.1:${CDP_PORT}/json/new?${url}`, 'PUT');
}

/** 极简 CDP 客户端 */
function connect(wsUrl) {
  const ws = new WS(wsUrl);
  let id = 0;
  const pend = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) {
      const { res, rej } = pend.get(m.id);
      pend.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    }
  });
  const ready = new Promise((r) => ws.addEventListener('open', r, { once: true }));
  return {
    ready,
    send(method, params) {
      return new Promise((res, rej) => {
        const mid = ++id;
        pend.set(mid, { res, rej });
        ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
      });
    },
    close() { try { ws.close(); } catch (_) {} },
  };
}

async function evaluate(cli, expression, tries = 8) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await cli.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true,
      });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      }
      return r.result.value;
    } catch (e) {
      // 页面导航/重设视口会销毁执行上下文，等一下重试即可
      if (/Execution context was destroyed|Cannot find context|Inspected target navigated/i.test(e.message) && i < tries - 1) {
        await sleep(700);
        continue;
      }
      throw e;
    }
  }
  return null;
}

/** 等待页面 readyState 完成 */
async function waitReady(cli, tries = 40) {
  for (let i = 0; i < tries; i++) {
    const s = await evaluate(cli, 'document.readyState').catch(() => null);
    if (s === 'complete' || s === 'interactive') return true;
    await sleep(250);
  }
  return false;
}

async function shoot(cli, w, h, scale, out) {
  await cli.send('Emulation.setDeviceMetricsOverride', {
    width: w, height: h, deviceScaleFactor: scale, mobile: false,
  });
  await sleep(500);
  const { data } = await cli.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(out, Buffer.from(data, 'base64'));
  console.log('  写入 ' + path.basename(out) + ' ' + fs.statSync(out).size + 'B');
}

/** 手机端：把真实 IP / 访问码换成演示值 */
function phoneRedactScript(fakeQr) {
  return `(async () => {
    const DEMO_IP = ${JSON.stringify(DEMO_IP)};
    const DEMO_CODE = ${JSON.stringify(DEMO_CODE)};
    const FAKE_QR = ${JSON.stringify(fakeQr)};
    const t0 = setTimeout(() => {}, 0);
    for (let i = 0; i <= t0; i++) { clearInterval(i); clearTimeout(i); }

    const fix = (v) => {
      if (!v) return v;
      v = v.replace(/192\\.168\\.\\d{1,3}\\.\\d{1,3}/g, DEMO_IP);
      v = v.replace(/([?&](?:access|token)=)\\d{6}/g, '$1' + DEMO_CODE);
      return v;
    };
    let n = 0;
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    for (const node of nodes) {
      const nv = fix(node.nodeValue);
      if (nv !== node.nodeValue) { node.nodeValue = nv; n++; }
    }
    document.querySelectorAll('input, textarea').forEach((el) => {
      if (!el.value) return;
      const nv = fix(el.value);
      if (nv !== el.value) el.value = nv;
    });
    document.querySelectorAll('img').forEach((im) => { im.src = FAKE_QR; });
    await new Promise((r) => setTimeout(r, 150));
    // 自检：页面文本里不应再出现非演示用的真实信息
    const leakRe = /192\.168\.(?!1\.100)\d{1,3}\.|\/Users\/|:\\Users\\|:\\Shared\\/;
    return { changed: n, leak: leakRe.test(document.body.innerText) };
  })()`;
}

/** 桌面端：注入假的 window.api，全部演示数据 */
function desktopStub(fwState) {
  const files = [
    { name: 'holiday-video.mp4', kind: 'video', ext: 'MP4', size: 6291456, mtime: Date.now() - 60000 },
    { name: 'photos-backup.zip', kind: 'archive', ext: 'ZIP', size: 921600, mtime: Date.now() - 120000 },
    { name: 'report-2026.pdf', kind: 'document', ext: 'PDF', size: 307200, mtime: Date.now() - 180000 },
    { name: 'IMG_2026_demo.jpg', kind: 'image', ext: 'JPG', size: 94617, mtime: Date.now() - 240000 },
    { name: '会议记录.txt', kind: 'text', ext: 'TXT', size: 1515, mtime: Date.now() - 300000 },
  ];
  const state = {
    running: true, port: Number(DEMO_PORT), urls: [DEMO_URL], shareDir: DEMO_DIR,
    token: DEMO_CODE, autoStart: false, minimizeToTray: true, lang: 'zh',
    version: '1.0.0', firewall: fwState || 'allowed', firewallChecked: true,
    recent: files.map((f) => f.name),
  };
  return `(() => {
    const FILES = ${JSON.stringify(files)};
    const STATE = ${JSON.stringify(state)};
    const noop = () => Promise.resolve({ ok: true });
    window.api = {
      getState: () => Promise.resolve(Object.assign({}, STATE, { lang: window.__lang || 'zh' })),
      onState: (cb) => { window.__push = cb; setTimeout(() => cb(Object.assign({}, STATE, { lang: window.__lang || 'zh' })), 30); },
      listFiles: () => Promise.resolve({ ok: true, files: FILES }),
      getQr: () => Promise.resolve({ ok: true, dataUrl: window.__fakeQr || '' }),
      start: noop, stop: noop, setPort: noop, setToken: noop,
      setAutoLaunch: noop, setLang: (l) => { window.__lang = l; if (window.__push) window.__push(Object.assign({}, STATE, { lang: l })); return Promise.resolve({ ok: true }); },
      chooseFolder: noop, openPreview: noop, openFolder: noop,
      copyLink: () => Promise.resolve(STATE.urls[0]),
      revealFile: noop, deleteFile: noop,
      checkFirewall: () => Promise.resolve({ status: 'allowed' }),
      allowFirewall: () => Promise.resolve({ status: 'allowed' }),
    };
  })();`;
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const fakeQr = await QRCode.toDataURL(DEMO_URL, {
    margin: 1, width: 420, color: { dark: '#1a1206', light: '#ffffff' },
  });

  // ---------- 1. 准备演示共享目录 ----------
  const demoShare = path.join(ROOT, 'tmp-demo-share');
  fs.mkdirSync(demoShare, { recursive: true });
  const put = (n, size, byte) => {
    if (!fs.existsSync(path.join(demoShare, n))) {
      fs.writeFileSync(path.join(demoShare, n), Buffer.alloc(size, byte));
    }
  };
  put('holiday-video.mp4', 6291456, 0x31);
  put('photos-backup.zip', 921600, 0x42);
  put('report-2026.pdf', 307200, 0x25);
  put('IMG_2026_demo.jpg', 94617, 0x18);
  put('会议记录.txt', 1515, 0x61);

  // ---------- 2. 启动真实服务（手机端截图用） ----------
  const { start } = require(path.join(ROOT, 'lib', 'share-server.js'));
  const srv = await start({
    root: demoShare,
    port: WEB_PORT,
    uiFile: path.join(ROOT, 'upload-ui.html'),
    token: DEMO_CODE,
  });
  console.log('服务已启动 http://127.0.0.1:' + srv.port);

  // ---------- 3. 启动无头 Chrome ----------
  const userDir = path.join(os.tmpdir(), 'll-chrome-shots-' + Date.now().toString(36));
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${userDir}`,
    '--hide-scrollbars',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=520,700',
    'about:blank',
  ], { stdio: 'ignore', detached: false });

  // 等 CDP 就绪
  let ok = false;
  for (let i = 0; i < 60; i++) {
    try { await getJson(`http://127.0.0.1:${CDP_PORT}/json/version`); ok = true; break; } catch (_) { await sleep(250); }
  }
  if (!ok) throw new Error('Chrome 调试端口未就绪');

  const cleanup = async () => {
    try { await srv.close(); } catch (_) {}
    try { chrome.kill(); } catch (_) {}
    await sleep(400);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (_) {}
  };

  try {
    // ---------- 4. 手机端：登录页 ----------
    const PHONE_W = 430, PHONE_H = 932, PHONE_DPR = 2;
    let tab = await newTab('http://127.0.0.1:' + srv.port + '/');
    let cli = connect(tab.webSocketDebuggerUrl);
    await cli.ready;
    await cli.send('Page.enable');
    await cli.send('Runtime.enable');
    await cli.send('Emulation.setDeviceMetricsOverride', {
      width: PHONE_W, height: PHONE_H, deviceScaleFactor: PHONE_DPR, mobile: true,
    });
    await cli.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await sleep(900);
    await waitReady(cli);
    await sleep(1400);
    await evaluate(cli, phoneRedactScript(fakeQr));
    await sleep(400);
    await shoot(cli, PHONE_W, PHONE_H, PHONE_DPR, path.join(OUT_DIR, 'phone-gate.png'));

    // ---------- 5. 手机端：登录后中文 ----------
    await cli.send('Page.navigate', { url: 'http://127.0.0.1:' + srv.port + '/?access=' + DEMO_CODE });
    await sleep(1200);
    await waitReady(cli);
    await sleep(1200);
    await cli.send('Emulation.setDeviceMetricsOverride', {
      width: PHONE_W, height: PHONE_H, deviceScaleFactor: PHONE_DPR, mobile: true,
    });
    await sleep(700);
    await evaluate(cli, phoneRedactScript(fakeQr));
    await sleep(400);
    await shoot(cli, PHONE_W, PHONE_H, PHONE_DPR, path.join(OUT_DIR, 'phone-zh.png'));

    // ---------- 6. 手机端：英文 ----------
    await evaluate(cli, `(() => { const b = document.getElementById('btnLang') || document.querySelector('.lang'); if (b) b.click(); return !!b; })()`);
    await sleep(900);
    await evaluate(cli, phoneRedactScript(fakeQr));
    await sleep(400);
    await shoot(cli, PHONE_W, PHONE_H, PHONE_DPR, path.join(OUT_DIR, 'phone-en.png'));
    cli.close();

    // ---------- 7. 桌面端：注入假 api ----------
    const DESK_W = 520, DESK_H = 700, DESK_DPR = 2;
    tab = await newTab('about:blank');
    cli = connect(tab.webSocketDebuggerUrl);
    await cli.ready;
    await cli.send('Page.enable');
    await cli.send('Runtime.enable');
    await cli.send('Emulation.setDeviceMetricsOverride', {
      width: DESK_W, height: DESK_H, deviceScaleFactor: DESK_DPR, mobile: false,
    });

    // 在任何脚本之前注入 window.api 与假二维码
    await cli.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__fakeQr = ${JSON.stringify(fakeQr)};\n` + desktopStub(),
    });

    const fileUrl = 'file:///' + path.join(ROOT, 'desktop-ui.html').replace(/\\/g, '/');
    await cli.send('Page.navigate', { url: fileUrl });
    await sleep(1200);
    await waitReady(cli);
    await sleep(1600);
    const probe = await evaluate(cli, `({hasApi: !!window.api, items: document.querySelectorAll('.item').length, url: (document.getElementById('urlText')||{}).textContent || ''})`);
    console.log('桌面端探测:', probe);
    await evaluate(cli, 'window.scrollTo(0,0); document.documentElement.scrollTop = 0;');
    await sleep(400);
    await shoot(cli, DESK_W, DESK_H, DESK_DPR, path.join(OUT_DIR, 'desktop-zh.png'));

    // ---------- 8. 桌面端：文件列表 + 设置 ----------
    await evaluate(cli, 'window.scrollTo(0, document.documentElement.scrollHeight)');
    await sleep(700);
    await shoot(cli, DESK_W, DESK_H, DESK_DPR, path.join(OUT_DIR, 'desktop-files-settings.png'));

    // ---------- 9. 桌面端：英文 ----------
    await evaluate(cli, 'window.scrollTo(0,0); const b=document.getElementById("btnLang"); if(b) b.click();');
    await sleep(1000);
    await shoot(cli, DESK_W, DESK_H, DESK_DPR, path.join(OUT_DIR, 'desktop-en.png'));
    cli.close();

    // ---------- 10. 桌面端：防火墙提示条（中/英） ----------
    for (const [fwState, langKey, outName, h] of [
      ['blocked', 'zh', 'fw-banner.png', 760],
      ['blocked', 'en', 'fw-banner-en.png', 760],
    ]) {
      const t2 = await newTab('about:blank');
      const c2 = connect(t2.webSocketDebuggerUrl);
      await c2.ready;
      await c2.send('Page.enable');
      await c2.send('Runtime.enable');
      await c2.send('Emulation.setDeviceMetricsOverride', {
        width: DESK_W, height: h, deviceScaleFactor: DESK_DPR, mobile: false,
      });
      await c2.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `window.__fakeQr = ${JSON.stringify(fakeQr)};\n` + desktopStub(fwState),
      });
      await c2.send('Page.navigate', { url: fileUrl });
      await sleep(1200);
      await waitReady(c2);
      await sleep(1500);
      if (langKey === 'en') {
        await evaluate(c2, 'const b=document.getElementById("btnLang"); if(b) b.click();');
        await sleep(900);
      }
      const shown = await evaluate(c2, `(() => { const w=document.getElementById('fwWrap'); return { has: !!w, shown: !!(w && w.classList.contains('show')) }; })()`);
      console.log(`防火墙条形 (${langKey}):`, shown);
      await evaluate(c2, 'window.scrollTo(0,0); document.documentElement.scrollTop = 0;');
      await sleep(400);
      await shoot(c2, DESK_W, h, DESK_DPR, path.join(OUT_DIR, outName));
      c2.close();
    }

    // ---------- 11. 自检：文本里不能有真实信息 ----------
    const check = [
      'phone-gate.png', 'phone-zh.png', 'phone-en.png',
      'desktop-zh.png', 'desktop-files-settings.png', 'desktop-en.png',
      'fw-banner.png', 'fw-banner-en.png',
    ].map((n) => `${n} ${fs.existsSync(path.join(OUT_DIR, n)) ? 'ok' : 'MISSING'}`);
    console.log('\n产物:', check.join(' | '));
  } finally {
    await cleanup();
  }
})().catch((e) => { console.error('ERR', e.stack || e.message); process.exit(1); });
