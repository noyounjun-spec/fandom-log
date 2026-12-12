// ═══════ 덕질로그 노트북 앱 (Windows · Mac) ═══════
// 화면은 웹사이트(GitHub Pages)에서 불러와요 → GitHub에서 화면을 고치면 앱도 자동으로 최신이 돼요.
// 바탕화면 바꾸기·자동 실행 같은 컴퓨터 기능만 앱 안에 들어 있어요.
// 인터넷이 없으면 앱 안에 들어 있는 화면으로 열려요.
const { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain, screen, globalShortcut, dialog, net, powerMonitor } = require('electron');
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

// 어떤 앱에서 나오는지 → 화면에 보여줄 이름
function sourceOf(app = '') {
  if (/spotify/i.test(app)) return 'spotify-app';
  if (/melon/i.test(app)) return 'melon';
  if (/chrome|msedge|firefox|whale|opera|brave/i.test(app)) return 'browser';
  return 'app';
}
let mediaFailLogged = false;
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
    return { title, artist, album, cover: cover || null, playing: state === 'playing', progress: Number(String(pos).replace(',', '.')) * 1000, duration: Number(dur), app: 'Spotify', source: 'spotify-app', canSeek: true };
  }
  if (process.platform === 'win32') {
    // 1) Windows 미디어 정보: 곡명·가수·진짜 앨범 커버·재생 시간 (Spotify, 브라우저의 유튜브·멜론 등)
    try {
      const m = await wallWin.media();
      if (m && m.title) return { ...m, source: sourceOf(m.app) };
      if (m === null) return null;
    } catch (e) {
      if (!mediaFailLogged) { mediaFailLogged = true; wlog(`미디어 정보 읽기 실패 → 창 제목으로: ${e.message}`); }
    }
    // 2) 예비: Spotify 창 제목 "가수 - 곡 제목" (한글이 깨지지 않게 UTF-8로)
    const title = await runCmd('powershell.exe', ['-NoProfile', '-Command',
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle"]);
    if (!title) return null;
    const i = title.indexOf(' - ');
    if (i > 0 && !/^Spotify( Free| Premium)?$/i.test(title)) {
      lastSpotify = { artist: title.slice(0, i), title: title.slice(i + 3), cover: null, playing: true, source: 'spotify-app' };
      return lastSpotify;
    }
    return lastSpotify ? { ...lastSpotify, playing: false } : null;
  }
  // Linux: playerctl
  const out = await runCmd('playerctl', ['-p', 'spotify', 'metadata', '--format', '{{title}}\t{{artist}}\t{{mpris:artUrl}}\t{{status}}\t{{position}}\t{{mpris:length}}']);
  if (!out) return null;
  const [title, artist, cover, status, pos, len] = out.split('\t');
  return { title, artist, cover: cover || null, playing: status === 'Playing', progress: Number(pos) / 1000, duration: Number(len) / 1000, source: 'spotify-app', canSeek: true };
}

// 재생/멈춤 · 이전 · 다음 · 10초 이동(sec)
async function spotifyControl(action, sec = 0) {
  spCache.at = 0; // 바로 다시 확인
  if (process.platform === 'darwin') {
    const cmd = action === 'seek'
      ? `set player position to ((player position) + (${Number(sec) || 0}))`
      : { toggle: 'playpause', next: 'next track', prev: 'previous track' }[action];
    await runCmd('osascript', ['-e', `if application "Spotify" is running then tell application "Spotify" to ${cmd}`]);
    return { ok: true };
  }
  if (process.platform === 'win32') {
    try {
      const r = await wallWin.mctl(action, sec);
      if (r === 'OK') return { ok: true };
      wlog(`미디어 조작 ${action} ${sec}: ${r}`);
      if (action === 'seek') return { ok: false, error: '이 앱은 10초 이동을 지원하지 않아요' };
    } catch (e) { wlog(`미디어 조작 실패: ${e.message}`); }
    if (action === 'seek') return { ok: false, error: '10초 이동을 하지 못했어요' };
    // 예비: 키보드 미디어 키
    const key = { toggle: 179, next: 176, prev: 177 }[action];
    await runCmd('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys([char]${key})`]);
    return { ok: true };
  }
  const arg = action === 'seek' ? ['position', `${Math.abs(Number(sec) || 0)}${Number(sec) < 0 ? '-' : '+'}`] : [{ toggle: 'play-pause', next: 'next', prev: 'previous' }[action]];
  await runCmd('playerctl', ['-p', 'spotify', ...arg]);
  return { ok: true };
}

// ───────────── Spotify 앱으로 전곡 재생 (무료 계정 OK, 광고 포함) ─────────────
// 1) 곡 이름 → Apple Music 링크(iTunes 검색) → song.link로 Spotify 곡 주소(spotify:track:…) 찾기
// 2) 이 노트북의 Spotify 앱에게 그 곡을 틀라고 하기 (Mac: AppleScript / Windows: 주소 열기 / Linux: playerctl)
const spUri = new Map();
const nrm = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let lastWhy = '';
async function getJson(url) {
  const host = new URL(url).host;
  try {
    const r = await net.fetch(url);
    if (!r.ok) { lastWhy = `${host} ${r.status}`; wlog(`요청 실패 ${host}: HTTP ${r.status}`); return null; }
    return await r.json();
  } catch (e) { lastWhy = `${host} 연결 안 됨`; wlog(`요청 실패 ${host}: ${e.message}`); return null; }
}
async function spotifyUriFor(t) {
  const key = `${nrm(t.title)}|${nrm(t.artist)}`;
  if (/^spotify:track:[A-Za-z0-9]{22}$/.test(t.uri || '')) return t.uri; // 화면이 Spotify에서 이미 찾은 곡
  if (spUri.has(key)) return spUri.get(key);
  lastWhy = '';
  let apple = /(music|itunes)\.apple\.com/.test(t.link || '') ? t.link : null;
  for (const c of apple ? [] : ['US', 'JP', 'KR']) {
    const r = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${t.title} ${t.artist || ''}`.trim(), entity: 'song', limit: '8', country: c })}`);
    const list = r?.results || [];
    const hit = list.find((x) => nrm(x.trackName) === nrm(t.title)) || list.find((x) => nrm(x.trackName).includes(nrm(t.title)));
    if (hit?.trackViewUrl) { apple = hit.trackViewUrl; break; }
  }
  let uri = null;
  if (apple) {
    const r = await getJson(`https://api.song.link/v1-alpha.1/links?${new URLSearchParams({ url: apple, userCountry: 'KR' })}`);
    const sp = r?.linksByPlatform?.spotify;
    const m = `${sp?.nativeAppUriDesktop || ''} ${sp?.url || ''}`.match(/track[:/]([A-Za-z0-9]{22})/);
    if (m) uri = `spotify:track:${m[1]}`;
    else if (r) { lastWhy = 'song.link에 Spotify 주소 없음'; wlog(`song.link 응답에 Spotify 없음: ${Object.keys(r.linksByPlatform || {}).join(',')}`); }
  } else if (!lastWhy) lastWhy = 'Apple Music에서 곡을 못 찾음';
  if (uri || apple) spUri.set(key, uri); // 인터넷이 잠깐 끊긴 건 다음에 다시
  wlog(`Spotify 곡 찾기: ${t.title} / ${t.artist} → ${uri || '못 찾음'}`);
  return uri;
}
async function spotifyIsPlaying(title) {
  spCache.at = 0;
  const n = await spotifyNowCached().catch(() => null);
  const a = nrm(n?.title), b = nrm(title);
  return !!(n?.playing && a && b && (a.includes(b.slice(0, 10)) || b.includes(a.slice(0, 10))));
}
async function spotifyPlayTrack(t) {
  if (!t?.title) return { ok: false };
  const uri = await spotifyUriFor(t);
  if (!uri) return { ok: false, error: 'Spotify에서 이 곡을 찾지 못했어요', why: lastWhy };
  if (process.platform === 'darwin') {
    await runCmd('osascript', ['-e', `tell application "Spotify" to play track "${uri}"`]);
    for (let k = 0; k < 6; k++) { await wait(700); if (await spotifyIsPlaying(t.title)) return { ok: true, uri }; }
    return { ok: false, error: 'Spotify 앱을 열지 못했어요 (Spotify가 깔려 있나요?)', noApp: true };
  }
  if (process.platform === 'win32') {
    // Windows Spotify는 주소를 열면 곡 화면만 보여 줄 때가 있어서, 바로 재생되는 형태를 차례로 시도해요
    const tries = [`${uri}#0:00`, `${uri}:play`, uri];
    for (let k = 0; k < tries.length; k++) {
      try { await shell.openExternal(tries[k]); } catch (e) { wlog(`Spotify 열기 실패: ${e.message}`); return { ok: false, error: 'Spotify 앱을 열지 못했어요', why: e.message, noApp: true }; }
      for (let w = 0; w < (k === 0 ? 7 : 4); w++) { await wait(700); if (await spotifyIsPlaying(t.title)) { wlog(`Spotify 재생 성공 (${k + 1}번째 방법)`); return { ok: true, uri }; } }
    }
    wlog('Spotify: 곡은 열었지만 자동 재생은 안 됨');
    return { ok: false, opened: true, uri, error: 'Spotify에서 곡을 열었어요. Spotify에서 ▶를 눌러 주세요' };
  }
  await runCmd('playerctl', ['-p', 'spotify', 'open', uri]);
  for (let k = 0; k < 5; k++) { await wait(600); if (await spotifyIsPlaying(t.title)) return { ok: true, uri }; }
  return { ok: false, error: 'Spotify 앱을 열지 못했어요', noApp: true };
}
ipcMain.handle('desk:spotify-play', (e, t) => (fromUs(e) ? spotifyPlayTrack({ title: String(t?.title || ''), artist: String(t?.artist || ''), link: String(t?.link || ''), uri: String(t?.uri || '') }) : { ok: false }));

// ───────────── 내 폴더 ─────────────
const fs = require('fs');
const FOLDER_NAMES = [['desktop', '바탕화면'], ['downloads', '다운로드'], ['documents', '문서'], ['pictures', '사진'], ['music', '음악'], ['videos', '동영상']];
function defaultFolders() {
  return FOLDER_NAMES.map(([k, name]) => { try { return { name, path: app.getPath(k) }; } catch { return null; } })
    .filter((f) => f && fs.existsSync(f.path));
}

// 여러 창이 동시에 물어봐도 확인은 0.7초에 한 번만 (확인 중이면 그 결과를 같이 씀)
let spCache = { at: 0, p: null };
const spotifyNowCached = () => (Date.now() - spCache.at < 700 ? spCache.p : (spCache = { at: Date.now(), p: spotifyNow() }).p);

// 바탕화면(아이콘이 있는 폴더) 목록 — Windows는 '공용 바탕화면'(모든 사용자용 아이콘)도 함께
function desktopDirs() {
  const dirs = [app.getPath('desktop')];
  if (process.platform === 'win32' && process.env.PUBLIC) dirs.push(path.join(process.env.PUBLIC, 'Desktop'));
  return dirs.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
}
function listDir(dir) {
  const isDesk = dir === ':desktop';
  const dirs = isDesk ? desktopDirs() : [dir];
  const entries = [];
  for (const d of dirs) {
    let names = [];
    try { names = fs.readdirSync(d); } catch { continue; }
    for (const n of names) {
      if (n.startsWith('.') || /^(desktop\.ini|thumbs\.db|\$recycle\.bin)$/i.test(n)) continue;
      const p = path.join(d, n);
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      entries.push({ name: n.replace(/\.(lnk|url|app)$/i, ''), path: p, dir: st.isDirectory() && !/\.app$/i.test(n), ext: path.extname(n).slice(1).toLowerCase(), size: st.size, mtime: st.mtimeMs });
    }
  }
  entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, 'ko'));
  return { path: dir, name: isDesk ? '바탕화면' : (path.basename(dir) || dir), parent: isDesk ? null : path.dirname(dir), total: entries.length, entries: entries.slice(0, 400) };
}

