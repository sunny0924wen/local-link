'use strict';

const $ = (s) => document.querySelector(s);
let st = null;
let allFiles = [];
let curKind = 'all';
let curQuery = '';
let lang = 'zh';

/* ---------- 多语言词表 ---------- */
const I18N = {
  zh: {
    starting: '正在启动…',
    running: '运行中 · 端口 {port}',
    stopped: '已停止',
    lanAddr: '手机访问地址',
    copyAddr: '复制地址',
    openPage: '打开页面',
    openFolder: '打开文件夹',
    received: '已接收文件',
    searchPh: '搜索文件名…',
    noFiles: '还没有文件',
    noMatch: '没有匹配的文件',
    settings: '设置',
    shareFolder: '共享文件夹',
    change: '更改',
    accessCode: '访问码',
    regenerate: '重新生成',
    port: '端口',
    portHint: '默认 8787，被占用会自动 +1',
    autoLaunch: '开机自动启动',
    serviceSwitch: '服务开关',
    stop: '停止',
    start: '启动',
    footerHint: '关闭窗口会最小化到系统托盘',
    qrHint: '用 iPhone 相机扫码，或手动输入上面的地址。<br>确保手机与电脑连<b>同一个 Wi-Fi</b>。',
    fwTitle: 'Windows 防火墙挡住了手机访问',
    fwBodyShort: '本机能打开、手机打不开，通常是防火墙拦截。点「立即放行」并在系统弹窗点「是」。',
    fwAllow: '立即放行',
    fwRecheck: '重新检测',
    fwOk: '已放行，请用手机重新打开页面',
    fwFail: '放行失败，请到 Windows 安全中心手动勾选 Local Link',
    fwLater: '已取消放行',
    kind_all: '全部',
    kind_image: '图片',
    kind_video: '视频',
    kind_audio: '音频',
    kind_document: '文档',
    kind_archive: '压缩包',
    kind_text: '文本',
    kind_app: '应用',
    kind_font: '字体',
    kind_other: '其他',
    fileCount: '{n} {fw}',
    today: '今天',
    tipReveal: '在文件夹中显示',
    tipDelete: '删除',
    confirmDel: '删除「{name}」？',
    deleted: '已删除',
    delFailed: '删除失败',
    copied: '已复制地址',
    notRunning: '尚未运行',
    started: '已启动',
    stoppedTip: '已停止',
    confirmToken: '重新生成访问码后，旧的访问地址将失效，需要重新扫码。继续？',
    tokenUpdated: '访问码已更新',
    failed: '操作失败',
    portUpdated: '端口已更新',
    portInvalid: '端口无效',
    langBtn: 'EN',
  },
  en: {
    starting: 'Starting…',
    running: 'Running · port {port}',
    stopped: 'Stopped',
    lanAddr: 'Phone access address',
    copyAddr: 'Copy address',
    openPage: 'Open page',
    openFolder: 'Open folder',
    received: 'Received files',
    searchPh: 'Search files…',
    noFiles: 'No files yet',
    noMatch: 'No matching files',
    settings: 'Settings',
    shareFolder: 'Shared folder',
    change: 'Change',
    accessCode: 'Access code',
    regenerate: 'Reset',
    port: 'Port',
    portHint: 'Default 8787, auto +1 if busy',
    autoLaunch: 'Launch at login',
    serviceSwitch: 'Service',
    stop: 'Stop',
    start: 'Start',
    footerHint: 'Closing the window minimizes it to the tray',
    qrHint: 'Scan with the iPhone Camera, or type the address above.<br>Make sure the phone is on <b>the same Wi-Fi</b>.',
    fwTitle: 'Windows Firewall is blocking your phone',
    fwBodyShort: 'If it opens on this PC but not on the phone, the firewall is blocking it. Click "Allow now" and confirm the system prompt.',
    fwAllow: 'Allow now',
    fwRecheck: 'Re-check',
    fwOk: 'Allowed. Reopen the page on your phone.',
    fwFail: 'Could not allow it — tick Local Link in Windows Security manually.',
    fwLater: 'Cancelled',
    kind_all: 'All',
    kind_image: 'Images',
    kind_video: 'Videos',
    kind_audio: 'Audio',
    kind_document: 'Docs',
    kind_archive: 'Archives',
    kind_text: 'Text',
    kind_app: 'Apps',
    kind_font: 'Fonts',
    kind_other: 'Other',
    fileCount: '{n} {fw}',
    today: 'Today',
    tipReveal: 'Show in folder',
    tipDelete: 'Delete',
    confirmDel: 'Delete "{name}"?',
    deleted: 'Deleted',
    delFailed: 'Delete failed',
    copied: 'Address copied',
    notRunning: 'Not running yet',
    started: 'Started',
    stoppedTip: 'Stopped',
    confirmToken: 'Regenerating the access code invalidates the old link. Continue?',
    tokenUpdated: 'Access code updated',
    failed: 'Operation failed',
    portUpdated: 'Port updated',
    portInvalid: 'Invalid port',
    langBtn: '中',
  },
};

