// ═══════ 덕질로그 노트북 연결 프로그램 ═══════
// 1) 앱 화면을 보내 주고 (데이터는 브라우저 안에 저장)
// 2) 앱에서 '완료'를 누르면 이 컴퓨터의 진짜 바탕화면을 바꿔 줘요 (Windows / Mac / Linux GNOME)
// 3) 원하면 컴퓨터를 켤 때 자동으로 실행돼요
// 실행: node server.js        앱 창까지 열기: node server.js --open
// 노트북 앱(desktop/main.js)도 이 파일을 그대로 사용해요
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

// .env (GitHub에 안 올라가는 비밀 값)를 읽어요 — 'node server.js'로 이 컴퓨터에서 띄울 때만 써요
function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {} // .env가 없으면 그냥 넘어가요
}
const LOCAL_DEV = require.main === module; // 노트북 앱(설치본) 안에서는 .env를 쓰지 않아요
if (LOCAL_DEV) loadEnv();

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1'; // Spotify 로그인은 'localhost' 대신 127.0.0.1 주소만 허용
const ROOT = path.join(__dirname, 'public');
const APP_URL = `http://${HOST}:${PORT}/#live`;
const WALL_DIR = path.join(os.homedir(), 'Pictures', '덕질로그');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

// ───────────── 바탕화면 바꾸기 (운영체제별) ─────────────
const run = (cmd, args, env) => new Promise((res, rej) =>
  execFile(cmd, args, { timeout: 20000, env: { ...process.env, ...env }, windowsHide: true }, (err, out, errOut) => (err ? rej(new Error(String(errOut || err.message).trim())) : res(out))));

async function setWallpaper(file) {
  if (process.platform === 'win32') {
    // 화면 꽉 채우기(Fill) 설정 후 Windows에 바탕화면 변경 요청
    const ps = `Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value '10'
Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name TileWallpaper -Value '0'
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public class FandomWall { [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SystemParametersInfo(int a, int b, string c, int d); }'
if (-not [FandomWall]::SystemParametersInfo(20, 0, $env:FANDOM_WALL, 3)) { throw 'Windows가 바탕화면 변경을 거부했어요' }`;
    return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { FANDOM_WALL: file });
  }
  if (process.platform === 'darwin') {
    // 처음 한 번 "System Events 제어 허용" 창이 뜨면 '허용'을 눌러 주세요
    return run('osascript', ['-e', 'on run argv', '-e', 'tell application "System Events" to tell every desktop to set picture to (item 1 of argv)', '-e', 'end run', file]);
  }
  const uri = `file://${file}`;
  await run('gsettings', ['set', 'org.gnome.desktop.background', 'picture-uri', uri]);
  await run('gsettings', ['set', 'org.gnome.desktop.background', 'picture-uri-dark', uri]).catch(() => {});
}

// PNG 이미지를 저장하고 바탕화면으로 설정 (노트북 앱·로컬 서버 공통)
async function applyWallpaperPng(png) {
  png = Buffer.from(png);
  if (png.subarray(1, 4).toString() !== 'PNG') return { ok: false, status: 400, error: '이미지가 아니에요' };
  fs.mkdirSync(WALL_DIR, { recursive: true });
  // 매번 새 이름으로 저장 (같은 이름이면 Mac이 예전 그림을 계속 보여줌), 예전 파일은 정리
  const file = path.join(WALL_DIR, `바탕화면-${Date.now()}.png`);
  fs.writeFileSync(file, png);
  for (const f of fs.readdirSync(WALL_DIR).filter((f) => /^바탕화면-\d+\.png$/.test(f)).sort().slice(0, -3)) fs.rmSync(path.join(WALL_DIR, f), { force: true });
  try {
    await setWallpaper(file);
    console.log(`🖼  바탕화면을 바꿨어요: ${file}`);
    return { ok: true, file };
  } catch (e) {
    console.error('바탕화면 변경 실패:', e.message);
    const hint = process.platform === 'darwin'
      ? 'Mac 시스템 설정 → 개인정보 보호 및 보안 → 자동화에서 덕질로그의 "System Events"를 켜 주세요'
      : '바탕화면을 바꾸지 못했어요';
    return { ok: false, status: 500, error: hint, detail: e.message, file };
  }
}