// 설정 (살아있는 바탕화면 켜기, 아이콘 숨기기)
const PREFS = () => path.join(app.getPath('userData'), 'prefs.json');
let prefs = {};
const loadPrefs = () => { try { prefs = JSON.parse(fs.readFileSync(PREFS(), 'utf8')); } catch { prefs = {}; } };
const savePrefs = () => { try { fs.writeFileSync(PREFS(), JSON.stringify(prefs)); } catch {} };

let win = null, overlay = null, wall = null, tray = null, quitting = false, usingLocal = false;
const wallWin = process.platform === 'win32' ? require('./wallpaper-win.js') : null;
const FAKE_WALL = !!process.env.FANDOM_FAKE_WALL; // 개발용: Windows가 아닌 곳에서 화면 흐름만 시험
const SHORTCUT = 'CommandOrControl+Shift+Alt+D';

// 바탕화면 자리(아이콘 뒤)에 있어도 '가려졌다'고 그리기를 멈추지 않게 (Windows)
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => openOverlay());

// ───────────── 화면에서 부르는 컴퓨터 기능 (우리 화면에서 온 요청만) ─────────────
const fromUs = (e) => OURS(e.senderFrame?.url || '');
ipcMain.handle('desk:status', (e) => fromUs(e) && ({
  ok: true, os: process.platform, app: true, version: app.getVersion(),
  autostart: app.getLoginItemSettings().openAtLogin, folder: WALL_DIR,
  liveSupported: !!wallWin || FAKE_WALL, wallpaper: !!wall, liveError, logPath: LOG(), liveWallpaper: !!prefs.liveWallpaper, hideIcons: !!prefs.hideIcons,
}));
ipcMain.handle('desk:wallpaper', async (e, bytes) => {
  if (!fromUs(e)) return { ok: false, error: '허용되지 않은 화면이에요' };
  return applyWallpaperPng(bytes);
});
ipcMain.handle('desk:overlay-hide', (e) => { if (fromUs(e)) overlay?.hide(); });
ipcMain.handle('desk:spotify-now', (e) => (fromUs(e) ? spotifyNowCached() : null));
ipcMain.handle('desk:list-dir', (e, dir) => (fromUs(e) && typeof dir === 'string' ? listDir(dir) : null));
ipcMain.handle('desk:file-icon', async (e, p) => {
  if (!fromUs(e) || typeof p !== 'string') return null;
  try { return (await app.getFileIcon(p, { size: 'large' })).toDataURL(); } catch { return null; }
});
ipcMain.handle('desk:open-path', async (e, p) => {
  if (!fromUs(e) || typeof p !== 'string' || !fs.existsSync(p)) return { ok: false, error: '찾을 수 없어요 (옮기거나 지웠나요?)' };
  const err = await shell.openPath(p); // 폴더는 탐색기/Finder, 파일은 기본 앱으로
  return err ? { ok: false, error: err } : { ok: true };
});
// 창끼리 일 넘기기 (바탕화면 창은 글자를 칠 수 없어서, 입력이 필요한 일은 '꾸미기' 창에서)
function sendTo(target, payload) {
  if (target === 'overlay') {
    const fresh = !overlay;
    openOverlay();
    const go = () => overlay.webContents.send('fandom-action', payload);
    if (fresh) overlay.webContents.once('did-finish-load', () => setTimeout(go, 1200)); else go();
  } else if (target === 'wallpaper' && wall) wall.webContents.send('fandom-action', payload);
  else if (target === 'main' && win) win.webContents.send('fandom-action', payload);
}
ipcMain.handle('desk:send', (e, target, payload) => { if (fromUs(e)) sendTo(target, payload); });
ipcMain.handle('desk:live-log', (e) => {
  if (!fromUs(e)) return '';
  try { return fs.readFileSync(LOG(), 'utf8').split('\n').slice(-60).join('\n'); } catch { return ''; }
});
ipcMain.handle('desk:live-restart', async (e) => {
  if (!fromUs(e)) return { ok: false };
  wlog('--- 다시 연결 ---');
  await stopLiveWallpaper();
  prefs.liveWallpaper = true; savePrefs();
  return startLiveWallpaper();
});
ipcMain.handle('desk:live-wallpaper', async (e, on) => {
  if (!fromUs(e)) return { ok: false };
  prefs.liveWallpaper = !!on; savePrefs();
  return on ? startLiveWallpaper() : stopLiveWallpaper();
});
ipcMain.handle('desk:hide-icons', async (e, hide) => {
  if (!fromUs(e)) return { ok: false };
  prefs.hideIcons = !!hide; savePrefs();
  if (wallWin) await wallWin.icons(!hide);
  return { ok: true, hideIcons: !!hide };
});
ipcMain.handle('desk:spotify-control', (e, action, sec) => (fromUs(e) && ['toggle', 'next', 'prev', 'seek'].includes(action) ? spotifyControl(action, Math.max(-60, Math.min(60, Number(sec) || 0))) : { ok: false }));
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
  win.on('blur', () => setTimeout(() => sendTo('wallpaper', { fn: 'loadRecap', args: [] }), 700));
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
  overlay.on('hide', () => setTimeout(() => sendTo('wallpaper', { fn: 'loadRecap', args: [] }), 700));
}

