// ═══════ 사이트를 운영하는 사람이 한 번만 채우는 설정 ═══════
// 비워 둬도 앱은 동작해요. 채우면 해당 연결 버튼이 켜져요.
// (아래 값들은 '공개용' 값이라 이 파일에 적어도 괜찮아요. 비밀번호·Client Secret은 절대 넣지 마세요.)
window.FANDOM_CONFIG = {
  // Spotify 개발자 대시보드(https://developer.spotify.com/dashboard)에서 만든 앱의 Client ID
  // Redirect URI에는 아래 두 주소를 모두 등록하세요
  //   https://noyounjun-spec.github.io/fandom-log/   (웹사이트)
  //   http://127.0.0.1:47816/                         (노트북 앱)
  spotifyClientId: '',

  // Last.fm API 키 (https://www.last.fm/api/account/create)
  lastfmApiKey: '6e131dadeb3f4749e6cda002302a3121',
  // YouTube API 키 (전곡 재생용, 없으면 비워 두세요). 설정 → 전곡으로 듣기에서 기기마다 넣을 수도 있어요.
  // 공개되는 키라서 Google Cloud에서 웹사이트 제한(https://noyounjun-spec.github.io/*)을 꼭 걸어 주세요.
  youtubeApiKey: '',

  // 노트북 앱 설치 파일 (GitHub Releases에 자동으로 올라가요)
  desktopDownload: {
    windows: 'https://github.com/noyounjun-spec/fandom-log/releases/download/desktop-latest/FandomLog-Setup.exe',
    mac: 'https://github.com/noyounjun-spec/fandom-log/releases/download/desktop-latest/FandomLog-mac.dmg',
  },
};