function t(key, vars) {
  let s = (I18N[lang] && I18N[lang][key]) || (I18N.zh[key] || key);
  if (vars) {
    const v = Object.assign({}, vars);
    // 英文按数量自动选单复数：1 file / 2 files；中文统一「个文件」
    if (v.n !== undefined && v.fw === undefined) {
      v.fw = lang === 'en' ? (Number(v.n) === 1 ? 'file' : 'files') : '个文件';
    }
    for (const k in v) s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), v[k]);
  }
  return s;
}

function applyLang() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.innerHTML = t(el.dataset.i18n);
  }
  for (const el of document.querySelectorAll('[data-i18n-ph]')) {
    el.placeholder = t(el.dataset.i18nPh);
  }
  const lb = $('#btnLang');
  if (lb) lb.textContent = t('langBtn');
  renderChips();
  if (st) render(st);
  renderFiles();
}

/* ---------- 类型 ---------- */
const KIND_KEYS = ['all', 'image', 'video', 'audio', 'document', 'archive', 'text', 'app', 'other'];

function fmtSize(b) {
  if (!b && b !== 0) return '';
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1, n = b;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n)) + ' ' + u[i];
}

function fmtTime(tm) {
  const d = new Date(tm), now = new Date();
  const p = (x) => String(x).padStart(2, '0');
  const sameDay = d.toDateString() === now.toDateString();
  const hm = p(d.getHours()) + ':' + p(d.getMinutes());
  if (sameDay) return t('today') + ' ' + hm;
  const y = d.getFullYear();
  return (y === now.getFullYear() ? '' : y + '/') + (d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + hm;
}

let toastTimer;
function toast(m) {
  const el = $('#toast');
  el.textContent = m;
  el.className = 'toast show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast'), 2400);
}

