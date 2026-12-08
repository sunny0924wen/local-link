'use strict';

const { app, BrowserWindow, Tray, Menu, dialog, shell, ipcMain, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { start, lanAddresses, safeName, randomToken } = require('./lib/share-server');
const firewall = require('./lib/firewall');

const APP_NAME = 'Local Link';
const ICON_PATH = path.join(__dirname, 'build', 'icon.ico');
const UI_FILE = path.join(__dirname, 'upload-ui.html');

/* ---------------- 语言 ---------------- */

const STR = {
  zh: {
    running: '运行中 · {addr}',
    stopped: '已停止',
    notStarted: '未启动',
    showWindow: '显示窗口',
    copyLink: '复制手机访问地址',
    openFolder: '打开共享文件夹',
    autoLaunch: '开机自启',
    quit: '退出',
    received: '刚收到 {name}',
    chooseFolder: '选择共享文件夹',
    badCall: '非法调用',
    portRange: '端口需在 1024 - 65535 之间',
    portBusy: '{p} 已被占用，实际使用 {actual}',
    badName: '文件名无效',
    badPath: '非法路径',
    onlyFile: '只允许删除文件',
    noFile: '文件不存在',
    startFailed: '启动失败',
    startFailedBody: '共享服务无法启动：{msg}',
    fwTitle: 'Windows 防火墙挡住了手机访问',
    fwBody: '手机连不上本机，是因为 Windows 防火墙阻止了「Local Link」。\n\n点「立即放行」会弹出系统管理员确认，点「是」即可自动放行（同时清除之前误点的阻止规则）。\n\n放行后请用手机重新打开页面。',
    fwAllow: '立即放行',
    fwLater: '以后再说',
    fwOk: '已放行，请用手机重新打开页面',
    fwFail: '放行失败，请手动到「Windows 安全中心 → 防火墙和网络保护 → 允许应用通过防火墙」勾选 Local Link。',
    fwChecking: '正在检查防火墙…',
    fwBlocked: '防火墙已拦截',
    fwAllowed: '防火墙已放行',
    fwUnknown: '防火墙状态未知',
    fwAllowBtn: '放行',
  },
  en: {
    running: 'Running · {addr}',
    stopped: 'Stopped',
    notStarted: 'Not started',
    showWindow: 'Show window',
    copyLink: 'Copy phone address',
    openFolder: 'Open shared folder',
    autoLaunch: 'Launch at login',
    quit: 'Quit',
    received: 'Received {name}',
    chooseFolder: 'Choose shared folder',
    badCall: 'Invalid call',
    portRange: 'Port must be between 1024 and 65535',
    portBusy: '{p} is in use, using {actual}',
    badName: 'Invalid file name',
    badPath: 'Invalid path',
    onlyFile: 'Only files can be deleted',
    noFile: 'File not found',
    startFailed: 'Startup failed',
    startFailedBody: 'The share service could not start: {msg}',
    fwTitle: 'Windows Firewall is blocking your phone',
    fwBody: 'Your phone cannot reach this computer because Windows Firewall is blocking Local Link.\n\n"Allow now" opens the system administrator prompt; click Yes and the app is allowed automatically (any earlier accidental block is removed too).\n\nThen reopen the page on your phone.',
    fwAllow: 'Allow now',
    fwLater: 'Later',
    fwOk: 'Allowed. Reopen the page on your phone.',
    fwFail: 'Could not allow it. Open Windows Security → Firewall & network protection → Allow an app through firewall and tick Local Link.',
    fwChecking: 'Checking firewall…',
    fwBlocked: 'Blocked by firewall',
    fwAllowed: 'Firewall allowed',
    fwUnknown: 'Firewall state unknown',
    fwAllowBtn: 'Allow',
  },
};

let lang = 'zh';

function t(key, vars) {
  let s = (STR[lang] && STR[lang][key]) || STR.zh[key] || key;
  if (vars) for (const k in vars) s = s.split('{' + k + '}').join(vars[k]);
  return s;
}

function detectLang(pref) {
  if (pref === 'zh' || pref === 'en') return pref;
  try {
    return String(app.getLocale() || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch (_) {
    return 'zh';
  }
}

/* ---------------- 配置 ---------------- */

const CONFIG_DIR = path.join(app.getPath('appData'), 'Local Link');
const LEGACY_CONFIG_DIR = path.join(app.getPath('appData'), 'lan-share');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

const defaults = {
  port: 8787,
  shareDir: '',
  autoStart: false,
  minimizeToTray: true,
  token: '',
  lang: '',
};

function validPort(p) {
  return Number.isInteger(p) && p >= 1024 && p <= 65535;
}

function loadConfig() {
  let raw = {};
  let from = CONFIG_FILE;
  try {
    if (!fs.existsSync(from)) {
      // 兼容旧版本的配置目录（改名前的 lan-share）
      const legacy = path.join(LEGACY_CONFIG_DIR, 'config.json');
      if (fs.existsSync(legacy)) from = legacy;
    }
    raw = JSON.parse(fs.readFileSync(from, 'utf8')) || {};
  } catch (_) { /* 配置损坏则用默认值 */ }
  const cfg = { ...defaults, ...raw };
  // 校验持久化配置（与 set-port 规则一致），防篡改 config.json 导致启动失败
  if (!validPort(Number(cfg.port))) cfg.port = defaults.port;
  if (typeof cfg.shareDir !== 'string') cfg.shareDir = '';
  if (typeof cfg.token !== 'string') cfg.token = '';
  // 旧版本（改名/改鉴权方案前）的访问码是 16 位十六进制，
  // 现在手机端只接受 6 位数字，不符合的直接作废让 startShare 重新生成。
  if (cfg.token && !/^\d{6}$/.test(cfg.token)) cfg.token = '';
  if (typeof cfg.autoStart !== 'boolean') cfg.autoStart = false;
  if (typeof cfg.minimizeToTray !== 'boolean') cfg.minimizeToTray = true;
  if (cfg.lang !== 'zh' && cfg.lang !== 'en') cfg.lang = '';
  return cfg;
}

function saveConfig(cfg) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (_) { /* 配置写不进去不影响运行 */ }
}

let config = { ...defaults };
let shareApp = null;          // start() 返回的实例
let win = null;
let tray = null;
let quitting = false;
let recentUploads = [];
let fwState = 'checking';     // 'checking' | 'allowed' | 'blocked' | 'unknown' | 'unsupported'
let fwChecked = false;
let fwChecking = false;
let fwInfo = null;
let fwPrompted = false;

function defaultShareDir() {
  // 便携版：exe 会被解压到临时目录运行，沿用它会让文件在退出后丢失，
  // 因此优先放在便携 exe 所在的真实目录里。
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    return path.join(portableDir, 'LocalLink-shared');
  }
  // 安装版：放到「文档」下，避免 Program Files 没写权限，也方便用户找到
  if (app.isPackaged) {
    return path.join(app.getPath('documents'), 'Local Link');
  }
  return path.join(__dirname, 'shared');
}

function currentShareDir() {
  return config.shareDir || defaultShareDir();
}

function urls() {
  if (!shareApp) return [];
  return shareApp.urls;
}

/* ---------------- 状态推送 ---------------- */

function state() {
  return {
    running: !!shareApp,
    port: shareApp ? shareApp.port : config.port,
    urls: urls(),
    shareDir: currentShareDir(),
    token: config.token || '',
    iface: lanAddresses()[0]?.iface || '',
    autoStart: config.autoStart,
    recent: recentUploads.slice(0, 30),
    version: app.getVersion(),
    packaged: app.isPackaged,
    lang,
    firewall: fwState,          // 'checking' | 'allowed' | 'blocked' | 'unknown' | 'unsupported'
    firewallChecked: fwChecked,
  };
}

function pushState() {
  if (win && !win.isDestroyed()) win.webContents.send('state', state());
  updateTray();
}

/* ---------------- 防火墙 ---------------- */

/**
 * 便携版每次运行都会解压到 %TEMP% 下不同的随机目录，而 Windows 防火墙的规则是
 * 按可执行文件的完整路径记的。只要用户曾在弹窗里点过「取消」，那条 Block 规则就会
 * 一直留在系统里，而路径下次又变了 —— 手机死活连不上，电脑上却一切正常
 * （本机访问不经过防火墙）。所以启动后和每次开始监听后都自检一次。
 */
async function refreshFirewall() {
  fwChecking = true;
  fwState = 'checking';
  pushState();
  try {
    const r = await firewall.checkFirewall();
    fwState = r.status || 'unknown';
    fwInfo = r;
  } catch (_) {
    fwState = 'unknown';
  }
  fwChecked = true;
  fwChecking = false;
  pushState();
  return fwState;
}

/* 第一次发现被拦时弹一次窗，别每次启动都骚扰用户 */
async function promptFirewallOnce() {
  if (fwPrompted) return;
  if (fwState !== 'blocked') return;
  fwPrompted = true;
  const choice = dialog.showMessageBoxSync(win && !win.isDestroyed() ? win : undefined, {
    type: 'warning',
    title: t('fwTitle'),
    message: t('fwTitle'),
    detail: t('fwBody'),
    buttons: [t('fwAllow'), t('fwLater')],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (choice === 0) await doAllowFirewall(true);
}

async function doAllowFirewall(quiet) {
  fwState = 'checking';
  pushState();
  const r = await firewall.allowFirewall();
  fwInfo = r;
  if (r.ok) {
    fwState = 'allowed';
  } else {
    fwState = 'blocked';
  }
  pushState();
  if (!quiet) {
    if (r.ok) dialog.showMessageBox(win, { type: 'info', message: t('fwOk'), buttons: ['OK'], noLink: true });
    else dialog.showMessageBox(win, { type: 'warning', message: t('fwFail'), buttons: ['OK'], noLink: true });
  }
  return fwState;
}

/* ---------------- 服务控制 ---------------- */

async function startShare() {
  if (shareApp) return shareApp;
  const dir = currentShareDir();
  fs.mkdirSync(dir, { recursive: true });

  // 访问码：首次启动生成并持久化，之后保持不变（二维码/地址稳定）
  if (!config.token) {
    config.token = randomToken();
    saveConfig(config);
  }

  shareApp = await start({
    root: dir,
    port: config.port,
    uiFile: UI_FILE,
    token: config.token,
    onLog: (m) => {
      if (!app.isPackaged) console.log(m);
    },
    onUpload: (f) => {
      recentUploads.unshift({ ...f, at: Date.now() });
      if (recentUploads.length > 50) recentUploads.length = 50;
      pushState();
      if (tray && !win?.isVisible()) {
        tray.setToolTip(`${APP_NAME} · ` + t('received', { name: f.name }));
      }
    },
    onReveal: () => openFolder(),
  });

  config.port = shareApp.port;
  saveConfig(config);
  pushState();

  // 开始监听后立刻自检一次防火墙：这正是手机会被拦住的时刻
  refreshFirewall().then(() => promptFirewallOnce()).catch(() => {});

  return shareApp;
}

async function stopShare() {
  if (!shareApp) return;
  try { await shareApp.close(); } catch (_) {}
  shareApp = null;
  pushState();
}

async function restartShare() {
  await stopShare();
  await startShare();
}

/* ---------------- 窗口 ---------------- */

function createWindow() {
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    return;
  }

  win = new BrowserWindow({
    width: 520,
    height: 700,
    minWidth: 460,
    minHeight: 560,
    show: false,
    title: APP_NAME,
    backgroundColor: '#f7f6f9',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, 'desktop-ui.html'));
  win.once('ready-to-show', () => {
    win.show();
    pushState();
  });

  win.on('close', (e) => {
    if (!quitting && config.minimizeToTray && tray) {
      e.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => { win = null; });

  // 外链用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // 禁止渲染进程导航到其它页面，防止被导航后调用 preload 暴露的 API（纵深防御）
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
}

// 校验 IPC 调用方是当前窗口主 frame，防止其它 frame 或导航后页面调用
function isTrustedSender(event) {
  if (!win || win.isDestroyed()) return false;
  return event.sender === win.webContents;
}

/* ---------------- 托盘 ---------------- */

function trayImage() {
  if (fs.existsSync(ICON_PATH)) {
    const img = nativeImage.createFromPath(ICON_PATH);
    if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
  }
  return nativeImage.createEmpty();
}

function updateTray() {
  if (!tray) return;
  const running = !!shareApp;
  const addr = urls()[0] || t('notStarted');
  tray.setToolTip(`${APP_NAME} · ${running ? addr : t('stopped')}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: running ? t('running', { addr }) : t('stopped'), enabled: false },
    { type: 'separator' },
    { label: t('showWindow'), click: () => createWindow() },
    {
      label: t('copyLink'),
      enabled: running,
      click: () => {
        const u = urls()[0];
        if (u) clipboard.writeText(u);
      },
    },
    { label: t('openFolder'), click: () => openFolder() },
    { type: 'separator' },
    {
      label: t('autoLaunch'),
      type: 'checkbox',
      checked: isAutoLaunch(),
      click: (item) => setAutoLaunch(item.checked),
    },
    { type: 'separator' },
    { label: t('quit'), click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  tray = new Tray(trayImage());
  tray.on('click', () => {
    if (win && win.isVisible()) win.hide();
    else createWindow();
  });
  updateTray();
}

/* 切换语言后刷新托盘菜单文案（菜单是静态快照，必须重建） */
function rebuildTray() {
  if (!tray) return;
  updateTray();
}

/* ---------------- 系统集成 ---------------- */

function openFolder() {
  const dir = currentShareDir();
  fs.mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
}

function isAutoLaunch() {
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch (_) {
    return false;
  }
}

function setAutoLaunch(enabled) {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
      args: app.isPackaged ? [] : [__dirname],
    });
    config.autoStart = enabled;
    saveConfig(config);
    pushState();
  } catch (_) {}
}

/* ---------------- IPC ---------------- */

ipcMain.handle('get-state', (e) => {
  if (!isTrustedSender(e)) return null;
  return state();
});

ipcMain.handle('start', async (e) => {
  if (!isTrustedSender(e)) return state();
  await startShare();
  return state();
});

ipcMain.handle('stop', async (e) => {
  if (!isTrustedSender(e)) return state();
  await stopShare();
  return state();
});

ipcMain.handle('restart', async (e) => {
  if (!isTrustedSender(e)) return state();
  await restartShare();
  return state();
});

ipcMain.handle('open-folder', (e) => {
  if (!isTrustedSender(e)) return false;
  openFolder();
  return true;
});

ipcMain.handle('open-preview', (e) => {
  if (!isTrustedSender(e)) return false;
  const u = urls()[0];
  if (u) shell.openExternal(u);
  return !!u;
});

ipcMain.handle('copy-link', (e) => {
  if (!isTrustedSender(e)) return '';
  const u = urls()[0];
  if (u) clipboard.writeText(u);
  return u || '';
});

ipcMain.handle('choose-folder', async (e) => {
  if (!isTrustedSender(e)) return state();
  const r = await dialog.showOpenDialog(win || undefined, {
    title: t('chooseFolder'),
    defaultPath: currentShareDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths.length) return state();
  config.shareDir = r.filePaths[0];
  saveConfig(config);
  await restartShare();
  return state();
});

ipcMain.handle('set-port', async (e, port) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall') };
  const p = Number(port);
  if (!validPort(p)) {
    return { ok: false, error: t('portRange') };
  }
  config.port = p;
  saveConfig(config);
  const wasRunning = !!shareApp;
  if (wasRunning) {
    await restartShare();
    if (shareApp.port !== p) {
      // 端口被占用，自动换成了别的
      return { ok: false, error: t('portBusy', { p, actual: shareApp.port }), state: state() };
    }
  }
  pushState();
  return { ok: true, state: state() };
});

ipcMain.handle('set-auto-launch', (e, enabled) => {
  if (!isTrustedSender(e)) return state();
  setAutoLaunch(!!enabled);
  return state();
});

ipcMain.handle('set-token', (e) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall') };
  config.token = randomToken();
  saveConfig(config);
  restartShare().catch(() => {});
  return { ok: true, state: state() };
});

/* 界面语言：zh / en，持久化后同步托盘 */
ipcMain.handle('set-lang', (e, next) => {
  if (!isTrustedSender(e)) return state();
  const v = next === 'en' ? 'en' : 'zh';
  if (v !== lang) {
    lang = v;
    config.lang = v;
    saveConfig(config);
    rebuildTray();
    pushState();
  }
  return state();
});

ipcMain.handle('firewall-check', async (e) => {
  if (!isTrustedSender(e)) return { status: 'unknown' };
  const s = await refreshFirewall();
  return { status: s, info: fwInfo };
});

ipcMain.handle('firewall-allow', async (e) => {
  if (!isTrustedSender(e)) return { status: 'unknown' };
  const s = await doAllowFirewall(false);
  return { status: s, info: fwInfo };
});

ipcMain.handle('delete-file', async (e, name) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall') };
  const dir = currentShareDir();
  const safe = safeName(name);
  if (!safe) return { ok: false, error: t('badName') };
  const full = path.join(dir, safe);
  const rel = path.relative(dir, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: t('badPath') };
  try {
    const st = await fs.promises.lstat(full);
    if (!st.isFile()) return { ok: false, error: t('onlyFile') };
    await fs.promises.rm(full, { force: true });
    return { ok: true };
  } catch (err) {
    if (err.code === 'ENOENT') return { ok: false, error: t('noFile') };
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('reveal-file', async (e, name) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall') };
  const dir = currentShareDir();
  const safe = safeName(name);
  if (!safe) return { ok: false, error: t('badName') };
  const full = path.join(dir, safe);
  if (path.relative(dir, full).startsWith('..') || path.isAbsolute(path.relative(dir, full))) {
    return { ok: false, error: t('badPath') };
  }
  if (!fs.existsSync(full)) return { ok: false, error: t('noFile') };
  shell.showItemInFolder(full);
  return { ok: true };
});

/* 生成二维码 data URL（避免渲染进程 CSP 对 http 图片的限制） */
ipcMain.handle('get-qr', async (e, text) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall') };
  try {
    const qr = require('qrcode');
    const png = await qr.toBuffer(String(text || ''), {
      type: 'png', margin: 1, width: 360, errorCorrectionLevel: 'M',
    });
    return { ok: true, dataUrl: 'data:image/png;base64,' + png.toString('base64') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

/* 列出共享文件夹里的文件（含类型、扩展名、时间） */
ipcMain.handle('list-files', async (e) => {
  if (!isTrustedSender(e)) return { ok: false, error: t('badCall'), files: [] };
  const dir = currentShareDir();
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    const files = [];
    for (const en of entries) {
      if (en.name.endsWith('.part')) continue; // 隐藏未完成的上传临时文件
      if (en.isDirectory() || en.isSymbolicLink()) continue; // 与 HTTP 列表一致，不跟随符号链接
      const full = path.join(dir, en.name);
      let st;
      try { st = await fs.promises.lstat(full); } catch (_) { continue; }
      if (!st.isFile()) continue;
      const ext = path.extname(en.name).slice(1).toLowerCase();
      files.push({
        name: en.name,
        size: st.size,
        ext,
        kind: kindOf(ext),
        mtime: st.mtimeMs,
      });
    }
    files.sort((a, b) => b.mtime - a.mtime);
    return { ok: true, files };
  } catch (err) {
    return { ok: false, error: err.message, files: [] };
  }
});

function kindOf(ext) {
  if (['jpg','jpeg','png','gif','webp','heic','heif','bmp','tiff','svg','avif','raw','dng'].includes(ext)) return 'image';
  if (['mp4','mov','m4v','avi','mkv','webm','flv','wmv','3gp','ts'].includes(ext)) return 'video';
  if (['mp3','wav','m4a','aac','flac','ogg','wma','aiff','opus'].includes(ext)) return 'audio';
  if (['zip','rar','7z','tar','gz','bz2','xz','iso','cab','zst'].includes(ext)) return 'archive';
  if (['pdf','doc','docx','xls','xlsx','ppt','pptx','pages','numbers','key','rtf','odt','ods','odp'].includes(ext)) return 'document';
  if (['txt','md','json','js','ts','jsx','tsx','html','css','xml','yml','yaml','csv','log','py','java','c','cpp','h','sh','bat','ps1','sql','ini','toml'].includes(ext)) return 'text';
  if (['apk','ipa','exe','msi','dmg','pkg','deb','rpm','appimage'].includes(ext)) return 'app';
  if (['ttf','otf','woff','woff2','eot'].includes(ext)) return 'font';
  return 'other';
}

/* ---------------- 生命周期 ---------------- */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => createWindow());

  app.whenReady().then(async () => {
    config = loadConfig();
    lang = detectLang(config.lang);

    if (typeof config.autoStart === 'boolean' && config.autoStart !== isAutoLaunch()) {
      setAutoLaunch(config.autoStart);
    }

    try {
      await startShare();
    } catch (err) {
      dialog.showErrorBox(t('startFailed'), t('startFailedBody', { msg: err.message }));
    }

    createWindow();
    createTray();

    // 窗口建好后再自检一次：startShare 里的那次可能早于窗口创建，弹窗会没有父窗口
    refreshFirewall().then(() => promptFirewallOnce()).catch(() => {});

    app.on('activate', () => createWindow());
  });

  app.on('before-quit', () => { quitting = true; });

  app.on('will-quit', async (e) => {
    if (shareApp) {
      e.preventDefault();
      const timer = setTimeout(() => app.exit(0), 2000);
      timer.unref?.();
      await stopShare();
      app.exit(0);
    }
  });

  app.on('window-all-closed', () => {
    if (!config.minimizeToTray) app.quit();
  });
}
