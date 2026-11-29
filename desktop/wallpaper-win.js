// Windows 살아있는 바탕화면 도우미 실행기
// wallpaper-win.cs 를 PowerShell 안에서 컴파일해서 계속 켜 두고, 한 줄씩 명령을 보내요.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition $env:FANDOM_CS -Language CSharp
[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $p = $line.Split(' ')
  try {
    switch ($p[0]) {
      'attach' { $r = [FandomWall]::Attach([long]$p[1], [int]$p[2], [int]$p[3], [int]$p[4], [int]$p[5]); if ($r -eq 'OK') { [FandomWall]::StartForwarding() }; [Console]::Out.WriteLine($r) }
      'bottom' { [Console]::Out.WriteLine([FandomWall]::SendToBottom([long]$p[1])) }
      'detach' { [FandomWall]::StopForwarding(); [FandomWall]::Detach(); [Console]::Out.WriteLine('OK') }
      'icons'  { [Console]::Out.WriteLine([string][FandomWall]::ShowIcons($p[1] -eq 'show')) }
      default  { [Console]::Out.WriteLine('ERR unknown') }
    }
  } catch { [Console]::Out.WriteLine('ERR ' + $_.Exception.Message) }
  [Console]::Out.Flush()
}
[FandomWall]::StopForwarding(); [FandomWall]::Detach(); [FandomWall]::ShowIcons($true) | Out-Null
`;

let ps = null, ready = null, buf = '';
let onEvent = () => {}; // 바탕화면 마우스 이벤트 받는 곳
let onLog = () => {};
const waiting = [];

function start() {
  if (ready) return ready;
  ready = new Promise((resolve, reject) => {
    const cs = fs.readFileSync(path.join(__dirname, 'wallpaper-win.cs'), 'utf8');
    ps = spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { env: { ...process.env, FANDOM_CS: cs }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => reject(new Error('도우미가 시작되지 않았어요')), 30000);
    ps.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line === 'READY') { clearTimeout(timer); resolve(); }
        else if (line.startsWith('EV ')) onEvent(line.slice(3));
        else if (line.startsWith('LOG ')) onLog(line.slice(4));
        else if (line) waiting.shift()?.(line);
      }
    });
    ps.stderr.on('data', (d) => onLog('[helper] ' + d.toString().trim()));
    ps.on('exit', () => { ps = null; ready = null; while (waiting.length) waiting.shift()('ERR exited'); });
    ps.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
  return ready;
}

async function send(cmd) {
  await start();
  return new Promise((res) => { waiting.push(res); ps.stdin.write(cmd + '\n'); });
}

module.exports = {
  // hwnd: 덕질로그 창 번호, rect: 화면 위치(실제 픽셀)
  attach: (hwnd, r) => send(`attach ${hwnd} ${r.x} ${r.y} ${r.width} ${r.height}`),
  bottom: (hwnd) => send(`bottom ${hwnd}`),
  detach: () => (ps ? send('detach') : Promise.resolve('OK')),
  icons: (show) => send(`icons ${show ? 'show' : 'hide'}`),
  stop: () => { try { ps?.stdin.end(); } catch {} },
  onEvent: (cb) => { onEvent = cb; },
  onLog: (cb) => { onLog = cb; },
};