/* ---------- 渲染文件列表 ---------- */
function renderFiles() {
  const q = curQuery.trim().toLowerCase();
  let files = allFiles;
  if (curKind !== 'all') files = files.filter((f) => f.kind === curKind);
  if (q) files = files.filter((f) => f.name.toLowerCase().includes(q));

  $('#fileCount').textContent = files.length ? t('fileCount', { n: files.length }) : '';

  const list = $('#list');
  if (!files.length) {
    list.innerHTML = '<div class="empty"><div class="big">' + (q ? '🔍' : '📭') + '</div>' +
      (q ? t('noMatch') : t('noFiles')) + '</div>';
    return;
  }
  list.innerHTML = '';
  for (const f of files) {
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML =
      '<div class="fi ' + f.kind + '"><span class="ext">' + (f.ext ? esc(f.ext) : '·') + '</span></div>' +
      '<div class="info">' +
        '<div class="nm"></div>' +
        '<div class="meta"><span class="badge ' + f.kind + '">' + esc(kindName(f.kind)) + '</span><span>' + fmtSize(f.size) + '</span><span>' + fmtTime(f.mtime) + '</span></div>' +
      '</div>' +
      '<div class="acts">' +
        '<button class="iconbtn reveal" title="' + esc(t('tipReveal')) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg></button>' +
        '<button class="iconbtn del" title="' + esc(t('tipDelete')) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button>' +
      '</div>';
    el.querySelector('.nm').textContent = f.name;
    el.title = f.name;
    el.querySelector('.reveal').onclick = () => window.api.revealFile(f.name);
    el.querySelector('.del').onclick = async () => {
      if (!confirm(t('confirmDel', { name: f.name }))) return;
      const r = await window.api.deleteFile(f.name);
      if (r.ok) { toast(t('deleted')); refreshFiles(); } else toast(r.error || t('delFailed'));
    };
    list.appendChild(el);
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function kindName(k) {
  return t('kind_' + (KIND_KEYS.includes(k) ? k : 'other'));
}

function renderChips() {
  const wrap = $('#chips');
  wrap.innerHTML = '';
  for (const k of KIND_KEYS) {
    const c = document.createElement('span');
    c.className = 'chip' + (curKind === k ? ' active' : '');
    c.textContent = t('kind_' + k);
    c.onclick = () => { curKind = k; renderChips(); renderFiles(); };
    wrap.appendChild(c);
  }
}

async function refreshFiles() {
  const r = await window.api.listFiles();
  if (r.ok) allFiles = r.files || [];
  renderFiles();
}

/* ---------- 渲染状态 ---------- */
async function render(s) {
  st = s;
  const running = s.running;
  $('#dot').className = 'dot' + (running ? ' on' : '');
  $('#statusText').textContent = running ? t('running', { port: s.port }) : t('stopped');
  const u = (s.urls && s.urls[0]) || '';
  const urlEl = $('#urlText');
  urlEl.textContent = u || '—';
  urlEl.classList.toggle('empty', !u);
  $('#dirText').textContent = s.shareDir || '—';
  $('#ver').textContent = s.version;
  $('#portInput').value = s.port || '';
  $('#tokenText').textContent = s.token || '—';
  $('#autoLaunch').checked = !!s.autoStart;
  const stopBtn = $('#btnStop');
  stopBtn.textContent = running ? t('stop') : t('start');
  stopBtn.classList.toggle('danger', running);
  stopBtn.classList.toggle('primary', !running);

  const hint = $('#qrHint');
  if (hint) hint.innerHTML = t('qrHint');

  renderFirewall(s);

  const img = $('#qrimg');
  if (u && running) {
    const existing = img.dataset.url;
    if (existing !== u) {
      img.dataset.url = u;
      const r = await window.api.getQr(u);
      img.src = r && r.ok ? r.dataUrl : '';
    }
  } else {
    img.removeAttribute('src');
    delete img.dataset.url;
  }
}

/* ---------- 防火墙提示条 ---------- */
function renderFirewall(s) {
  const wrap = $('#fwWrap');
  if (!wrap) return;
  const state = s.firewall || 'unknown';
  // 只在确认被拦截时显示：其他状态（已放行/检测中/非 Windows）没必要打扰用户
  if (state !== 'blocked') {
    wrap.classList.remove('show');
    return;
  }
  wrap.classList.add('show');
  $('#fwTtl').textContent = t('fwTitle');
  $('#fwDesc').textContent = t('fwBodyShort');
  $('#btnFwAllow').textContent = t('fwAllow');
  $('#btnFwRecheck').textContent = t('fwRecheck');
}

/* ---------- 事件 ---------- */
function bind() {
  $('#btnLang').onclick = () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    applyLang();
    // 语言以主进程配置为唯一来源，切换后由状态推送同步（避免 localStorage 与 config 不一致）
    if (window.api.setLang) window.api.setLang(lang).catch(() => {});
  };
  $('#btnFwAllow').onclick = async (e) => {
    // currentTarget 只在事件分发期间有效，await 之后会变成 null，必须先取出来
    const btn = e.currentTarget;
    btn.disabled = true;
    let r = null;
    try {
      r = await window.api.allowFirewall();
    } catch (_) { /* 下面统一按失败处理 */ }
    btn.disabled = false;
    if (r && r.status === 'allowed') toast(t('fwOk'));
    else if (r && r.info && r.info.cancelled) toast(t('fwLater'));
    else toast(t('fwFail'));
    render(await window.api.getState());
  };
  $('#btnFwRecheck').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await window.api.checkFirewall();
    } catch (_) {}
    btn.disabled = false;
    render(await window.api.getState());
  };
  $('#btnCopy').onclick = async () => { const u = await window.api.copyLink(); toast(u ? t('copied') : t('notRunning')); };
  $('#btnPreview').onclick = () => window.api.openPreview();
  $('#btnFolder').onclick = () => window.api.openFolder();
  $('#btnChoose').onclick = async () => { render(await window.api.chooseFolder()); refreshFiles(); };
  $('#btnStop').onclick = async () => {
    const s = st.running ? await window.api.stop() : await window.api.start();
    render(s);
    toast(s.running ? t('started') : t('stoppedTip'));
  };
  $('#autoLaunch').onchange = async (e) => { render(await window.api.setAutoLaunch(e.target.checked)); };
  $('#btnToken').onclick = async () => {
    if (!confirm(t('confirmToken'))) return;
    const r = await window.api.setToken();
    if (r && r.ok) { render(r.state); toast(t('tokenUpdated')); }
    else toast((r && r.error) || t('failed'));
  };
  $('#portInput').onchange = async (e) => {
    const r = await window.api.setPort(e.target.value);
    if (r.ok) { render(r.state); toast(t('portUpdated')); }
    else { toast(r.error || t('portInvalid')); if (r.state) render(r.state); }
  };
  let searchTimer;
  $('#searchInput').oninput = (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { curQuery = e.target.value; renderFiles(); }, 120);
  };
}

/* ---------- 初始化 ---------- */
// 语言唯一的可信来源是主进程配置（config.json 的 lang）；页面不做本地缓存，
// 否则清空配置或换机器后会出现「界面语言和设置不符」的错乱。
window.api.onState(async (s) => {
  if (s && (s.lang === 'zh' || s.lang === 'en') && s.lang !== lang) {
    lang = s.lang;
    applyLang();
  }
  await render(s);
  if (!st || st.recent !== s.recent) refreshFiles();
});
bind();
applyLang();
window.api.getState().then(async (s) => {
  if (s && (s.lang === 'zh' || s.lang === 'en') && s.lang !== lang) {
    lang = s.lang;
    applyLang();
  }
  await render(s);
});
refreshFiles();
setInterval(refreshFiles, 4000);
