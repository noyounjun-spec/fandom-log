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
  // YouTube API 키는 여기에 넣지 마세요 (이 파일은 GitHub·웹사이트에 공개돼요).
  // - 사용자: [연동·설정 → 전곡으로 듣기]에서 각자 자기 키를 넣어요 (그 기기에만 저장)
  // - 개발: 저장소 맨 위의 .env 에 YOUTUBE_API_KEY=… 를 적고 'node server.js'로 띄우면 자동으로 쓰여요
  youtubeApiKey: '',

  // 노트북 앱 설치 파일 (GitHub Releases에 자동으로 올라가요)
  desktopDownload: {
    windows: 'https://github.com/noyounjun-spec/fandom-log/releases/download/desktop-latest/FandomLog-Setup.exe',
    mac: 'https://github.com/noyounjun-spec/fandom-log/releases/download/desktop-latest/FandomLog-mac.dmg',
  },
};