// ───────────── 살아있는 바탕화면 (Windows): 덕질로그 창을 바탕화면 그림 자리에 넣고, 클릭을 전달 ─────────────
// 문제 생기면 원인을 볼 수 있게 기록 (설정 화면에서 열 수 있어요)
const LOG = () => path.join(app.getPath('userData'), 'live-wallpaper.log');
function wlog(msg) { try { fs.appendFileSync(LOG(), `[${new Date().toISOString()}] ${msg}\n`); } catch {} }
let liveError = null;

// 바탕화면에서 누른 위치를 덕질로그 바탕화면 창에 '진짜 클릭'으로 전달 (Electron 공식 입력 기능)
let wallScale = 1;
function forwardEvent(line) {
  if (!wall) return;
  const [t, xs, ys, ds] = line.split(' ');
  const x = Math.round(Number(xs) / wallScale), y = Math.round(Number(ys) / wallScale);
  const wc = wall.webContents;
  if (t === 'M') wc.sendInputEvent({ type: 'mouseMove', x, y });
  else if (t === 'D') { wc.sendInputEvent({ type: 'mouseMove', x, y }); wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); }
  else if (t === 'U') wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  else if (t === 'W') { const d = Number(ds) || 0; wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: d, wheelTicksX: 0, wheelTicksY: d / 120, canScroll: true }); }
}
if (wallWin) { wallWin.onEvent(forwardEvent); wallWin.onLog(wlog); }
if (FAKE_WALL) global.__forwardWallEvent = forwardEvent; // 개발용 시험

