// ═══════ 덕질로그 노트북 앱 (Windows · Mac) ═══════
// 화면은 웹사이트(GitHub Pages)에서 불러와요 → GitHub에서 화면을 고치면 앱도 자동으로 최신이 돼요.
// 바탕화면 바꾸기·자동 실행 같은 컴퓨터 기능만 앱 안에 들어 있어요.
// 인터넷이 없으면 앱 안에 들어 있는 화면으로 열려요.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain, screen, globalShortcut, dialog } = require('electron');
const path = require('path');
const { startServer, applyWallpaperPng, WALL_DIR } = require('../server.js');

const REMOTE = process.env.FANDOM_REMOTE || 'https://noyounjun-spec.github.io/fandom-log/'; // 웹사이트 주소 (항상 최신 화면)
const PORT = 47816;
const LOCAL = `http://127.0.0.1:${PORT}/`; // 인터넷이 없을 때 쓰는 앱 안의 화면
const ICON = path.join(__dirname, '..', 'public', 'icons', 'icon-512.png');
const OURS = (url) => url.startsWith(REMOTE) || url.startsWith(LOCAL);


// ───────────── Spotify 앱 (이 노트북에 깔린 Spotify, 무료 계정도 OK) ─────────────
// 지금 나오는 곡 읽기 + 재생/멈춤/다음/이전. Spotify Premium·개발자 설정 필요 없음.
const { execFile } = require('child_process');
const runCmd = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 6000, windowsHide: true }, (err, out) => res(err ? '' : String(out).trim())));
let lastSpotify = null;

async function spotifyNow() {
  if (process.platform === 'darwin') {
    const out = await runCmd('osascript', ['-e', `if application "Spotify" is running then
  tell application "Spotify"
    if player state is stopped then return ""
    set t to current track
    return (name of t) & "\t" & (artist of t) & "\t" & (album of t) & "\t" & (artwork url of t) & "\t" & (player state as string) & "\t" & (player position as string) & "\t" & (duration of t as string)
  end tell
end if
return ""`]);
    if (!out) return null;
    const [title, artist, album, cover, state, pos, dur] = out.split('\t');
    return { title, artist, album, cover: cover || null, playing: state === 'playing', progress: Number(String(pos).replace(',', '.')) * 1000, duration: Number(dur) };
  }
  if (process.platform === 'win32') {
    // Windows의 Spotify 창 제목: 재생 중이면 "가수 - 곡 제목", 멈추면 "Spotify Free" 같은 글자
    const title = await runCmd('powershell.exe', ['-NoProfile', '-Command',
      "(Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle"]);
    if (!title) return null; // Spotify가 꺼져 있음
    const i = title.indexOf(' - ');
    if (i > 0 && !/^Spotify( Free| Premium)?$/i.test(title)) {
      lastSpotify = { artist: title.slice(0, i), title: title.slice(i + 3), cover: null, playing: true };
      return lastSpotify;
    }
    return lastSpotify ? { ...lastSpotify, playing: false } : null; // 멈춤: 마지막 곡을 '멈춤'으로
  }
  // Linux: playerctl이 있으면 사용
  const out = await runCmd('playerctl', ['-p', 'spotify', 'metadata', '--format', '{{title}}\t{{artist}}\t{{mpris:artUrl}}\t{{status}}\t{{position}}\t{{mpris:length}}']);
  if (!out) return null;
  const [title, artist, cover, status, pos, len] = out.split('\t');
  return { title, artist, cover: cover || null, playing: status === 'Playing', progress: Number(pos) / 1000, duration: Number(len) / 1000 };
}

async function spotifyControl(action) {
  if (process.platform === 'darwin') {
    const cmd = { toggle: 'playpause', next: 'next track', prev: 'previous track' }[action];
    await runCmd('osascript', ['-e', `if application "Spotify" is running then tell application "Spotify" to ${cmd}`]);
  } else if (process.platform === 'win32') {
    // 키보드의 미디어 키(재생/멈춤·다음·이전)를 누른 것처럼
    const key = { toggle: 179, next: 176, prev: 177 }[action];
    await runCmd('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys([char]${key})`]);
  } else {
    await runCmd('playerctl', ['-p', 'spotify', { toggle: 'play-pause', next: 'next', prev: 'previous' }[action]]);
  }
  return { ok: true };
}

// ───────────── 내 폴더 ─────────────
const fs = require('fs');
const FOLDER_NAMES = [['desktop', '바탕화면'], ['downloads', '다운로드'], ['documents', '문서'], ['pictures', '사진'], ['music', '음악'], ['videos', '동영상']];
function defaultFolders() {
  return FOLDER_NAMES.map(([k, name]) => { try { return { name, path: app.getPath(k) }; } catch { return null; } })
    .filter((f) => f && fs.existsSync(f.path));
}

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
ipcMain.handle('desk:spotify-now', (e) => (fromUs(e) ? spotifyNow() : null));
ipcMain.handle('desk:spotify-control', (e, action) => (fromUs(e) && ['toggle', 'next', 'prev'].includes(action) ? spotifyControl(action) : { ok: false }));
ipcMain.handle('desk:folders', (e) => (fromUs(e) ? defaultFolders() : []));
ipcMain.handle('desk:open-folder', async (e, p) => {
  if (!fromUs(e) || typeof p !== 'string') return { ok: false };
  try { if (!fs.statSync(p).isDirectory()) return { ok: false, error: '폴더가 아니에요' }; } catch { return { ok: false, error: '폴더를 찾을 수 없어요 (옮기거나 지웠나요?)' }; }
  const err = await shell.openPath(p); // 파일 탐색기 / Finder로 열기
  return err ? { ok: false, error: err } : { ok: true };
});
ipcMain.handle('desk:pick-folder', async (e) => {
  if (!fromUs(e)) return null;
  const owner = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(owner, { title: '바탕화면에 둘 폴더 고르기', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { name: path.basename(r.filePaths[0]) || r.filePaths[0], path: r.filePaths[0] };
});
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
