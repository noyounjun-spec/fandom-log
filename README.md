# 🎀 덕질로그

내 덕질(노래·사진·공연·굿즈)이 **살아있는 바탕화면**이 되는 앱이에요.

- **웹사이트**: https://noyounjun-spec.github.io/fandom-log/
- **노트북 앱 (Windows / Mac)**: [Releases → desktop-latest](https://github.com/noyounjun-spec/fandom-log/releases/tag/desktop-latest)

## 무엇을 하나요
- **처음 들어가면** 빈 바탕화면 틀이 보여요. ＋를 눌러 채우면 내 바탕화면이 돼요.
- **올해의 노래 ＋** → 노래 검색, 또는 **음악 앱에서 노래를 틀고 돌아오면** 그 노래로 자동 선택. 화면이 잠금화면처럼 바뀌고, 배경은 **앨범 커버를 흐리게** 한 색이 돼요.
- **지금 재생 중 자동 표시**: Spotify(또는 Last.fm)를 연결해 두면, 어느 기기에서 노래를 틀든 몇 초 안에 바탕화면에 곡·커버·재생 시간이 뜨고 배경색이 바뀌어요.
- **로그인 없음**: 기록·사진·설정은 각자의 기기에만 저장돼요. 몇 명이 동시에 써도 괜찮아요.
- **앱처럼 설치**: 휴대폰·패드 홈 화면에 추가하면 열자마자 바탕화면 모드가 떠요.

## 기기별 바탕화면 적용
| 기기 | 방법 |
|---|---|
| **Windows / Mac 노트북** | 노트북 앱을 설치하고 열면 "이 노트북 바탕화면으로 쓸까요?" → **완료**. 그다음부터는 노래가 바뀌거나 사진을 추가하면 바탕화면이 자동으로 바뀌어요. 창을 닫아도 아이콘으로 남아 계속 동작하고, 컴퓨터를 켤 때 자동으로 실행돼요. |
| **iPhone / iPad** | 앱의 **📲 내 기기 배경화면으로 적용** → 처음 한 번 '단축어'를 만들면 다음부터는 버튼 한 번으로 바뀌어요. (Apple이 앱의 배경화면 직접 변경을 막아 두었어요) |
| **Android / 갤럭시 탭** | **📲 적용**으로 저장 → 갤러리에서 '배경화면으로 설정'. 음악 앱에서 **공유 → 덕질로그**를 고르면 그 노래로 바뀌어요. |

### 업데이트
- **웹사이트·휴대폰 앱**: GitHub에서 `public/` 폴더를 고치면 1~2분 뒤 자동으로 최신이 돼요.
- **노트북 앱**: 화면은 웹사이트에서 불러와요. 그래서 `public/` 폴더를 고치면 노트북 앱도 다시 열 때 자동으로 최신이 돼요. 바로 받으려면 아이콘 메뉴의 **새로 고침**을 누르세요.
  - 앱 자체를 다시 설치해야 하는 건 `desktop/`와 `server.js`(바탕화면 바꾸기·자동 실행 기능)를 고쳤을 때뿐이에요.
  - 인터넷이 없으면 앱 안에 들어 있는 화면으로 열려요.

### 노트북 앱 설치할 때
- **Windows**: `FandomLog-Setup.exe` 실행. "Windows의 PC 보호" 창이 뜨면 **추가 정보 → 실행**을 누르세요. (서명 인증서가 없는 무료 앱이라 뜨는 창이에요)
- **Mac**: `FandomLog-mac.dmg`를 열고 덕질로그를 응용 프로그램으로 옮기세요. 처음 열 때 막히면 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**를 누르세요. 바탕화면을 바꿀 때 "System Events 제어" 허용 창이 뜨면 **허용**을 누르세요.

## 운영자가 한 번만: 음악 앱 연결 켜기 (`public/config.js`)
'지금 재생 중' 자동 표시와 '음악 앱에서 고르기'는 Spotify 연결이 필요해요.
1. https://developer.spotify.com/dashboard → **Create app**
2. **Redirect URIs**에 두 주소를 추가해요.
   - `https://noyounjun-spec.github.io/fandom-log/`
   - `http://127.0.0.1:47816/`
3. **Web API**를 체크하고 저장해요.
4. **Client ID**만 복사해서 `public/config.js`의 `spotifyClientId`에 넣고 GitHub에 올려요. 그러면 웹사이트와 노트북 앱이 자동으로 다시 만들어져요.
   - Client Secret은 넣지 마세요.
5. **User Management**에 쓸 사람의 Spotify 이메일을 추가해요. Spotify 규칙상 승인 전에는 최대 25명까지예요.

멜론·애플뮤직 사용자는 Last.fm 스크로블을 켜고, Last.fm API 키(https://www.last.fm/api/account/create)를 `lastfmApiKey`에 넣으면 돼요.

## 폴더 구조
```
public/            웹사이트 = 앱 화면 전체 (GitHub Pages로 자동 배포)
  app.js           화면 동작 (지금 재생 중, 노래 고르기, 바탕화면 모드, 추천 배경)
  recap.js         바탕화면 그리기 (위젯 화면 · 음악 화면, 휴대폰·패드·노트북)
  local-server.js  기기 안의 저장소 (로그인 없이 각자 기기에 저장)
  config.js        운영자 설정
desktop/main.js    노트북 앱 (Electron) — 화면은 웹사이트에서 불러옴
desktop/preload.js 화면 ↔ 노트북 기능(바탕화면·자동 실행) 연결
server.js          노트북 앱 안의 작은 서버 (바탕화면 변경, 자동 실행)
.github/workflows  올리면 자동으로: 웹사이트 배포(pages.yml), 노트북 앱 만들기(desktop.yml)
```

## 개발자용
```bash
npm start            # 웹 화면만: http://127.0.0.1:3000
npm install          # 노트북 앱 개발 준비
npm run desktop      # 노트북 앱 실행
npm run dist         # 설치 파일 만들기
```
