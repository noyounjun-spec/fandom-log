# 덕질로그 Windows 도우미 (노트북 앱이 켜 두고 한 줄씩 명령을 보내요)
# - 바탕화면 창을 맨 아래로, 바탕화면 아이콘 숨기기/보이기  (wallpaper-win.cs)
# - Windows '미디어 정보'로 지금 재생 중인 곡 읽기 + 재생/멈춤/이전/다음/10초 이동
#   (Spotify, 크롬·엣지의 유튜브·멜론 등 볼륨 옆에 곡이 뜨는 모든 앱)

# 한글이 깨지지 않게 UTF-8로 주고받기
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$wallOk = $true
try { Add-Type -TypeDefinition $env:FANDOM_CS -Language CSharp } catch { $wallOk = $false; [Console]::Out.WriteLine('LOG wall helper compile failed: ' + $_.Exception.Message) }

# ── Windows 미디어 정보 (WinRT) ──
$global:mediaReady = $false
function Init-Media {
  if ($global:mediaReady) { return }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $global:asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
  [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
  $global:mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 5000
  $global:mediaReady = $true
}
function Await($op, $type, $ms = 1500) {
  $t = $global:asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
  if (-not $t.Wait($ms)) { throw "timeout" }
  $t.Result
}
# 재생 중인 곡 고르기: 재생 중인 것 우선, 그중 Spotify 우선. 덕질로그 자신은 빼기
function Pick-Session {
  $all = @($global:mgr.GetSessions() | Where-Object { $_.SourceAppUserModelId -notmatch 'fandomlog|electron' })
  $playing = @($all | Where-Object { $_.GetPlaybackInfo().PlaybackStatus -eq 'Playing' })
  $sp = @($playing | Where-Object { $_.SourceAppUserModelId -match 'Spotify' })
  if ($sp.Count) { return $sp[0] }
  if ($playing.Count) { return $playing[0] }
  $cur = $global:mgr.GetCurrentSession()
  if ($cur -and $cur.SourceAppUserModelId -notmatch 'fandomlog|electron') { return $cur }
  if ($all.Count) { return $all[0] }
  return $null
}
$global:thumbKey = ''
$global:thumb = $null
$global:thumbTries = 0
function Read-Thumb($p) {
  $st = Await ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]) 1200
  $size = [uint32]$st.Size
  if ($size -le 0) { return $null }
  $reader = [Windows.Storage.Streams.DataReader]::new($st.GetInputStreamAt(0))
  Await ($reader.LoadAsync($size)) ([uint32]) 1200 | Out-Null
  $bytes = New-Object byte[] $size
  $reader.ReadBytes($bytes)
  $type = if ($st.ContentType) { $st.ContentType } else { 'image/jpeg' }
  return 'data:' + $type + ';base64,' + [Convert]::ToBase64String($bytes)
}
function Media-Json {
  Init-Media
  $s = Pick-Session
  if (-not $s) { return 'null' }
  $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 1500
  if (-not $p.Title) { return 'null' }
  # 앨범 커버는 곡이 바뀔 때만 새로 읽기
  $key = $p.Title + '|' + $p.Artist
  if ($key -ne $global:thumbKey) { $global:thumbKey = $key; $global:thumb = $null; $global:thumbTries = 0 }
  # 곡이 막 바뀌면 커버가 늦게 준비될 때가 있어서, 없으면 다음 확인 때 다시
  if (-not $global:thumb -and $global:thumbTries -lt 5 -and $p.Thumbnail) {
    $global:thumbTries++
    try { $global:thumb = Read-Thumb $p } catch { [Console]::Out.WriteLine('LOG thumb ' + $global:thumbTries + ': ' + $_.Exception.Message) }
  }
  $i = $s.GetPlaybackInfo()
  $t = $s.GetTimelineProperties()
  $playing = ($i.PlaybackStatus -eq 'Playing')
  $pos = $t.Position.TotalMilliseconds
  if ($playing -and $t.LastUpdatedTime.Year -gt 2000) { $pos += ([DateTimeOffset]::Now - $t.LastUpdatedTime).TotalMilliseconds }
  $dur = $t.EndTime.TotalMilliseconds
  if ($dur -gt 0 -and $pos -gt $dur) { $pos = $dur }
  $o = [ordered]@{ app = $s.SourceAppUserModelId; title = $p.Title; artist = $p.Artist; album = $p.AlbumTitle; cover = $global:thumb; playing = $playing; progress = [math]::Round($pos); duration = [math]::Round($dur); canSeek = [bool]$i.Controls.IsPlaybackPositionEnabled }
  return ($o | ConvertTo-Json -Compress)
}
function Media-Ctl($a, $sec) {
  Init-Media
  $s = Pick-Session
  if (-not $s) { return 'NO no-session' }
  switch ($a) {
    'toggle' { $op = $s.TryTogglePlayPauseAsync() }
    'next' { $op = $s.TrySkipNextAsync() }
    'prev' { $op = $s.TrySkipPreviousAsync() }
    'seek' {
      $t = $s.GetTimelineProperties()
      $pos = $t.Position
      if ($s.GetPlaybackInfo().PlaybackStatus -eq 'Playing' -and $t.LastUpdatedTime.Year -gt 2000) { $pos = $pos.Add([DateTimeOffset]::Now - $t.LastUpdatedTime) }
      $target = $pos.Add([TimeSpan]::FromSeconds([double]$sec))
      if ($target.Ticks -lt 0) { $target = [TimeSpan]::Zero }
      $op = $s.TryChangePlaybackPositionAsync($target.Ticks)
    }
    default { return 'NO unknown' }
  }
  if (Await $op ([bool]) 1500) { return 'OK' } else { return 'NO refused' }
}

[Console]::Out.WriteLine('READY'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  $id = ''
  if ($line -match '^(\d+) (.*)$') { $id = $matches[1] + ' '; $line = $matches[2] }
  $p = $line.Split(' ')
  $out = 'ERR unknown'
  try {
    switch ($p[0]) {
      'bottom' { if ($wallOk) { $out = [FandomWall]::SendToBottom([long]$p[1]) } else { $out = 'ERR wall helper unavailable' } }
      'icons' { if ($wallOk) { $out = [string][FandomWall]::ShowIcons($p[1] -eq 'show') } else { $out = 'False' } }
      'attach' { if ($wallOk) { $out = [FandomWall]::Attach([long]$p[1], [int]$p[2], [int]$p[3], [int]$p[4], [int]$p[5]) } else { $out = 'ERR wall helper unavailable' } }
      'detach' { if ($wallOk) { [FandomWall]::StopForwarding(); [FandomWall]::Detach() }; $out = 'OK' }
      'media' { $out = Media-Json }
      'mctl' { $out = Media-Ctl $p[1] $p[2] }
      default { $out = 'ERR unknown' }
    }
  } catch { $out = 'ERR ' + ($_.Exception.Message -replace '[\r\n]+', ' ') }
  [Console]::Out.WriteLine($id + $out)
  [Console]::Out.Flush()
}
if ($wallOk) { [FandomWall]::StopForwarding(); [FandomWall]::Detach(); [FandomWall]::ShowIcons($true) | Out-Null }
