// ═══════ 덕질로그 노트북 앱 (Windows · Mac) ═══════
// 화면은 웹사이트(GitHub Pages)에서 불러와요 → GitHub에서 화면을 고치면 앱도 자동으로 최신이 돼요.
// 바탕화면 바꾸기·자동 실행 같은 컴퓨터 기능만 앱 안에 들어 있어요.
// 인터넷이 없으면 앱 안에 들어 있는 화면으로 열려요.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain, screen, globalShortcut } = require('electron');
const path = require('path');
const { startServer, applyWallpaperPng, WALL_DIR } = require('../server.js');

const REMOTE = process.env.FANDOM_REMOTE || 'https://noyounjun-spec.github.io/fandom-log/'; // 웹사이트 주소 (항상 최신 화면)
const PORT = 47816;
const LOCAL = `http://127.0.0.1:${PORT}/`; // 인터넷이 없을 때 쓰는 앱 안의 화면
const ICON = path.join(__dirname, '..', 'public', 'icons', 'icon-512.png');
const OURS = (url) => url.startsWith(REMOTE) || url.startsWith(LOCAL);

let win = null, overlay = null, tray = null, quitting = false, usingLocal = false;
const SHORTCUT = 'CommandOrControl+Shift+Alt+D';

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => openOverlay());

// ───────────── 화면에서 부르는 컴퓨터 기능 (우리 화면에서 온 요청만) ─────────────
const fromUs = (e) => OURS(e.senderFrame?.url || '');
ipcMain.handle('desk:status', (e) => fromUs(e) && ({
  ok: true, os: process.platform, app: true, version: app.getVersion(),
  autostart: app.getLoginItemSettings().openAtLogin, folder: WALL_DIR,
}));
ipcMain.handle('desk:wallpaper', async (e, bytes) => {
  if (!fromUs(e)) return { ok: false, error: '허용되지 않은 화면이에요' };
  return applyWallpaperPng(bytes);
});
ipcMain.handle('desk:overlay-hide', (e) => { if (fromUs(e)) overlay?.hide(); });
ipcMain.handle('desk:autostart', (e, enable) => {
  if (!fromUs(e)) return { ok: false };
  app.setLoginItemSettings({ openAtLogin: !!enable, openAsHidden: true, args: ['--hidden'] });
  return { ok: true, autostart: !!enable };
});

// ───────────── 창 ─────────────
function create() {
  win = new BrowserWindow({
    width: 1240, height: 860, minWidth: 380, minHeight: 600, title: '덕질로그', icon: ICON,
    autoHideMenuBar: true, backgroundColor: '#f7f5fa',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false, // 창이 숨겨져 있어도 '지금 재생 중' 확인 계속
    },
  });
  win.loadURL(`${REMOTE}#recap`);
  // 인터넷이 없어서 웹사이트를 못 열면 → 앱 안의 화면으로
  win.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (isMainFrame && !usingLocal && url.startsWith(REMOTE)) { usingLocal = true; win.loadURL(`${LOCAL}#recap`); }
  });
  // 바깥 링크(음악 사이트, 유튜브 등)는 기본 브라우저/앱으로
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!OURS(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!OURS(url) && !url.startsWith('https://accounts.spotify.com')) { e.preventDefault(); shell.openExternal(url); }
  });
  // 닫기 = 숨기기 (완전히 끄려면 아이콘 메뉴의 '종료')
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
}
// ───────────── 바탕화면에서 꾸미기: 바탕화면과 똑같은 화면을 전체 화면으로 띄워서 바로 누를 수 있게 ─────────────
function guard(w) {
  w.webContents.setWindowOpenHandler(({ url }) => { if (!OURS(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => {
    if (!OURS(url) && !url.startsWith('https://accounts.spotify.com')) { e.preventDefault(); shell.openExternal(url); }
  });
}
function openOverlay() {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (overlay) {
    overlay.setBounds(d.bounds);
    overlay.show(); overlay.focus();
    return;
  }
  overlay = new BrowserWindow({
    ...d.bounds, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, show: false, backgroundColor: '#1d1d1f', title: '덕질로그 바탕화면', icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false },
  });
  overlay.loadURL(`${base()}?overlay=1#live`);
  overlay.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (isMainFrame && url.startsWith(REMOTE)) overlay.loadURL(`${LOCAL}?overlay=1#live`);
  });
  guard(overlay);
  overlay.once('ready-to-show', () => { overlay.show(); overlay.focus(); });
  overlay.on('close', (e) => { if (!quitting) { e.preventDefault(); overlay.hide(); } });
}

function show() {
  if (!win) create();
  win.show();
  win.focus();
}
const base = () => (usingLocal ? LOCAL : REMOTE);

app.whenReady().then(async () => {
  try { await startServer({ port: PORT }); } catch (e) { if (e.code !== 'EADDRINUSE') console.error(e); }
  const img = nativeImage.createFromPath(ICON).resize({ width: process.platform === 'darwin' ? 18 : 16 });
  tray = new Tray(img);
  tray.setToolTip('덕질로그');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '덕질로그 열기', click: show },
    { label: '바탕화면에서 꾸미기', accelerator: SHORTCUT, click: openOverlay },
    { label: '새로 고침 (최신 화면 받기)', click: () => { usingLocal = false; show(); win.loadURL(`${REMOTE}#recap`); } },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', openOverlay);
  globalShortcut.register(SHORTCUT, openOverlay);
  create();
  // 컴퓨터를 켤 때 자동 실행된 경우엔 창 없이 조용히
  if (process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden) win.hide();
});

app.on('activate', show); // Mac: 독 아이콘 클릭
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {}); // 창을 닫아도 계속 실행
