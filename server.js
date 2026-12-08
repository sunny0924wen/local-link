'use strict';

/**
 * 命令行入口：node server.js
 * 桌面版请用 npm run electron 或打包后的 exe。
 */

const path = require('path');
const { start } = require('./lib/share-server');

const PORT = Number(process.env.PORT || 8787);
const ROOT = process.env.SHARE_DIR ? path.resolve(process.env.SHARE_DIR) : path.join(__dirname, 'shared');
// 固定访问码（可选）：设置后每次启动都用同一个码，方便反复连接；不设则每次随机
const TOKEN = process.env.LANSHARE_TOKEN || '';

// 进程级兜底，避免未捕获异常导致进程静默退出
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err.message);
});

(async () => {
  try {
    const app = await start({
      root: ROOT,
      port: PORT,
      uiFile: path.join(__dirname, 'upload-ui.html'),
      token: TOKEN || undefined,
    });

    console.log('');
    console.log('  Local Link');
    console.log('  📁 共享文件夹: ' + app.root);
    console.log('  🚀 本地访问:   http://127.0.0.1:' + app.port + '/');
    for (const u of app.urls) console.log('  📱 手机访问:   ' + u);
    if (app.token) console.log('  🔑 访问码:     ' + app.token + '（6 位数字，手机端输入）');
    console.log('');
    console.log('  在 iPhone 的 Safari 里打开上面「手机访问」那一条即可上传文件。');
    console.log('  手机访问地址已自动携带访问码，直接扫码/打开即可免输入。');
    console.log('  按 Ctrl+C 停止服务。');
    console.log('');

    const shutdown = async () => {
      console.log('\n正在停止服务…');
      await app.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (err) {
    console.error('启动失败:', err.message);
    process.exit(1);
  }
})();