// 새 방식: 덕질로그 바탕화면을 '모든 창의 맨 아래' 전체 화면 창으로 띄워요.
// 다른 프로그램은 그 위에 뜨고, 이 창은 진짜 클릭을 그대로 받아요 (전달·흉내 없음).
let bottomTimer = null, wallId = null;
async function keepAtBottom() {
  if (!wall || !wallWin || !wallId) return;
  try { const r = await wallWin.bottom(wallId); if (r !== 'OK') wlog(`맨 아래로: ${r}`); } catch (e) { wlog(`맨 아래로 실패: ${e.message}`); }
}
async function startLiveWallpaper() {
  if (wall) return { ok: true };
  if (!wallWin && !FAKE_WALL) return { ok: false, error: '이 기능은 Windows에서 돼요. Mac은 바탕화면 꾸미기(단축키)를 써 주세요' };
  const d = screen.getPrimaryDisplay();
  wallScale = d.scaleFactor || 1;
  liveError = null;
  wall = new BrowserWindow({
    ...d.workArea, // 작업 표시줄은 가리지 않게
    frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, focusable: false, // 눌러도 앞으로 나오지 않는 창 (다른 프로그램 아래에 그대로)
    show: false, backgroundColor: '#1d1d1f', title: '덕질로그 바탕화면', icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  wall.loadURL(`${base()}?wallpaper=1#live`);
  wall.webContents.on('did-fail-load', (e, code, desc, url, isMainFrame) => {
    if (isMainFrame && url.startsWith(REMOTE)) wall.loadURL(`${LOCAL}?wallpaper=1#live`);
  });
  guard(wall);
  wall.on('closed', () => { wall = null; wallId = null; clearInterval(bottomTimer); });
  await new Promise((r) => wall.once('ready-to-show', r));
  wall.showInactive();
  wlog(`바탕화면 창 만듦 (맨 아래 방식) ${JSON.stringify(d.workArea)} scale=${wallScale}`);
  if (!wallWin) return { ok: true }; // 개발용
  try {
    const hwnd = wall.getNativeWindowHandle();
    wallId = (hwnd.length >= 8 ? hwnd.readBigUInt64LE(0) : BigInt(hwnd.readUInt32LE(0))).toString();
    const r = await wallWin.bottom(wallId);
    wlog(`맨 아래로 보내기: ${r}`);
    if (r !== 'OK') liveError = r;
    // 혹시 앞으로 나오면 다시 맨 아래로 (2초마다 확인, 눌렀을 때도)
    clearInterval(bottomTimer);
    bottomTimer = setInterval(keepAtBottom, 2000);
    wall.on('focus', keepAtBottom);
    wall.on('show', keepAtBottom);
    if (prefs.hideIcons) await wallWin.icons(false);
    return { ok: true };
  } catch (err) {
    wlog(`실패: ${err.message}`);
    liveError = err.message;
    return { ok: true, warning: err.message }; // 창은 그대로 (맨 아래로만 못 보냄)
  }
}
async function stopLiveWallpaper() {
  clearInterval(bottomTimer);
  if (wallWin) { try { await wallWin.icons(true); } catch {} }
  wall?.destroy(); wall = null;
  refreshStaticWallpaper();
  return { ok: true };
}
// 살아있는 바탕화면을 끄면 마지막으로 만든 바탕화면 그림으로 다시 칠하기
function refreshStaticWallpaper() {
  try {
    const last = fs.readdirSync(WALL_DIR).filter((f) => /\.png$/.test(f)).sort().pop();
    if (last) require('../server.js').setWallpaper(path.join(WALL_DIR, last)).catch(() => {});
  } catch {}
}

function show() {
  if (!win) create();
  win.show();
  win.focus();
}
const base = () => (usingLocal ? LOCAL : REMOTE);

app.whenReady().then(async () => {
  loadPrefs();
  // 예전 화면 파일이 남아 있지 않게 (화면은 항상 웹사이트의 최신 버전)
  try { await require('electron').session.defaultSession.clearCache(); } catch {}
  wlog(`앱 시작 v${app.getVersion()} ${process.platform} ${require('os').release()}`);
  try { await startServer({ port: PORT }); } catch (e) { if (e.code !== 'EADDRINUSE') console.error(e); }
  const img = nativeImage.createFromPath(ICON).resize({ width: process.platform === 'darwin' ? 18 : 16 });
  tray = new Tray(img);
  tray.setToolTip('덕질로그');
  buildTray();
  tray.on('click', openOverlay);
  globalShortcut.register(SHORTCUT, openOverlay);
  create();
  // 컴퓨터를 켤 때 자동 실행된 경우엔 창 없이 조용히
  if (process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAsHidden) win.hide();
  if (prefs.liveWallpaper) startLiveWallpaper();
  // 앱 자동 업데이트: 켜고 30초 뒤, 그다음엔 3시간마다 새 버전 확인
  setTimeout(checkAppUpdate, 30e3);
  setInterval(checkAppUpdate, 3 * 3600e3);
  // 받아 둔 새 버전은 컴퓨터를 3분 넘게 안 쓰고 있을 때 조용히 설치하고 다시 켜요 (끌 때도 설치돼요)
  setInterval(() => { if (updateReady && powerMonitor.getSystemIdleTime() >= 3 * 60) installUpdate(true); }, 60e3);
});

function buildTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '덕질로그 열기', click: show },
    { label: '바탕화면에서 꾸미기', accelerator: SHORTCUT, click: openOverlay },
    { label: '새로 고침 (최신 화면 받기)', click: () => { usingLocal = false; show(); win.loadURL(`${REMOTE}#recap`); wall?.loadURL(`${REMOTE}?wallpaper=1#live`); overlay?.loadURL(`${REMOTE}?overlay=1#live`); } },
    ...(updateReady ? [{ label: `✨ 새 버전 v${updateReady.version} 설치하고 다시 시작`, click: () => installUpdate(true) }]
      : [{ label: '업데이트 확인', click: () => checkAppUpdate(true) }]),
    { type: 'separator' },
    { label: `종료 (v${app.getVersion()})`, click: () => { quitting = true; app.quit(); } },
  ]));
  tray.setToolTip(updateReady ? `덕질로그 — 새 버전 v${updateReady.version} 준비됨` : '덕질로그');
}

