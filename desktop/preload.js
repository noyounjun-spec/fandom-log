// 노트북 앱 → 화면(웹사이트) 연결 다리: 화면이 바탕화면을 바꾸고 자동 실행을 켤 수 있게 해 줌
// (이 기능은 노트북 앱 안에서 연 덕질로그 화면에만 생겨요)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fandomDesktop', {
  status: () => ipcRenderer.invoke('desk:status'),
  setWallpaper: (bytes) => ipcRenderer.invoke('desk:wallpaper', bytes),
  setAutostart: (enable) => ipcRenderer.invoke('desk:autostart', !!enable),
  hideOverlay: () => ipcRenderer.invoke('desk:overlay-hide'),
  // 이 노트북의 Spotify 앱 (무료 계정도 OK)
  spotifyNow: () => ipcRenderer.invoke('desk:spotify-now'),
  spotifyControl: (action, sec) => ipcRenderer.invoke('desk:spotify-control', action, sec),
  spotifyPlay: (track) => ipcRenderer.invoke('desk:spotify-play', track), // 이 곡을 Spotify 앱에서 전곡으로
  // 내 폴더
  folders: () => ipcRenderer.invoke('desk:folders'),
  openFolder: (p) => ipcRenderer.invoke('desk:open-folder', p),
  pickFolder: () => ipcRenderer.invoke('desk:pick-folder'),
  listDir: (dir) => ipcRenderer.invoke('desk:list-dir', dir),
  fileIcon: (p) => ipcRenderer.invoke('desk:file-icon', p),
  openPath: (p) => ipcRenderer.invoke('desk:open-path', p),
  // 살아있는 바탕화면 (Windows)
  setLiveWallpaper: (on) => ipcRenderer.invoke('desk:live-wallpaper', !!on),
  setHideIcons: (hide) => ipcRenderer.invoke('desk:hide-icons', !!hide),
  liveLog: () => ipcRenderer.invoke('desk:live-log'),
  liveRestart: () => ipcRenderer.invoke('desk:live-restart'),
  // 창끼리 일 넘기기
  sendAction: (target, payload) => ipcRenderer.invoke('desk:send', target, payload),
  onAction: (cb) => ipcRenderer.on('fandom-action', (_e, payload) => cb(payload)),
});