// ───────────── 컴퓨터 켤 때 자동 실행 ─────────────
const AUTOSTART = {
  win32: path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', '덕질로그.vbs'),
  darwin: path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.fandomlog.desktop.plist'),
  linux: path.join(os.homedir(), '.config', 'autostart', 'fandom-log.desktop'),
}[process.platform];
const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let autostartHooks = null; // 노트북 앱이 넘겨주는 자동 실행 기능
function setAutostart(enable) {
  if (autostartHooks) return autostartHooks.set(enable);
  if (!AUTOSTART) throw new Error('이 운영체제는 자동 실행을 지원하지 않아요');
  if (!enable) return fs.rmSync(AUTOSTART, { force: true });
  fs.mkdirSync(path.dirname(AUTOSTART), { recursive: true });
  const node = process.execPath, server = __filename;
  if (process.platform === 'win32') {
    // 창 없이 조용히 실행
    fs.writeFileSync(AUTOSTART, `CreateObject("WScript.Shell").Run """${node}"" ""${server}""", 0, False\r\n`, 'utf16le');
  } else if (process.platform === 'darwin') {
    fs.writeFileSync(AUTOSTART, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.fandomlog.desktop</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(server)}</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
`);
  } else {
    fs.writeFileSync(AUTOSTART, `[Desktop Entry]\nType=Application\nName=덕질로그\nExec="${node}" "${server}"\nX-GNOME-Autostart-enabled=true\n`);
  }
}

// ───────────── 요청 처리 ─────────────
// 바탕화면·자동 실행 기능은 '이 컴퓨터에서 연 덕질로그 화면'에서 온 요청만 받음 (다른 사이트·다른 기기 차단)
function trusted(req) {
  const ip = req.socket.remoteAddress || '';
  const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const origin = req.headers.origin;
  return local && (!origin || new URL(origin).host === req.headers.host);
}
function readBody(req, limit) {
  return new Promise((res, rej) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { rej(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => res(Buffer.concat(chunks)));
    req.on('error', rej);
  });
}
const sendJson = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };

async function handleDesktop(req, res, p) {
  if (!trusted(req)) return sendJson(res, 403, { error: '이 컴퓨터에서 연 화면에서만 쓸 수 있어요' });
  if (p === '/api/desktop/status') {
    const autostart = autostartHooks ? autostartHooks.get() : !!AUTOSTART && fs.existsSync(AUTOSTART);
    return sendJson(res, 200, { ok: true, os: process.platform, app: !!autostartHooks, autostart, folder: WALL_DIR });
  }
  if (p === '/api/desktop/wallpaper' && req.method === 'POST') {
    const png = await readBody(req, 40 * 1024 * 1024);
    const r = await applyWallpaperPng(png);
    return sendJson(res, r.ok ? 200 : r.status || 500, r);
  }
  if (p === '/api/desktop/autostart' && req.method === 'POST') {
    const { enable } = JSON.parse((await readBody(req, 1000)).toString() || '{}');
    setAutostart(!!enable);
    return sendJson(res, 200, { ok: true, autostart: !!enable });
  }
  return sendJson(res, 404, { error: 'not found' });
}

async function handle(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (p.startsWith('/api/desktop/')) return await handleDesktop(req, res, p);
  } catch (e) { return sendJson(res, 500, { error: e.message }); }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    // 이 컴퓨터에서 개발할 때만: .env의 YouTube 키를 화면에 넘겨 줘요 (파일에는 저장되지 않아요)
    if (LOCAL_DEV && p === '/config.js' && process.env.YOUTUBE_API_KEY) {
      data = Buffer.concat([data, Buffer.from(`\nwindow.FANDOM_CONFIG.youtubeApiKey = ${JSON.stringify(process.env.YOUTUBE_API_KEY)}; // .env에서 (개발용)\n`)]);
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// 앱을 '앱 창'으로 열기 (주소창 없는 창)
function openApp() {
  if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', 'msedge', `--app=${APP_URL}`], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
  else if (process.platform === 'darwin') spawn('open', [APP_URL], { detached: true, stdio: 'ignore' }).unref();
  else spawn('xdg-open', [APP_URL], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

// 노트북 앱에서 쓰는 시작 함수
function startServer({ port = PORT, autostart } = {}) {
  if (autostart) autostartHooks = autostart;
  return new Promise((res, rej) => {
    const srv = http.createServer(handle);
    srv.once('error', rej);
    srv.listen(port, HOST, () => res(srv));
  });
}
module.exports = { startServer, setWallpaper, applyWallpaperPng, WALL_DIR };

// 'node server.js'로 직접 실행했을 때
if (require.main === module) {
  const server = http.createServer(handle);
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.log('덕질로그가 이미 실행 중이에요.');
      if (process.argv.includes('--open')) openApp();
      setTimeout(() => process.exit(0), 500);
    } else throw e;
  });
  // 0.0.0.0: 같은 와이파이의 폰·패드에서도 열 수 있게
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`🎀 덕질로그 실행 중: http://${HOST}:${PORT}`);
    const nets = Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal);
    for (const n of nets) console.log(`   같은 와이파이의 폰·패드에서: http://${n.address}:${PORT}`);
    console.log('   이 창을 닫으면 덕질로그가 꺼져요. (설정에서 "컴퓨터 켤 때 자동 실행"을 켜면 창 없이 실행돼요)');
    if (process.argv.includes('--open')) openApp();
  });
}