// ═════════════ 앱 자동 업데이트 ═════════════
// GitHub Releases의 'desktop-latest'에 새 버전이 올라오면 뒤에서 받아 두었다가 설치해요.
// Windows: electron-updater (설치 파일을 조용히 실행)
// Mac: 서명 없는 앱이라 macOS 기본 업데이트를 못 써서, 새 dmg를 받아 응용 프로그램 폴더의 앱을 바꿔 끼워요
const RELEASE = 'https://github.com/noyounjun-spec/fandom-log/releases/download/desktop-latest';
let updateReady = null, checking = false, winUpdater = null, lastManual = false;
// 직접 '업데이트 확인'을 눌렀을 때 결과 알려 주기
function tellUpdate(msg) { wlog(msg); if (lastManual) { lastManual = false; try { tray?.displayBalloon?.({ title: '덕질로그', content: msg }); } catch {} dialog.showMessageBox({ type: 'info', message: msg, buttons: ['확인'] }).catch(() => {}); } }
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
function markReady(version, extra = {}) {
  if (updateReady?.version === version) return;
  updateReady = { version, ...extra };
  wlog(`새 버전 v${version} 받아 둠 (지금 v${app.getVersion()})`);
  buildTray();
  try { tray?.displayBalloon?.({ title: '덕질로그', content: `새 버전 v${version}이 준비됐어요. 3분 쉬는 동안 자동으로 설치돼요 (트레이 메뉴에서 바로 설치도 돼요).` }); } catch {}
}
async function checkAppUpdate(manual = false) {
  if (!app.isPackaged || checking || updateReady) return;
  checking = true;
  lastManual = manual;
  try {
    if (process.platform === 'win32') {
      if (!winUpdater) {
        winUpdater = require('electron-updater').autoUpdater;
        winUpdater.setFeedURL({ provider: 'generic', url: RELEASE });
        winUpdater.autoDownload = true;
        winUpdater.autoInstallOnAppQuit = true; // 끌 때도 설치
        winUpdater.logger = { info: () => {}, warn: (m) => wlog(`업데이트: ${m}`), error: (m) => wlog(`업데이트 오류: ${m}`), debug: () => {} };
        winUpdater.on('update-downloaded', (i) => markReady(i.version));
        winUpdater.on('update-not-available', () => tellUpdate(`최신 버전이에요 (v${app.getVersion()})`));
        winUpdater.on('update-available', (i) => tellUpdate(`새 버전 v${i.version}을 받는 중이에요. 다 받으면 트레이 메뉴에 설치 버튼이 생겨요`));
        winUpdater.on('error', (e) => wlog(`업데이트 오류: ${e?.message || e}`));
      }
      await winUpdater.checkForUpdates();
    } else if (process.platform === 'darwin') {
      await checkMacUpdate();
    }
  } catch (e) { tellUpdate(`업데이트 확인 실패: ${e.message}`); }
  checking = false;
}
async function checkMacUpdate() {
  const r = await net.fetch(`${RELEASE}/latest-mac.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return;
  const info = await r.json();
  if (!info?.version || !newer(info.version, app.getVersion())) return tellUpdate(`최신 버전이에요 (v${app.getVersion()})`);
  tellUpdate(`새 버전 v${info.version}을 받는 중이에요. 다 받으면 트레이 메뉴에 설치 버튼이 생겨요`);
  const appPath = path.resolve(process.execPath, '..', '..', '..'); // …/덕질로그.app
  if (!appPath.endsWith('.app') || appPath.startsWith('/Volumes/')) return wlog('Mac 업데이트: 응용 프로그램 폴더에서 실행하지 않아 건너뜀');
  try { fs.accessSync(path.dirname(appPath), fs.constants.W_OK); } catch { return wlog('Mac 업데이트: 앱 폴더에 쓸 수 없어 건너뜀'); }
  const dmg = path.join(app.getPath('temp'), `FandomLog-${info.version}.dmg`);
  if (!fs.existsSync(dmg)) {
    const res = await net.fetch(`${RELEASE}/${info.file || 'FandomLog-mac.dmg'}?v=${info.version}`);
    if (!res.ok) throw new Error(`dmg ${res.status}`);
    const tmp = `${dmg}.part`;
    await require('stream/promises').pipeline(require('stream').Readable.fromWeb(res.body), fs.createWriteStream(tmp));
    fs.renameSync(tmp, dmg);
  }
  markReady(info.version, { dmg, appPath });
}
// relaunch: 설치 뒤 다시 켜기
function installUpdate(relaunch) {
  if (!updateReady || updateReady.installing) return;
  updateReady.installing = true; // 두 번 실행되지 않게
  wlog(`새 버전 v${updateReady.version} 설치 시작`);
  if (process.platform === 'win32' && winUpdater) {
    quitting = true;
    return winUpdater.quitAndInstall(true, relaunch); // 조용히 설치
  }
  if (process.platform === 'darwin' && updateReady.dmg) {
    const sh = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done
MP=$(mktemp -d /tmp/fandomlog.XXXXXX)
hdiutil attach -nobrowse -quiet -mountpoint "$MP" "$DMG" || { ${relaunch ? 'open "$APP"; ' : ''}exit 1; }
SRC=$(ls -d "$MP"/*.app | head -1)
if [ -n "$SRC" ] && ditto "$SRC" "$APP.new"; then rm -rf "$APP" && mv "$APP.new" "$APP"; else rm -rf "$APP.new"; fi
hdiutil detach -quiet "$MP"; rm -f "$DMG"
${relaunch ? 'open "$APP"' : ''}`;
    require('child_process').spawn('/bin/bash', ['-c', sh], { detached: true, stdio: 'ignore', env: { ...process.env, DMG: updateReady.dmg, APP: updateReady.appPath } }).unref();
    quitting = true;
    app.quit();
  }
}

app.on('activate', show); // Mac: 독 아이콘 클릭
app.on('before-quit', () => {
  quitting = true;
  if (process.platform === 'darwin' && updateReady?.dmg) installUpdate(false);
});
// 끌 때는 아이콘을 다시 보이게 하고 바탕화면을 원래대로
let cleaned = false;
app.on('will-quit', (e) => {
  if (cleaned || !wall || !wallWin) return;
  e.preventDefault();
  cleaned = true;
  stopLiveWallpaper().finally(() => { wallWin.stop(); app.quit(); });
});
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => {}); // 창을 닫아도 계속 실행
