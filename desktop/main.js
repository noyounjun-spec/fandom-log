// ═══════ 덕질로그 노트북 앱 (Windows · Mac) ═══════
// 설치 파일로 깔면: 덕질로그 창이 열리고, '완료'를 누르면 노트북 바탕화면이 바뀌어요.
// 창을 닫아도 작업 표시줄/메뉴 막대 아이콘으로 남아서, 노래가 바뀌면 바탕화면도 계속 바뀌어요.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const { startServer } = require('../server.js');

const PORT = 47816; // 고정 (주소가 바뀌면 저장된 기록을 못 찾아요)
const URL = `http://127.0.0.1:${PORT}/`;
const ICON = path.join(__dirname, '..', 'public', 'icons', 'icon-512.png');

let win = null, tray = null, quitting = false;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => show());

function create() {
  win = new BrowserWindow({
    width: 1240, height: 860, minWidth: 380, minHeight: 600, title: '덕질로그', icon: ICON,
    autoHideMenuBar: true, backgroundColor: '#f7f5fa',
    webPreferences: { backgroundThrottling: false }, // 창이 숨겨져 있어도 '지금 재생 중' 확인 계속
  });
  win.loadURL(`${URL}#recap`);
  // 바깥 링크(음악 앱, Spotify 로그인 등)는 기본 브라우저/앱으로
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(URL)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(URL) && !url.startsWith('https://accounts.spotify.com')) { e.preventDefault(); shell.openExternal(url); }
  });
  // 닫기 = 숨기기 (완전히 끄려면 아이콘 메뉴의 '종료')
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
}
function show() {
  if (!win) create();
  win.show();
  win.focus();
}

app.whenReady().then(async () => {
  try {
    await startServer({
      port: PORT,
      autostart: {
        get: () => app.getLoginItemSettings().openAtLogin,
        set: (on) => app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: ['--hidden'] }),
      },
    });
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e; // 이미 켜져 있으면 그 화면을 사용
  }
  const img = nativeImage.createFromPath(ICON).resize({ width: process.platform === 'darwin' ? 18 : 16 });
  tray = new Tray(img);
  tray.setToolTip('덕질로그');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '덕질로그 열기', click: show },
    { label: '바탕화면 모드', click: () => { show(); win.loadURL(`${URL}#live`); } },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', show);
  create();
  // 컴퓨터를 켤 때 자동 실행된 경우엔 창 없이 조용히
  if (process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden) win.hide();
});

app.on('activate', show); // Mac: 독 아이콘 클릭
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => {}); // 창을 닫아도 계속 실행
