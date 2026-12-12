const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const UA = navigator.userAgent;
const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /Android/.test(UA);
const STANDALONE = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
try { const c = localStorage.getItem('sp-client'); if (c && window.FANDOM_CONFIG) window.FANDOM_CONFIG.spotifyClientId = c; } catch {}

const KINDS = {
  music: ['음악', '🎵'], photo: ['사진', '📷'], video: ['영상', '🎬'], event: ['공연·행사', '🎤'], goods: ['굿즈·앨범', '🛍️'], memo: ['메모', '📝'],
};

// 모든 데이터는 이 기기 안에서 처리 (local-server.js) — 로그인·서버 없음
async function api(url, opts = {}) {
  const init = { ...opts };
  if (opts.json !== undefined) { init.body = JSON.stringify(opts.json); init.headers = { 'Content-Type': 'application/json' }; init.method ||= 'POST'; }
  delete init.json;
  const r = await LocalServer.handle(new Request(location.origin + url, init));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '오류가 발생했어요');
  return j;
}

// 사진은 올리기 전에 줄여서 기기 저장 공간 아끼기 (긴 변 1600px)
async function shrinkImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: file.lastModified });
  } catch { return file; }
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ───────────── 편집 창 (아래에서 올라옴) ─────────────
let sheetOnClose = null;
function openSheet(title, body, onClose) {
  $('#sheet-title').textContent = title;
  const b = $('#sheet-body');
  b.innerHTML = '';
  typeof body === 'string' ? (b.innerHTML = body) : b.append(body);
  sheetOnClose = onClose;
  $('#sheet').classList.add('open');
}
function closeSheet() { $('#sheet').classList.remove('open'); $('#sheet-done').classList.remove('hidden'); sheetOnClose?.(); sheetOnClose = null; if (typeof desktopChanged === 'function') desktopChanged(); }
$('#sheet-done').onclick = closeSheet;
$('#sheet').onclick = (e) => { if (e.target.id === 'sheet') closeSheet(); };

let me = null, favorites = [];

async function boot() {
  try { await LocalServer.init(); } catch {
    document.body.innerHTML = '<p style="padding:60px 24px;text-align:center;line-height:1.7">이 브라우저에서는 기기 저장 공간을 쓸 수 없어요.<br>개인정보 보호(시크릿) 모드라면 일반 모드로 열어 주세요.</p>';
    return;
  }
  me = await api('/api/me');
  $('#app').classList.remove('hidden');
  await spotifyReturn();
  await loadFavorites();
  route();
  await checkDesktop();
  if (!IS_OVERLAY && !IS_WALLPAPER) {
    maybeDesktopSetup();
    if (DESKTOP?.liveSupported && !DESKTOP.liveWallpaper && localStorage.getItem('desk-setup') && !localStorage.getItem('live-asked')) setTimeout(liveWallSheet, 1200);
  }
  handleShare();
  startNowPolling();
  // 앱을 열 때마다 조용히 새로 들은 노래 가져오기
  const sp = me.integrations.spotify;
  if (sp && Date.now() - new Date(sp.last_synced_at || 0) > 10 * 60e3) {
    api('/api/integrations/spotify/sync', { method: 'POST' }).then((r) => { if (r.added) { toast(`새로 들은 노래 ${r.added}곡을 가져왔어요`); if (view === 'recap' || view === 'live') loadRecap(); } }).catch(() => {});
  }
}

function askNickname() {
  localStorage.setItem('asked-nick', '1');
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<p class="hint" style="margin:0">가입이나 로그인은 없어요. 모든 기록은 <b>이 기기에만</b> 저장돼요.<br>바탕화면에 보일 닉네임을 정해 주세요.</p>
    <input placeholder="닉네임 (예: 유애나)" maxlength="20"><button class="btn">시작하기</button>`;
  $('button', box).onclick = async () => {
    await api('/api/me', { method: 'PUT', json: { display_name: $('input', box).value.trim() } });
    me = await api('/api/me'); closeSheet(); if (view === 'recap' || view === 'live') loadRecap(); maybeDesktopSetup();
  };
  openSheet('덕질로그에 오신 걸 환영해요 💕', box);
}

// ───────────── Spotify 연결 (기기에서 바로 — 비밀키 없는 방식) ─────────────
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function startSpotify() {
  if (!me.available.spotify) return toast('Spotify 연결이 아직 준비되지 않았어요 (config.js 설정 필요)');
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  localStorage.setItem('sp-pkce', JSON.stringify({ verifier, state }));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: window.FANDOM_CONFIG.spotifyClientId, response_type: 'code', redirect_uri: location.origin + location.pathname,
    code_challenge_method: 'S256', code_challenge: challenge, scope: 'user-read-recently-played user-top-read user-read-currently-playing user-read-playback-state user-modify-playback-state streaming user-read-email user-read-private', state,
  });
}
async function spotifyReturn() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', location.pathname + '#recap');
  const saved = JSON.parse(localStorage.getItem('sp-pkce') || '{}');
  localStorage.removeItem('sp-pkce');
  if (q.get('error')) return toast('Spotify 연결을 취소했어요');
  if (q.get('state') !== saved.state) return toast('연결에 실패했어요. 다시 시도해 주세요');
  toast('Spotify에서 노래를 가져오는 중…');
  try {
    const r = await api('/api/integrations/spotify/connect', { json: { code: q.get('code'), verifier: saved.verifier, redirect_uri: location.origin + location.pathname } });
    me = await api('/api/me');
    toast(`Spotify 연결 완료! ${r.added ? `${r.added}곡을 가져왔어요` : '이제 앱을 열 때마다 기록돼요'} 🎉`);
  } catch (e) { toast(e.message); }
}

// ───────────── 화면 전환 ─────────────
let view = 'recap';
function route() {
  const [v, qs] = location.hash.slice(1).split('?');
  go(v || (STANDALONE ? 'live' : 'recap')); // 홈 화면 앱으로 열면 바로 바탕화면 모드
}
function go(v) {
  if (!$(`#view-${v}`)) v = 'recap';
  view = v;
  $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $$('.view').forEach((x) => x.classList.toggle('hidden', x.id !== `view-${v}`));
  history.replaceState(null, '', `#${v}`);
  document.body.classList.toggle('live-mode', v === 'live');
  if (typeof showNowBar === 'function') showNowBar();
  scrollTo(0, 0);
  ({ recap: loadRecap, live: loadRecap, timeline: () => loadTimeline(true), favorites: renderFavorites, settings: renderSettings })[v]?.();
}
$$('#nav button').forEach((b) => b.onclick = () => go(b.dataset.view));

// ═════════════ 연말결산 바탕화면 ═════════════
const IS_IPAD = /iPad/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID_TAB = IS_ANDROID && !/Mobile/.test(UA);
const GROUPS = { phone: ['iphone', 'android'], pad: ['ipad', 'tab'], laptop: ['mac', 'win'] };
let R = null, S = {}, recapYear = new Date().getFullYear(), saveTimer;
let device = /iPhone|iPod/.test(UA) ? 'iphone' : IS_IPAD ? 'ipad' : IS_ANDROID_TAB ? 'tab' : IS_ANDROID ? 'android' : /Windows/.test(UA) ? 'win' : 'mac';
const DETECTED = device; // 지금 쓰는 기기

async function loadRecap() {
  R = await api(`/api/recap?year=${recapYear}`);
  S = R.settings || {};
  S.w ||= {};
  offItems(); // 예전 오프 칸 → 일정 목록
  playlists(); // 예전 플레이리스트 하나 → 재생목록 여러 개
  if (S.device && Recap.DEVICES[S.device]) device = S.device;
  // 처음엔 '자동 추천 배경'으로 시작 (노래 → 앨범 → 최애 → 사진 순서로 이미지가 있는 것 기준)
  if (S.theme === undefined && S.wall === undefined) {
    const src = themeSources()[0];
    S.theme = src ? { src, style: 'soft' } : null;
  }
  $('#recap-title').textContent = `${R.year} 덕질 연말결산`;
  $('#recap-eyebrow').textContent = `MADE BY ${R.nick}`.toUpperCase();
  $('#year-select').innerHTML = R.years.map((y) => `<option ${y === R.year ? 'selected' : ''}>${y}</option>`).join('');
  const noMusic = !R.stats.counts.music && !R.auto.song;
  $('#connect-banner').classList.toggle('hidden', !noMusic || !me.available.spotify || !!me.integrations.spotify);
  redraw();
}
$('#year-select').onchange = (e) => { recapYear = Number(e.target.value); loadRecap(); };

function currentTheme() {
  if (!S.theme) return null;
  const W = Recap.merged(R, S);
  // '올해의 노래' 기준일 때는 지금 재생 중인 곡 커버에 맞춰 배경이 바뀜
  const nowCover = currentNow()?.cover;
  const url = S.theme.src === 'song' && nowCover ? Recap.imgUrl({ cover: nowCover }) : Recap.imgUrl(W[S.theme.src]);
  if (!url) return null;
  if (!themeCache.has(url)) { analyze(url).then(() => redraw()); return null; }
  const a = themeCache.get(url);
  return a ? buildThemes(a)[S.theme.style] : null;
}

function drawRecap() {
  if (!R) return;
  const meta = Recap.DEVICES[device];
  const [w, h] = meta.size;
  const desk = renderScreen(device).el;
  const scaler = $('#scaler');
  scaler.innerHTML = '';
  scaler.style.width = `${w}px`;
  scaler.append(desk);
  const pv = $('#preview');
  pv.className = `preview ${meta.group}`;
  pv.style.maxWidth = meta.group === 'phone' ? '340px' : device === 'ipad' ? '520px' : '';
  const scale = pv.clientWidth / w;
  scaler.style.transform = `scale(${scale})`;
  pv.style.height = `${h * scale}px`;
  updateProgress();
  $$('#group-seg button').forEach((b) => b.classList.toggle('on', b.dataset.g === meta.group));
  $('#device-chips').innerHTML = GROUPS[meta.group].map((d) => `<button data-d="${d}" class="${d === device ? 'on' : ''}">${Recap.DEVICES[d].name}</button>`).join('');
  $$('#device-chips button').forEach((b) => b.onclick = () => setDevice(b.dataset.d));
  $('#live-banner').classList.toggle('hidden', !(DESKTOP?.liveSupported && !DESKTOP.wallpaper));
  renderBackgrounds();
}
addEventListener('resize', () => { if (R) redraw(); });
// 화면 다시 그리기: 짧은 사이에 여러 번 부르면 한 번만 (글자 칠 때·노래 바뀔 때 버벅이지 않게)
// 숨겨진 창은 그리지 않고 있다가 다시 보일 때 한 번에
const WALL_WIN = new URLSearchParams(location.search).has('wallpaper');
let rdQueued = false, rdDirty = false;
function redrawNow() { rdQueued = false; if (view === 'live') drawLive(); else if (view === 'recap') drawRecap(); if (typeof applyHudTheme === 'function') applyHudTheme(); }
function redraw() {
  if (document.visibilityState === 'hidden' && !WALL_WIN) { rdDirty = true; return; }
  if (rdQueued) return;
  rdQueued = true;
  const run = () => { if (rdQueued) redrawNow(); };
  requestAnimationFrame(run);
  setTimeout(run, 80);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rdDirty) { rdDirty = false; redrawNow(); } });
function setDevice(d) { device = d; S.device = d; drawRecap(); saveSettings(); }
$$('#group-seg button').forEach((b) => b.onclick = () => setDevice(GROUPS[b.dataset.g].includes(device) ? device : GROUPS[b.dataset.g][0]));

let pushTimer, bcTimer;
function saveSettings() {
  desktopChanged();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api(`/api/recap/${R.year}`, { method: 'PUT', json: S }).catch((e) => toast(e.message)), 200);
  // 다른 창·탭도 같은 꾸미기로 (한 창에서 뺀 곡이 다른 창 저장 때문에 되살아나지 않게)
  clearTimeout(bcTimer);
  bcTimer = setTimeout(() => pbSend({ t: 'settings', s: JSON.parse(JSON.stringify(S)) }), 80);
  if (toWall()) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => window.fandomDesktop.sendAction(soundTarget(), { fn: 'applySettings', args: [JSON.parse(JSON.stringify(S))] }), 60);
  }
}
// 다른 창(꾸미기 창)에서 바꾼 꾸미기를 바로 그리기
function applySettings(s) { if (!s || !R) return; S = s; S.w ||= {}; R.settings = S; playlists(); redraw(); }

// ───────────── 추천 배경: 고른 노래·사진의 색을 뽑아서 배경 만들기 ─────────────
const themeCache = new Map();
const THEME_SRC = ['song', 'album', 'fav', 'photo', 'goods', 'video', 'off'];
const THEME_STYLE = { soft: '파스텔', deep: '딥 컬러', art: '앨범 아트' };
function themeSources() {
  const W = Recap.merged(R, S);
  return THEME_SRC.filter((id) => Recap.imgUrl(W[id]));
}
async function analyze(url) {
  if (themeCache.has(url)) return themeCache.get(url);
  themeCache.set(url, null); // 실패해도 다시 시도하지 않게
  try {
    const img = new Image();
    if (/^https?:/.test(url)) img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    // 1) 색 뽑기: 48×48로 줄여서 비슷한 색끼리 묶고, 많이 쓰였고 선명한 색을 고름
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const x = c.getContext('2d', { willReadFrequently: true });
    const sw = Math.min(img.naturalWidth, img.naturalHeight);
    x.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sw) / 2, sw, sw, 0, 0, 48, 48);
    const px = x.getImageData(0, 0, 48, 48).data;
    const buckets = new Map();
    let lumSum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const k = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
      const e = buckets.get(k) || [0, 0, 0, 0];
      e[0] += r; e[1] += g; e[2] += b; e[3]++;
      buckets.set(k, e);
    }
    const colors = [...buckets.values()].map(([r, g, b, n]) => {
      const rgb = [r / n, g / n, b / n];
      const [h, s, l] = hsl(rgb);
      return { rgb, h, s, l, score: n * (0.25 + s) * (l > 0.12 && l < 0.92 ? 1 : 0.2) };
    }).sort((a, b) => b.score - a.score);
    // 흰색·회색이 많은 커버라도, 눈에 띄는 색이 조금이라도 있으면 그 색을 기준으로
    const vivid = colors.find((c2) => c2.s > 0.3 && c2.l > 0.18 && c2.l < 0.82);
    const p = vivid && vivid.score > colors[0].score * 0.15 ? vivid : colors[0];
    const s2 = colors.find((c2) => Math.min(Math.abs(c2.h - p.h), 360 - Math.abs(c2.h - p.h)) > 35 && c2.s > 0.15) || { rgb: mix(p.rgb, [255, 255, 255], 0.35) };
    // 2) 흐린 앨범 아트: 작게 줄였다가 키우면 부드럽게 번짐 (저장 이미지에도 그대로 찍힘)
    const tiny = document.createElement('canvas');
    tiny.width = tiny.height = 20;
    tiny.getContext('2d').drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sw) / 2, sw, sw, 0, 0, 20, 20);
    let src = tiny;
    for (const size of [60, 180, 360]) {
      const up = document.createElement('canvas');
      up.width = up.height = size;
      const u = up.getContext('2d');
      u.imageSmoothingQuality = 'high';
      u.drawImage(src, 0, 0, size, size);
      src = up;
    }
    const fin = document.createElement('canvas');
    fin.width = fin.height = 360;
    const fc = fin.getContext('2d');
    fc.drawImage(src, 0, 0);
    if ('filter' in fc) { fc.filter = 'blur(22px) saturate(1.35)'; fc.drawImage(src, -50, -50, 460, 460); } // 지원하는 브라우저는 더 진하게 번지게
    const a = { p: p.rgb, s: s2.rgb, lum: lumSum / (px.length / 4), blur: fin.toDataURL('image/jpeg', 0.85) };
    themeCache.set(url, a);
    return a;
  } catch { return null; }
}
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
const mix = (a, b, k) => a.map((v, i) => Math.round(v * (1 - k) + b[i] * k));
const css = (c, al = 1) => `rgba(${c[0]},${c[1]},${c[2]},${al})`;
const W_ = [255, 255, 255], K_ = [12, 10, 20];
function buildThemes({ p, s, lum, blur }) {
  return {
    soft: {
      wall: `radial-gradient(circle at 18% 15%, ${css(mix(p, W_, 0.9))} 0%, ${css(mix(p, W_, 0.9), 0)} 45%), radial-gradient(circle at 82% 88%, ${css(mix(s, W_, 0.25))} 0%, ${css(mix(s, W_, 0.25), 0)} 55%), linear-gradient(155deg, ${css(mix(p, W_, 0.75))} 0%, ${css(mix(p, W_, 0.45))} 100%)`,
      pen: css(mix(p, W_, 0.45)), dark: false,
    },
    deep: {
      wall: `radial-gradient(circle at 18% 12%, ${css(mix(p, K_, 0.25))} 0%, ${css(mix(p, K_, 0.25), 0)} 50%), radial-gradient(circle at 85% 92%, ${css(mix(s, K_, 0.4))} 0%, ${css(mix(s, K_, 0.4), 0)} 55%), linear-gradient(155deg, ${css(mix(p, K_, 0.6))} 0%, ${css(mix(p, K_, 0.85))} 100%)`,
      pen: css(mix(p, K_, 0.15)), dark: true,
    },
    art: {
      wall: `linear-gradient(180deg, rgba(255,255,255,${lum > 0.5 ? 0.25 : 0.06}) 0%, rgba(0,0,0,${lum > 0.5 ? 0 : 0.15}) 100%), url("${blur}") center / cover no-repeat`,
      pen: css(lum > 0.5 ? mix(p, W_, 0.35) : p), dark: lum <= 0.5,
    },
  };
}

function renderBackgrounds() {
  const srcs = themeSources();
  $('#theme-src').innerHTML = srcs.length
    ? srcs.map((id) => `<button data-src="${id}" class="${S.theme?.src === id ? 'on' : ''}">${esc(Recap.LABEL[id])}</button>`).join('')
    : '<p class="hint" style="margin:0">위젯에 노래나 사진이 들어가면 그 색에 맞춰 배경을 추천해 드려요</p>';
  $$('#theme-src button').forEach((b) => b.onclick = () => { S.theme = { src: b.dataset.src, style: S.theme?.style || 'soft' }; redraw(); saveSettings(); });
  const src = S.theme?.src || srcs[0];
  const url = src && Recap.imgUrl(Recap.merged(R, S)[src]);
  const a = url && themeCache.get(url);
  if (url && !themeCache.has(url)) analyze(url).then(renderBackgrounds);
  $('#reco').innerHTML = a ? Object.entries(buildThemes(a)).map(([k, t]) => `
    <button data-style="${k}" class="${S.theme?.src === src && S.theme?.style === k ? 'on' : ''}"><span style="background:${t.wall.replace(/"/g, "'")}"></span>${THEME_STYLE[k]}</button>`).join('') : '';
  $$('#reco button').forEach((b) => b.onclick = () => { S.theme = { src, style: b.dataset.style }; delete S.wall; redraw(); saveSettings(); });
  $('#swatches').innerHTML = Recap.WALLS.map((w, i) => `<button style="background:${w[0]}" class="${!S.theme && (S.wall ?? 0) === i ? 'on' : ''}" data-i="${i}" aria-label="배경 ${i + 1}"></button>`).join('');
  $$('#swatches button').forEach((b) => b.onclick = () => { S.theme = null; S.wall = Number(b.dataset.i); redraw(); saveSettings(); });
}

// ───────────── 음악 재생 (30초 미리듣기) ─────────────
const P = { audio: new Audio(), list: [], i: -1, playing: false, now: null, from: null };
P.audio.preload = 'none';
function songList() {
  const W = Recap.merged(R, S);
  const list = (R.playlist || []).map((t) => ({ ...t }));
  const k = list.findIndex((t) => t.title === W.song.title);
  if (k > 0) list.unshift(...list.splice(k, 1));
  else if (k < 0 && W.song.title) list.unshift({ title: W.song.title, artist: W.song.sub, cover: W.song.cover, preview: W.song.preview });
  return list;
}
function albumList() {
  const W = Recap.merged(R, S);
  const cover = Recap.imgUrl(W.album);
  return (W.album.tracks || []).map((t) => ({ ...t, artist: t.artist || W.album.sub, cover }));
}
async function playAt(list, i, from, opt = {}) {
  const tgt = soundTarget();
  if (tgt) return void window.fandomDesktop.sendAction(tgt, { fn: 'playAt', args: [JSON.parse(JSON.stringify(list)), i, from, opt] });
  if (!list.length) return toast('재생할 노래가 없어요. 음악 앱을 연결해 보세요');
  const eng = opt.engine || playEngine();
  const myTurn = ++playTurn; // 빨리 여러 번 누르면 마지막 것만
  if (YTP.track && eng !== 'youtube') ytStop();
  pbClaim();
  if (eng !== 'spotify') pauseOtherApp();
  // 전곡 재생: Spotify 앱(노트북) 또는 YouTube
  if (eng !== 'preview') {
    const t = list[i];
    P.audio.pause();
    Object.assign(P, { list, i, from, now: null, playing: false, ext: t, engine: eng });
    if (eng === 'spotify') spWatch = { title: t.title, at: Date.now(), seen: false, adv: '' }; // 앞 곡이 아직 나오는 동안 헷갈리지 않게
    showNowBar(); redraw();
    const ok = eng === 'spotify' ? await playOnSpotify(t) : await playOnYouTube(t);
    if (myTurn !== playTurn) return;
    if (ok) { redraw(); pbState(); desktopChanged(); return; }
    P.ext = null; // 이 곡은 미리듣기로
  }
  P.engine = 'preview'; P.ext = null;
  if (!opt.engine && eng === 'preview') setTimeout(() => askYoutubeKey(), 1200); // 바탕화면 창이면 꾸미기 창에서 물어봐요
  for (let tries = 0; tries < list.length; tries++, i = (i + 1) % list.length) {
    const t = list[i];
    if (!t.preview) {
      const m = await api(`/api/music/lookup?${new URLSearchParams({ title: t.title, artist: t.artist || '' })}`).catch(() => ({}));
      t.preview = m.preview; t.cover ||= m.cover; t.link ||= m.url;
    }
    if (!t.preview) { if (list.length === 1) toast('이 곡은 미리듣기를 찾지 못했어요'); continue; }
    Object.assign(P, { list, i, from, now: t });
    P.audio.src = t.preview;
    try { await P.audio.play(); logPlay(t); } catch { toast('재생하려면 ▶ 버튼을 한 번 더 눌러 주세요'); }
    setMediaSession(t);
    desktopChanged();
    redraw(); showNowBar();
    return;
  }
  toast('미리듣기를 찾지 못했어요');
}
function toggle() {
  if (!P.now) return P.ext ? handleAct('toggle') : playChosen();
  P.audio.paused ? P.audio.play() : P.audio.pause();
}
// 다음·이전 곡: 한 곡만 틀던 중이면 '많이 들은 순' 목록에서 이어서
function topList() { return (R.playlist || []).filter((x) => x.n).map((t) => ({ title: t.title, artist: t.artist, cover: t.cover, preview: t.preview, link: t.link })); }
function step(d) {
  if (d > 0 && playUpNext()) return;
  if (!ctxOn()) return playChosen();
  if (P.from === 'ai') {
    const j = P.i + d;
    if (j < 0) { if (P.now) P.audio.currentTime = 0; else seekBy(-600); return; }
    if (j >= P.list.length) { fillRadio(P.now || P.ext).then(() => (P.i + 1 < P.list.length ? playAt(P.list, P.i + 1, 'ai') : toast('다음 곡을 찾지 못했어요'))); return; }
    if (P.list.length - j <= 3) fillRadio(P.list[j]);
    return playAt(P.list, j, 'ai');
  }
  if (P.list.length > 1) return playAt(P.list, (P.i + d + P.list.length) % P.list.length, P.from);
  let list = topList();
  if (list.length < 2) list = songList();
  if (list.length < 2) return toast('다음 곡이 없어요. 노래를 더 담아 보세요');
  const k = list.findIndex((t) => t.title === P.now.title);
  return playAt(list, k < 0 ? 0 : (k + d + list.length) % list.length, 'top');
}
function stopMusic() { P.audio.pause(); P.audio.removeAttribute('src'); Object.assign(P, { now: null, playing: false, ext: null }); if (YTP.track) ytStop(); redraw(); showNowBar(); desktopChanged(); }
P.audio.onplay = P.audio.onpause = () => { P.playing = !P.audio.paused; redraw(); showNowBar(); pbState(); };
P.audio.onended = () => advance();
// 한 곡이 끝났을 때 다음으로: 대기열 → 재생목록 → 지금 목록
function advance() {
  if (playUpNext()) return;
  if (queueIndexNow() >= 0 || (P.from === 'queue' && Q.on)) return queueStep(1);
  if (ctxOn()) return step(1);
  if (YTP.track) startRadioAfter(YTP.track);
}
P.audio.ontimeupdate = updateProgress;
function updateProgress() {
  const n = typeof currentNow === 'function' && R ? currentNow() : null;
  if (n?.duration) {
    const fmt = (ms) => { const x = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
    $$('[data-np-bar]').forEach((i) => (i.style.width = `${Math.min(100, (n.progress / n.duration) * 100)}%`));
    $$('[data-np-el]').forEach((e) => (e.textContent = fmt(n.progress)));
    $$('[data-np-rem]').forEach((e) => (e.textContent = `-${fmt(n.duration - n.progress)}`));
    $$('[data-np-total]').forEach((e) => (e.textContent = fmt(n.duration)));
  }
  if (!P.now) return;
  const pct = P.audio.duration ? (P.audio.currentTime / P.audio.duration) * 100 : 0;
  $$('#scaler .prog i, #np-bar .np-prog i').forEach((i) => (i.style.width = `${pct}%`));
}
function setMediaSession(t) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || '', album: '덕질로그', artwork: t.cover ? [{ src: Recap.imgUrl({ cover: t.cover }), sizes: '600x600' }] : [] });
  navigator.mediaSession.setActionHandler('play', () => P.audio.play());
  navigator.mediaSession.setActionHandler('pause', () => P.audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
}
// 화면 아래 '지금 재생 중' 막대 — 다른 탭에서도 계속 들을 수 있음
const NP_ICO = {
  play: '<svg viewBox="0 0 16 16"><path d="M4.5 2.4v11.2a.6.6 0 0 0 .9.52l9.7-5.6a.6.6 0 0 0 0-1.04L5.4 1.88a.6.6 0 0 0-.9.52z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 16 16"><rect x="3.5" y="2" width="3" height="12" rx=".7" fill="currentColor"/><rect x="9.5" y="2" width="3" height="12" rx=".7" fill="currentColor"/></svg>',
  prev: '<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="1.8" height="11" rx=".6" fill="currentColor"/><path d="M13.5 3.1v9.8a.6.6 0 0 1-.92.5L5.4 8.5a.6.6 0 0 1 0-1l7.18-4.9a.6.6 0 0 1 .92.5z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 16 16"><rect x="11.7" y="2.5" width="1.8" height="11" rx=".6" fill="currentColor"/><path d="M2.5 3.1v9.8a.6.6 0 0 0 .92.5l7.18-4.9a.6.6 0 0 0 0-1L3.42 2.6a.6.6 0 0 0-.92.5z" fill="currentColor"/></svg>',
  x: '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
};
function showNowBar() {
  const bar = $('#np-bar');
  bar.classList.toggle('hidden', !P.now || view === 'live');
  document.body.classList.toggle('has-np', !!P.now);
  if (!P.now) return;
  const t = P.now;
  const cover = t.cover ? Recap.imgUrl({ cover: t.cover }) : '';
  bar.innerHTML = `<div class="np-cover" style="${cover ? `background-image:url('${esc(cover)}')` : ''}"></div>
    <div class="np-body"><b>${esc(t.title)}</b><span>${esc(t.artist || '')}</span><div class="np-prog"><i></i></div></div>
    <button data-np="prev" aria-label="이전 곡">${NP_ICO.prev}</button><button data-np="toggle" class="np-tg" aria-label="재생/일시정지">${P.playing ? NP_ICO.pause : NP_ICO.play}</button><button data-np="next" aria-label="다음 곡">${NP_ICO.next}</button>
    <button data-np="full" class="np-full" title="음악 앱에서 전체 곡 듣기">전체 곡</button><button data-np="stop" aria-label="닫기">${NP_ICO.x}</button>`;
  updateProgress();
}
$('#np-bar').onclick = (e) => {
  const a = e.target.closest('[data-np]')?.dataset.np;
  if (a === 'toggle') toggle();
  if (a === 'prev') step(-1);
  if (a === 'next') step(1);
  if (a === 'stop') stopMusic();
  if (a === 'full') openFullListen(P.now);
};
function openFullListen(t) {
  const q = encodeURIComponent(`${t.title} ${t.artist || ''}`.trim());
  openSheet('전체 곡 듣기', `<p class="hint" style="margin:0">미리듣기는 30초예요. 전체 곡은 쓰는 음악 앱에서 들을 수 있어요.</p>
    <div class="listen">
      <a class="btn spotify" href="https://open.spotify.com/search/${q}" target="_blank" rel="noopener">Spotify에서 듣기</a>
      <a class="btn" style="background:#fa2d48;color:#fff" href="${esc(t.link || `https://music.apple.com/kr/search?term=${q}`)}" target="_blank" rel="noopener">Apple Music에서 듣기</a>
      <a class="btn" style="background:#ff0033;color:#fff" href="https://music.youtube.com/search?q=${q}" target="_blank" rel="noopener">YouTube Music에서 듣기</a>
      <a class="btn" style="background:#00cd3c;color:#fff" href="https://www.melon.com/search/total/index.htm?q=${q}" target="_blank" rel="noopener">멜론에서 듣기</a>
    </div>`);
}

// 위젯 누르면: 재생 버튼이면 음악, 아니면 편집
// 고른 '올해의 노래' 듣기 (유튜브 링크면 전곡, 아니면 미리듣기). 이미 나오는 중이면 멈춤/재생
function playChosen() {
  const W = Recap.merged(R, S);
  if (YTP.track && YTP.track.title === W.song.title) return ytToggle();
  if (P.now && P.now.title === W.song.title) return toggle();
  if (!W.song.title) return startRadio(null); // 고른 곡이 없으면 AI 추천
  if (W.song.youtube) return ytPlay({ title: W.song.title, artist: W.song.sub, cover: W.song.cover, youtube: W.song.youtube, link: W.song.link });
  return startRadio({ title: W.song.title, artist: W.song.sub, cover: W.song.cover, preview: W.song.preview });
}
// 바탕화면 위젯 버튼 (재생·플레이리스트·폴더 등)
const PLAY_ACTS = ['pl-play', 'toggle', 'prev', 'next', 'song', 'album', 'shuffle', 'track', 'add-now', 'seek-back', 'seek-fwd', 'top-play', 'q-del', 'q-play', 'pl-del'];
// 재생목록 고르기·만들기는 글자를 쳐야 해서 (살아있는 바탕화면이면) 꾸미기 창에서
const DESKTOP_SOURCES = ['spotify-app', 'browser', 'melon', 'app'];
// 지금 나오는 곡을 sec초 이동 (유튜브·미리듣기·다른 앱 모두)
async function seekBy(sec) {
  if (!P.now && !YTP.track && EXT?.source === 'spotify' && spotifyLinked()) {
    const cur = currentNow()?.progress || 0;
    EXT.progress = Math.max(0, cur + sec * 1000); EXT.at = Date.now(); updateProgress();
    return api('/api/now/control', { method: 'POST', json: { action: 'seek', sec, progress: cur } }).then(() => setTimeout(pollNow, 500)).catch((e) => toast(e.message));
  }
  if (YTP.track && YTP.player?.getCurrentTime) {
    YTP.player.seekTo(Math.max(0, YTP.player.getCurrentTime() + sec), true);
    return updateProgress();
  }
  if (P.now) {
    P.audio.currentTime = Math.max(0, Math.min((P.audio.duration || 30) - 0.5, P.audio.currentTime + sec));
    return updateProgress();
  }
  if (EXT && DESKTOP_SOURCES.includes(EXT.source) && window.fandomDesktop?.spotifyControl) {
    // 화면은 바로 움직이고, 실제 앱에도 요청
    if (EXT.progress != null) { EXT.progress = Math.max(0, (currentNow()?.progress || 0) + sec * 1000); EXT.at = Date.now(); updateProgress(); }
    const r = await window.fandomDesktop.spotifyControl('seek', sec);
    if (r && r.ok === false) toast(r.error || '이 앱은 10초 이동을 지원하지 않아요');
    setTimeout(pollNow, 300);
    return;
  }
  if (EXT) return toast('이 곡은 여기서 이동할 수 없어요 (노트북 앱에서 Spotify를 켜 주세요)');
  toast('지금 나오는 노래가 없어요');
}
function handleAct(a, i) {
  // 살아있는 바탕화면이 켜져 있으면, 꾸미기 창에서 누른 재생은 바탕화면에서 틀기
  // 많이 들은 순: 순서(번호)가 아니라 곡 자체를 넘겨서 창마다 목록이 조금 달라도 같은 곡이 나오게
  if (a === 'top-play') {
    const t = (R.playlist || []).filter((x) => x.n)[Number(i)];
    if (!t) return;
    const tr = { title: t.title, artist: t.artist, cover: t.cover, preview: t.preview, link: t.link, youtube: t.youtube || null };
    if (toWall()) return void window.fandomDesktop.sendAction(soundTarget(), { fn: 'playTopTrack', args: [tr] });
    return playTopTrack(tr);
  }
  if (toWall() && PLAY_ACTS.includes(a) && a !== 'add-now') {
    window.fandomDesktop.sendAction(soundTarget(), { fn: 'handleAct', args: [a, i] });
    return;
  }
  // 다른 창·탭에서 나오는 곡 → 그 창에게 조작 부탁
  if (!localNow() && remoteNow() && ['toggle', 'prev', 'next', 'seek-back', 'seek-fwd', 'q-del', 'q-play', 'pl-del'].includes(a)) return pbSend({ t: 'ctl', a, i });
  if (a === 'q-del') return queueRemove(i);
  if (a === 'q-play') return queuePlay(i);
  if (a === 'next' && UPNEXT.length) return playUpNext();
  if (a === 'tab-top' || a === 'tab-pl' || a === 'tab-q') { S.musicTab = { 'tab-pl': 'pl', 'tab-q': 'q' }[a] || 'top'; saveSettings(); return redraw(); }

  if (a === 'fav-member') return openFavMember(Number(i));
  if (a === 'fav-add') { favMembers().push({ name: '' }); saveSettings(); redraw(); return openFavCircles(); }
  if (a === 'fav-edit') return openFavCircles();
  if (a === 'pf-days') return editWidget('profile');
  if (a === 'label') return editLabel(i);
  if (a === 'off-add') return openOffAdd();
  if (a === 'fd-open') return openDeskItem(Number(i));
  if (a === 'fd-all') return openHud(':desktop');
  if (a === 'pl-play') { pauseOtherApp(); const [pid, k] = plRef(i); return playQueueAt(k, pid); }
  if (a === 'pl-add') return openSongChooser('', { mode: 'add', pid: i || activePl().id });
  if (a === 'pl-edit') return editPlaylist(i || activePl().id);
  if (a === 'pl-lists') return openPlaylists();
  if (a === 'pl-del') {
    const [pid, k] = plRef(i), p = plById(pid), t = p?.tracks[k];
    if (!t) return;
    p.tracks.splice(k, 1);
    if (Q.on && Q.pid === pid && k < Q.i) Q.i--;
    saveSettings(); redraw(); pbState(true);
    return toast(`'${p.name}'에서 뺐어요`);
  }
  if (a === 'add-now') return openSongChooser('', { mode: 'add' });
  if (a === 'folder') return openFolderAt(Number(i));
  if (a === 'folder-add') return addFolder();
  if ((a === 'prev' || a === 'next') && queueIndexNow() >= 0) return queueStep(a === 'next' ? 1 : -1);
  // 10초 뒤로 / 앞으로
  if (a === 'seek-back' || a === 'seek-fwd') return seekBy(a === 'seek-fwd' ? 10 : -10);
  if ((a === 'prev' || a === 'next') && P.ext) return step(a === 'next' ? 1 : -1); // 전곡 재생 중: 덕질로그 목록대로
  // 다른 앱(Spotify·브라우저의 유튜브·멜론 등)에서 나오는 곡: 노트북 앱이면 바탕화면에서 바로 조작 (프리미엄 필요 없음)
  if (EXT && !P.now && !YTP.track && ['toggle', 'prev', 'next'].includes(a)) {
    if (DESKTOP_SOURCES.includes(EXT.source)) {
      if (a === 'toggle') { EXT.playing = !EXT.playing; redraw(); } // 누르자마자 모양 바꾸기
      window.fandomDesktop.spotifyControl(a).then((r) => { if (r && r.ok === false) toast(r.error || '조작하지 못했어요'); setTimeout(pollNow, 300); setTimeout(pollNow, 1200); });
      return;
    }
    if (EXT.source === 'lastfm') return toast(window.fandomDesktop ? 'Spotify 앱을 켜 두면 여기서 바로 조작할 수 있어요' : '바탕화면에서 Spotify를 조작하려면 노트북 앱을 써 주세요');
  }
  if (YTP.track && ['toggle', 'prev', 'next'].includes(a)) {
    if (a === 'toggle') ytToggle(); else if (a === 'prev') YTP.player?.seekTo(0, true); else toast('다음 곡은 유튜브 창에서 골라 주세요');
    return;
  }
  if (!P.now && EXT && ['toggle', 'prev', 'next'].includes(a)) {
    api('/api/now/control', { json: { action: a, playing: EXT.playing } }).then(() => setTimeout(pollNow, 700)).catch((err) => toast(err.message));
    return;
  }
  if (a === 'pick') return openSongChooser();
  if (a === 'song' || (a === 'toggle' && !P.now && !YTP.track && !EXT)) return playChosen();
  if (a === 'toggle') toggle();
  if (a === 'prev') step(-1);
  if (a === 'next') step(1);
  if (a === 'album') {
    if (P.from === 'album' && P.now) return toggle();
    if (albumList().length) return playAt(albumList(), 0, 'album');
    // 앨범 기록이 없으면 '올해의 노래', 그것도 없으면 고르기 창
    return playChosen();
  }
  if (a === 'shuffle') { const l = albumList().sort(() => Math.random() - 0.5); playAt(l, 0, 'album'); }
  if (a === 'track') playAt(albumList(), Number(i), 'album');
}
function onDeskClick(e) {
  const act = e.target.closest('[data-act]');
  if (act) {
    e.stopPropagation();
    return handleAct(act.dataset.act, act.dataset.i);
  }
  const w = e.target.closest('[data-w]');
  if (!w) return;
  if (w.dataset.w === 'album') return; // 음악 위젯은 ＋(커버)·＋ 담기·고르기 버튼으로만 고르기 화면
  if (w.dataset.w === 'song') return openSongChooser();
  if (w.dataset.w === 'folders') return editFolders();
  if (w.dataset.w === 'video' && Recap.merged(R, S).video.youtube) return openFancam();
  if (w.dataset.w === 'off') return openSchedule();
  if (view === 'live' && w.dataset.w === 'rank') return openSongPicker();
  editWidget(w.dataset.w);
}
$('#scaler').onclick = onDeskClick;
$('#live-stage').onclick = onDeskClick;

const UPLOAD_KIND = { off: 'event', goods: 'goods', video: 'video' };
// ───────────── 사진 보일 부분 조정 (위젯 칸 비율에 맞춰 자르기) ─────────────
// 위젯과 똑같은 비율의 틀 안에서 사진을 끌어서 옮기고, 확대해서 보이고 싶은 부분만 고르기.
// 고른 부분은 따로 잘라 저장해서 바탕화면·저장 이미지·노트북 바탕화면 어디서나 똑같이 보여요.
const CROPPABLE = ['fav', 'photo', 'goods', 'video', 'off'];
function widgetRatio(id) {
  const root = view === 'live' ? $('#live-stage') : $('#scaler');
  const el = root?.querySelector(`[data-w=${id}]`);
  const box = el?.querySelector('.off-photo') || el;
  return box && box.offsetWidth && box.offsetHeight ? box.offsetWidth / box.offsetHeight : 1;
}
// opts: { src, ratio, state, round, title, outMax, onSave(crop, state) } — 최애 동그라미처럼 위젯이 아닌 곳에도
async function openCropper(id, opts = {}) {
  const o = opts.onSave ? { cropState: opts.state } : (S.w[id] ||= {});
  const W = Recap.merged(R, S)[id] || {};
  const src = opts.src || Recap.imgUrl({ ...W, crop: null });
  if (!src) return toast('먼저 사진을 넣어 주세요');
  const ratio = opts.ratio || widgetRatio(id);
  const img = new Image();
  if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
  img.src = src;
  try { await img.decode(); } catch { return toast('사진을 불러오지 못했어요'); }
  const iw = img.naturalWidth, ih = img.naturalHeight;

  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<p class="hint" style="margin:0">사진을 <b>끌어서</b> 옮기고, 아래 막대(또는 휠·두 손가락)로 <b>확대</b>해서 보이고 싶은 부분을 맞춰 주세요.</p>
    <div class="crop-frame ${opts.round ? 'round' : ''}" style="aspect-ratio:${ratio};width:min(100%, ${Math.round(56 * ratio)}vh)"><img alt="" draggable="false"><div class="crop-grid"></div></div>
    <label class="field"><span>확대</span><input type="range" min="1" max="4" step="0.01" value="1" data-zoom></label>
    <div class="actions" style="margin:0"><button class="btn" data-save>이렇게 보이기</button><button class="btn ghost" data-reset>원래대로 (가운데 맞춤)</button></div>`;
  const frame = $('.crop-frame', box), pic = $('img', frame), zoomIn = $('[data-zoom]', box);
  pic.src = src;
  let z = 1, ox = 0, oy = 0, W0 = 0, H0 = 0;
  const base = () => Math.max(W0 / iw, H0 / ih); // 틀을 꽉 채우는 배율
  const clamp = () => {
    const sc = base() * z, dw = iw * sc, dh = ih * sc;
    ox = Math.min(0, Math.max(W0 - dw, ox));
    oy = Math.min(0, Math.max(H0 - dh, oy));
  };
  const paint = () => {
    const sc = base() * z;
    clamp();
    pic.style.width = `${iw * sc}px`; pic.style.height = `${ih * sc}px`;
    pic.style.transform = `translate(${ox}px, ${oy}px)`;
  };
  // 틀 크기가 정해진 뒤 시작 위치 (예전에 조정한 게 있으면 그대로)
  const start = () => {
    W0 = frame.clientWidth; H0 = frame.clientHeight;
    const st = o.cropState;
    if (st) {
      z = st.z || 1; zoomIn.value = z;
      const sc = base() * z;
      ox = -st.fx * iw * sc; oy = -st.fy * ih * sc;
    } else {
      const sc = base();
      ox = (W0 - iw * sc) / 2; oy = (H0 - ih * sc) / 2;
    }
    paint();
  };
  // 확대할 때는 틀 가운데를 기준으로
  const zoomTo = (nz) => {
    nz = Math.min(4, Math.max(1, nz));
    const before = base() * z, after = base() * nz;
    const cx = W0 / 2, cy = H0 / 2;
    ox = cx - ((cx - ox) / before) * after;
    oy = cy - ((cy - oy) / before) * after;
    z = nz; zoomIn.value = z; paint();
  };
  zoomIn.oninput = () => zoomTo(Number(zoomIn.value));
  frame.addEventListener('wheel', (e) => { e.preventDefault(); zoomTo(z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
  // 끌기 (마우스·터치), 두 손가락 확대
  const pts = new Map();
  let last = null, pinch = null;
  frame.onpointerdown = (e) => { frame.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = [e.clientX, e.clientY]; };
  frame.onpointermove = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomTo(z * (d / pinch));
      pinch = d;
      return;
    }
    ox += e.clientX - last[0]; oy += e.clientY - last[1];
    last = [e.clientX, e.clientY];
    paint();
  };
  frame.onpointerup = frame.onpointercancel = (e) => { pts.delete(e.pointerId); pinch = null; last = pts.size ? [...pts.values()][0] : null; };

  $('[data-reset]', box).onclick = () => { if (!opts.onSave) { delete o.crop; delete o.cropState; } z = 1; zoomIn.value = 1; const sc = base(); ox = (W0 - iw * sc) / 2; oy = (H0 - ih * sc) / 2; paint(); redraw(); saveSettings(); toast('가운데 맞춤으로 돌렸어요'); };
  $('[data-save]', box).onclick = () => {
    const sc = base() * z;
    const sx = -ox / sc, sy = -oy / sc, sw = W0 / sc, sh = H0 / sc;
    const outW = Math.round(Math.min(opts.outMax || 1200, Math.max(opts.outMax ? Math.min(400, opts.outMax) : 400, sw))), outH = Math.round(outW / ratio);
    const c = document.createElement('canvas');
    c.width = outW; c.height = outH;
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    let crop;
    try { crop = c.toDataURL('image/jpeg', 0.88); } catch { return toast('이 사진은 자를 수 없어요 (다른 사이트 사진)'); }
    const state = { fx: sx / iw, fy: sy / ih, z };
    if (opts.onSave) { closeSheet(); return opts.onSave(crop, state); }
    o.crop = crop;
    o.cropState = state;
    saveSettings(); redraw(); closeSheet();
    toast('보일 부분을 맞췄어요 ✂️');
  };
  openSheet(opts.title || '✂️ 보일 부분 조정', box);
  requestAnimationFrame(() => requestAnimationFrame(start));
}

// ───────────── 위젯 이름(올해의 사진·올해의 직캠 …) 바꾸기 ─────────────
function editLabel(id) {
  const o = (S.w[id] ||= {});
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<label class="field"><span>위젯 이름</span><input maxlength="16" value="${esc(o.label || '')}" placeholder="${esc(Recap.LABEL[id] || '')}"></label>
    <div class="btn-row"><button class="btn" data-ok>저장</button><button class="btn ghost" data-reset>원래 이름으로</button></div>`;
  const inp = $('input', box);
  const save = () => { const v = inp.value.trim(); if (v) o.label = v; else delete o.label; saveSettings(); redraw(); closeSheet(); };
  inp.oninput = () => { o.label = inp.value.trim() || undefined; redraw(); };
  inp.onkeydown = (e) => { if (e.key === 'Enter') save(); };
  $('[data-ok]', box).onclick = save;
  $('[data-reset]', box).onclick = () => { delete o.label; saveSettings(); redraw(); closeSheet(); };
  openSheet('✏️ 위젯 이름 바꾸기', box);
  setTimeout(() => { inp.focus(); inp.select(); }, 60);
}

// ───────────── 일정 · To do list (올해의 오프 자리) ─────────────
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function offItems() {
  const o = (S.w.off ||= {});
  if (!o.items) { // 예전 한 칸짜리 일정은 목록으로 옮기기
    o.items = [];
    if (o.title || o.date) o.items.push({ id: Date.now(), date: (o.date || '').slice(0, 10), title: o.title || '', sub: o.sub || '', done: false });
    delete o.title; delete o.date; delete o.sub; delete o.photo; delete o.crop; delete o.cropState;
  }
  return o.items;
}
function openOffAdd(editId) {
  const items = offItems();
  const it = items.find((x) => x.id === editId);
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<label class="field"><span>날짜</span><input type="date" data-k="date" value="${esc(it?.date || todayStr())}"></label>
    <label class="field"><span>To do list</span><input data-k="title" maxlength="40" placeholder="예) 팬미팅 티켓팅, 콘서트 가기" value="${esc(it?.title || '')}"></label>
    <label class="field"><span>한줄 코멘트</span><input data-k="sub" maxlength="60" placeholder="예) 저녁 8시 · 멜론티켓" value="${esc(it?.sub || '')}"></label>
    <button class="btn" data-ok>${it ? '저장' : '＋ 일정 추가'}</button>
    ${it ? '<button class="btn ghost" data-del>이 일정 지우기</button>' : ''}
    <button class="btn ghost" data-list>📋 지금까지의 일정 보기</button>`;
  const val = (k) => $(`[data-k=${k}]`, box).value.trim();
  $('[data-ok]', box).onclick = () => {
    if (!val('title') && !val('date')) return toast('할 일이나 날짜를 적어 주세요');
    const x = { id: it?.id || Date.now(), date: val('date'), title: val('title'), sub: val('sub'), done: it?.done || false };
    if (it) Object.assign(it, x); else items.push(x);
    saveSettings(); redraw();
    toast(it ? '일정을 고쳤어요' : `📅 '${x.title || x.date}' 일정을 추가했어요`);
    openSchedule();
  };
  $('[data-k=title]', box).onkeydown = (e) => { if (e.key === 'Enter') $('[data-ok]', box).click(); };
  if (it) $('[data-del]', box).onclick = () => { items.splice(items.indexOf(it), 1); saveSettings(); redraw(); openSchedule(); };
  $('[data-list]', box).onclick = () => openSchedule();
  openSheet(it ? '✏️ 일정 고치기' : '📅 일정 추가', box);
  setTimeout(() => $('[data-k=title]', box).focus(), 60);
}
function openSchedule() {
  const items = offItems();
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  const draw = () => {
    const t = todayStr();
    const sorted = items.slice().sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    const up = sorted.filter((x) => !x.done && (!x.date || x.date >= t));
    const past = sorted.filter((x) => x.done || (x.date && x.date < t)).reverse();
    const fmt = (x) => { if (!x.date) return '날짜 없음'; const d = new Date(`${x.date}T00:00:00`); return `${d.getMonth() + 1}/${d.getDate()} (${'일월화수목금토'[d.getDay()]})`; };
    const dday = (x) => { if (!x.date) return ''; const n = Math.round((new Date(`${x.date}T00:00:00`) - new Date(`${t}T00:00:00`)) / 864e5); return n === 0 ? 'D-DAY' : n > 0 ? `D-${n}` : ''; };
    const row = (x) => `<li class="${x.done ? 'done' : ''}"><button type="button" class="td-chk" data-chk="${x.id}" aria-label="완료">${x.done ? '✓' : ''}</button>
      <div class="td-main" data-edit="${x.id}"><b>${esc(x.title || '(할 일)')}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</div>
      <span class="td-date">${fmt(x)}${dday(x) ? `<em>${dday(x)}</em>` : ''}</span></li>`;
    box.innerHTML = `<button class="btn" data-add>＋ 일정 추가</button>
      <div class="td-h">다가오는 일정 ${up.length}</div><ul class="td-list">${up.map(row).join('') || '<li class="td-empty">다가오는 일정이 없어요</li>'}</ul>
      <div class="td-h">지금까지 한 일 · 지난 일정 ${past.length}</div><ul class="td-list">${past.map(row).join('') || '<li class="td-empty">아직 기록이 없어요</li>'}</ul>`;
    $('[data-add]', box).onclick = () => openOffAdd();
    $$('[data-chk]', box).forEach((b) => b.onclick = () => { const x = items.find((y) => y.id === Number(b.dataset.chk)); x.done = !x.done; saveSettings(); redraw(); draw(); });
    $$('[data-edit]', box).forEach((b) => b.onclick = () => openOffAdd(Number(b.dataset.edit)));
  };
  draw();
  openSheet(`📋 ${S.w.off?.label || Recap.LABEL.off} · 일정`, box);
}

// ───────────── 최애 동그라미: 사진 + 아티스트 이름, ＋로 늘리기 ─────────────
const favMembers = () => ((S.w.fav ||= {}).members ||= []);
function openFavCircles() {
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  const draw = () => {
    const ms = favMembers();
    box.innerHTML = `<div class="seg-tabs"><button type="button" data-pf>👤 프로필</button><button type="button" class="on">💕 최애</button></div>
      <p class="hint" style="margin:0">＋를 누르면 동그라미가 생겨요. 동그라미를 눌러 <b>최애 사진</b>을 넣고, 아래에 <b>아티스트 이름</b>을 적어 주세요. ＋로 더 늘릴 수 있어요.</p>
      <div class="fv-edit">${ms.map((m, i) => `<div class="fv-e">
          <button type="button" class="fv-c big" data-photo="${i}" aria-label="사진 넣기">${m.photo ? `<i style="background-image:url('${esc(m.photo)}')"></i>` : '<span>＋<small>사진</small></span>'}</button>
          <input data-name="${i}" value="${esc(m.name || '')}" placeholder="아티스트 이름" maxlength="20">
          <button type="button" class="fv-del" data-del="${i}" aria-label="빼기">✕</button></div>`).join('')}
        <div class="fv-e"><button type="button" class="fv-c big add" data-add aria-label="최애 추가">＋</button><small>최애 추가</small></div></div>
`;
    $$('[data-photo]', box).forEach((b) => b.onclick = () => openFavMember(Number(b.dataset.photo)));
    $$('[data-name]', box).forEach((inp) => inp.oninput = () => { favMembers()[inp.dataset.name].name = inp.value.trim(); saveSettings(); redraw(); });
    $$('[data-del]', box).forEach((b) => b.onclick = () => { favMembers().splice(Number(b.dataset.del), 1); saveSettings(); redraw(); draw(); });
    $('[data-add]', box).onclick = () => { favMembers().push({ name: '' }); saveSettings(); redraw(); draw(); setTimeout(() => $$('[data-name]', box).at(-1)?.focus(), 50); };
    $('[data-pf]', box).onclick = () => { closeSheet(); setTimeout(() => editWidget('profile'), 120); };
  };
  draw();
  openSheet('💕 내 최애', box);
}
// 동그라미 하나: 사진 고르기 → 동그라미에 보일 부분 맞추기
async function openFavMember(i) {
  const m = favMembers()[i];
  if (!m) return;
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.append(await photoPicker(m.src ?? null, (v) => {
    if (!v) return;
    const url = window.LocalServer.photoUrl(v);
    closeSheet();
    setTimeout(() => openCropper('fav', {
      src: url, ratio: 1, round: true, outMax: 480, state: m.src === v ? m.cropState : null, title: '⭕ 동그라미에 보일 부분',
      onSave: (crop, state) => { Object.assign(m, { photo: crop, src: v, cropState: state }); saveSettings(); redraw(); toast(`${m.name || '최애'} 사진을 넣었어요 💕`); setTimeout(openFavCircles, 250); },
    }), 120);
  }, 'fav'));
  const back = document.createElement('button');
  back.className = 'btn ghost';
  back.textContent = '← 최애 목록으로';
  back.onclick = () => { closeSheet(); setTimeout(openFavCircles, 250); };
  box.append(back);
  openSheet(`📷 ${m.name || '최애'} 사진 고르기`, box);
}

async function photoPicker(current, onPick, widgetId) {
  const box = document.createElement('div');
  box.className = 'field';
  box.innerHTML = '<span>사진 (내 기록에서 고르거나 새로 올리기)</span><div class="pick-grid"><label class="up" title="새 사진 올리기" style="display:grid;place-items:center;aspect-ratio:1;border-radius:10px;background:var(--field);font-size:26px;color:var(--sub);cursor:pointer">＋<input type="file" accept="image/*" hidden></label></div>';
  const grid = $('.pick-grid', box);
  const photos = await api('/api/activities?has_photo=1&limit=200');
  const draw = (sel) => {
    $$('button', grid).forEach((b) => b.remove());
    for (const p of photos) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.backgroundImage = `url('${LocalServer.photoUrl(p.id)}')`;
      b.title = p.title;
      b.classList.toggle('on', p.id === sel);
      b.onclick = () => { const v = p.id === sel ? null : p.id; onPick(v); draw(v); };
      grid.append(b);
    }
  };
  draw(current);
  $('input', box).onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const fd = new FormData();
    fd.set('kind', UPLOAD_KIND[widgetId] || 'photo');
    fd.set('title', Recap.LABEL[widgetId] || '프로필 사진');
    fd.append('photos', await shrinkImage(f));
    fd.set('file_dates', JSON.stringify([f.lastModified]));
    toast('올리는 중…');
    const r = await api('/api/activities', { method: 'POST', body: fd });
    const id = r.ids[0];
    photos.unshift({ id, title: f.name });
    onPick(id); draw(id); toast('사진을 넣었어요');
  };
  return box;
}

function field(label, value, onInput, attrs = '') {
  const l = document.createElement('label');
  l.className = 'field';
  l.innerHTML = `<span>${esc(label)}</span><input ${attrs} value="${esc(value ?? '')}">`;
  $('input', l).oninput = (e) => onInput(e.target.value);
  return l;
}

async function editWidget(id) {
  const body = document.createElement('div');
  body.style.cssText = 'display:grid;gap:14px';
  const redrawSave = () => { redraw(); saveSettings(); };
  if (id === 'profile') {
    const seg = document.createElement('div');
    seg.className = 'seg-tabs';
    seg.innerHTML = '<button type="button" class="on">👤 프로필</button><button type="button" data-fav>💕 최애</button>';
    $('[data-fav]', seg).onclick = () => { closeSheet(); setTimeout(openFavCircles, 250); };
    body.append(seg);
    body.append(await photoPicker(S.avatar, (v) => { S.avatar = v; redrawSave(); }, 'profile'));
    body.append(field('닉네임', S.nick || R.nick, (v) => { S.nick = v; redrawSave(); }, 'maxlength="20"'));
    body.append(field('아이디', S.handle || '', (v) => { S.handle = v; redrawSave(); }, 'placeholder="@my.fandom.log" maxlength="24"'));
    body.append(field('올해 한마디', S.quote || '', (v) => { S.quote = v; redrawSave(); }, 'placeholder="올해도 행복했다" maxlength="30"'));
    const sd = field('덕질 시작한 날 (이날부터 하루마다 +1)', (S.startDay || R.stats.startDate || '').slice(0, 10), (v) => { S.startDay = v || null; redrawSave(); }, `type="date" max="${new Date().toISOString().slice(0, 10)}"`);
    body.append(sd);
    return openSheet('프로필', body);
  }
  const o = (S.w[id] ||= {});
  const auto = R.auto[id] || {};
  const set = (k, v) => { o[k] = v; redrawSave(); };
  if (id === 'rank') {
    body.innerHTML = '<p class="hint">많이 들은 아티스트와 월별 덕질 그래프는 내 기록에서 자동으로 계산돼요.</p>';
    body.append(field('위젯 이름', o.label || '', (v) => set('label', v), `placeholder="${Recap.LABEL.rank}" maxlength="16"`));
    return openSheet(Recap.LABEL.rank, body);
  }
  if (id === 'video') {
    const yl = field('▶ 유튜브 링크 (직캠·무대 영상)', o.youtube ? `https://youtu.be/${o.youtube}` : '', () => {}, 'placeholder="https://youtu.be/..." inputmode="url"');
    $('input', yl).onchange = async (e) => {
      const v = e.target.value.trim();
      if (!v) { delete o.youtube; delete o.cover; o.photo = null; return redrawSave(); }
      try {
        const t = await api(`/api/music/resolve?text=${encodeURIComponent(v)}`);
        if (!t.youtube) return toast('유튜브 링크를 넣어 주세요');
        Object.assign(o, { youtube: t.youtube, cover: t.thumb, photo: 0, title: o.title || t.videoTitle || t.title });
        redrawSave(); toast('직캠을 넣었어요. 위젯을 누르면 재생돼요 ▶');
      } catch (err) { toast(err.message); }
    };
    body.append(yl);
  }
  if (id === 'video') {
    body.append(field('한줄 코멘트', o.sub ?? '', (v) => set('sub', v), 'placeholder="이 직캠 최고…" maxlength="60"'));
    return openSheet(o.label || Recap.LABEL.video, body);
  }
  if (id === 'off') return openSchedule();
  if (id !== 'memo') body.append(await photoPicker(o.photo ?? auto.photo ?? null, (v) => { delete o.crop; delete o.cropState; set('photo', v); }, id));
  if (CROPPABLE.includes(id)) {
    const cb = document.createElement('button');
    cb.className = 'btn ghost';
    cb.textContent = '✂️ 사진 보일 부분 조정';
    cb.onclick = () => { closeSheet(); setTimeout(() => openCropper(id), 120); };
    body.append(cb);
  }
  const ph = { fav: ['최애 이름', '한줄 코멘트'], song: ['곡 제목', '가수'], album: ['앨범 제목', '아티스트'], off: ['공연 이름', ''], photo: ['한줄 코멘트', ''],
    video: ['직캠 제목', '한줄 코멘트'], goods: ['굿즈 이름', '한줄 코멘트'], memo: ['제목', '내용'] }[id];
  body.append(field(ph[0], o.title ?? '', (v) => set('title', v), `placeholder="${esc(auto.title || ph[0])}" maxlength="40"`));
  if (ph[1]) body.append(field(ph[1], o.sub ?? '', (v) => set('sub', v), `placeholder="${esc(auto.sub || ph[1])}" maxlength="60"`));
  if (id === 'off') body.append(field('날짜', (o.date || auto.date || '').slice(0, 10), (v) => set('date', v ? `${v}T12:00:00` : ''), 'type="date"'));
  body.append(field('위젯 이름', o.label || '', (v) => set('label', v), `placeholder="${esc(Recap.LABEL[id])}" maxlength="16"`));
  if (id === 'song' || id === 'album') {
    const W = Recap.merged(R, S);
    const lb = document.createElement('button');
    lb.className = 'btn';
    lb.textContent = '♫ 음악 앱에서 전체 곡 듣기';
    lb.onclick = () => openFullListen(id === 'song' ? { title: W.song.title, artist: W.song.sub, link: W.song.link } : { title: W.album.title, artist: W.album.sub });
    body.append(lb);
  }
  const reset = document.createElement('button');
  reset.className = 'btn ghost';
  reset.textContent = '내 기록으로 자동 채우기';
  reset.onclick = () => { delete S.w[id]; redrawSave(); closeSheet(); };
  body.append(reset);
  openSheet(o.label || Recap.LABEL[id], body);
}

// 이미지로 저장 → 폰·패드면 공유 시트(사진에 저장), 컴퓨터면 다운로드
async function exportImage(bare, { dev = device, withPlayer = false } = {}) {
  const meta = Recap.DEVICES[dev];
  const [w, h] = meta.size;
  // 재생 중 표시 없이 깨끗하게 다시 그려서 저장
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-30000px;top:0;width:${w}px;height:${h}px`;
  holder.append(Recap.render(R, S, dev, { theme: currentTheme(), bare, player: withPlayer && P.now ? P : null }));
  document.body.append(holder);
  try {
    const canvas = await html2canvas(holder.firstChild, { scale: meta.scale, useCORS: true, backgroundColor: null, width: w, height: h, logging: false });
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const file = new File([blob], `덕질${bare ? '배경' : '결산'}-${R.year}-${dev}.png`, { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    if ((IS_IOS || IS_ANDROID) && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => {});
    } else {
      const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
      document.body.append(a); a.click(); a.remove();
    }
    if (!withPlayer) showWallHelp(url);
    return url;
  } finally { holder.remove(); }
}
for (const [id, bare, label] of [['#save-btn', false, '이미지로 저장'], ['#save-bare-btn', true, '배경만 저장']]) {
  $(id).onclick = async () => {
    const btn = $(id);
    btn.disabled = true; btn.textContent = '만드는 중…';
    try { await exportImage(bare); } catch (e) { console.error(e); toast('저장에 실패했어요. 다시 시도해 주세요'); }
    btn.disabled = false; btn.textContent = label;
  };
}

const WALL_STEPS = {
  iphone: ['<b>이미지로 저장</b>을 누르고 <b>이미지 저장</b>을 골라요', '<b>사진</b> 앱에서 저장된 이미지를 열어요', '왼쪽 아래 <b>공유</b> 버튼 → <b>배경화면으로 사용</b>', '<b>홈 화면</b> 또는 <b>잠금 화면</b>으로 설정하면 끝!'],
  android: ['<b>이미지로 저장</b>을 눌러 갤러리에 저장해요', '<b>갤러리</b> 앱에서 저장된 이미지를 열어요', '오른쪽 위 <b>⋮</b> 메뉴 → <b>배경화면으로 설정</b>', '<b>홈 화면</b> 또는 <b>잠금 화면</b>을 골라요'],
  ipad: ['<b>이미지로 저장</b>을 누르고 <b>이미지 저장</b>을 골라요', '<b>사진</b> 앱에서 저장된 이미지를 열어요', '<b>공유</b> 버튼 → <b>배경화면으로 사용</b>', '<b>홈 화면</b> 또는 <b>잠금 화면</b>으로 설정하면 끝!'],
  tab: ['<b>이미지로 저장</b>을 눌러 갤러리에 저장해요', '<b>갤러리</b>에서 이미지를 열고 <b>⋮</b> → <b>배경화면으로 설정</b>', '<b>홈 화면</b> 또는 <b>잠금 화면</b>을 골라요 (가로 화면용이에요)'],
  mac: ['<b>이미지로 저장</b>을 누르면 <b>다운로드</b> 폴더에 저장돼요', 'Finder에서 이미지를 <b>오른쪽 클릭</b> (또는 control+클릭)', '<b>데스크탑 사진 설정</b>을 누르면 끝!'],
  win: ['<b>이미지로 저장</b>을 누르면 <b>다운로드</b> 폴더에 저장돼요', '파일 탐색기에서 이미지를 <b>오른쪽 클릭</b>', '<b>바탕 화면 배경으로 설정</b>을 누르면 끝!'],
};
function showWallHelp(imgUrl) {
  openSheet(imgUrl ? '저장했어요!' : '배경화면으로 설정하는 법', `
    ${imgUrl ? `<img class="saved-img" src="${imgUrl}" alt="저장된 결산 이미지"><p class="hint" style="margin:0">저장이 안 됐다면 이미지를 길게 눌러 (컴퓨터는 오른쪽 클릭) 저장할 수 있어요</p>` : ''}
    <p class="hint" style="margin:0"><b>${esc(Recap.DEVICES[device].name)}</b> 화면 크기 (${Recap.DEVICES[device].size.map((v) => v * Recap.DEVICES[device].scale).join('×')})로 저장돼요</p>
    <ol class="steps">${WALL_STEPS[device].map((s) => `<li><span>${s}</span></li>`).join('')}</ol>`);
}
$('#wall-help-btn').onclick = () => showWallHelp();

// ═════════════ 음악 앱에서 '지금 재생 중'인 곡 따라가기 ═════════════
// Spotify(또는 Last.fm)를 연결해 두면, 어떤 기기에서 노래를 틀든 5초 안에 바탕화면에 떠요
let EXT = null, extTimer = null;
let coverCache = {};
async function desktopSpotifyNow() {
  const t = await window.fandomDesktop.spotifyNow();
  if (!t?.title) return null;
  // 커버가 없으면(Windows) 곡 이름으로 찾기
  const key = `${t.title}|${t.artist}`;
  // 앨범 커버가 안 오면 곡 이름으로 찾기 (기다리지 않고 뒤에서 찾고, 찾으면 바로 반영)
  if (!t.cover) {
    if (coverCache[key] === undefined || (coverCache[key] === null && Date.now() - (coverCache[key + '@'] || 0) > 30e3)) {
      coverCache[key] = null; coverCache[key + '@'] = Date.now();
      api(`/api/music/lookup?${new URLSearchParams({ title: t.title, artist: t.artist || '' })}`)
        .then((m) => { if (m?.cover) { coverCache[key] = m.cover; if (EXT?.id === key) { EXT.cover = m.cover; redraw(); desktopChanged(); } } }).catch(() => {});
    }
    t.cover = coverCache[key];
  }
  return { ...t, id: key, source: t.source || 'spotify-app', canControl: true, at: Date.now() };
}
async function pollNow() {
  const local = !!window.fandomDesktop?.spotifyNow;
  if (!local && !me?.integrations?.spotify && !me?.integrations?.lastfm) { EXT = null; return null; }
  try {
    let now = local ? await desktopSpotifyNow() : null;
    if (!now && (me?.integrations?.spotify || me?.integrations?.lastfm)) now = (await api('/api/now')).now;
    // Spotify에서 멈추면 곡 정보는 남기고 '멈춤'으로
    if (!now && EXT?.source === 'spotify-app' && local) now = null;
    const trackChanged = (now?.id || null) !== (EXT?.id || null);
    const coverChanged = !trackChanged && (now?.cover || null) !== (EXT?.cover || null); // 커버가 조금 늦게 도착
    const stateChanged = !!now?.playing !== !!EXT?.playing;
    if (now?.playing && (trackChanged || !EXT?.playing) && DESKTOP_SOURCES.includes(now.source) && (P.playing || YTP.playing) && Date.now() - pausedOtherAt > 4000) {
      if (P.now) stopMusic(); if (YTP.track) ytStop();
    }
    EXT = now;
    if (P.ext && P.engine === 'spotify') spotifyWatch(now);
    if (trackChanged || stateChanged || coverChanged) { redraw(); if (trackChanged || coverChanged) desktopChanged(); }
    if (trackChanged && now?.playing) logPlay(now); // 들은 횟수 → 많이 들은 아티스트
  } catch {}
  return EXT;
}
function startNowPolling() {
  clearInterval(extTimer);
  // 노트북 앱에서는 창이 숨겨져 있어도 계속 확인 (바탕화면 자동 업데이트)
  extTimer = setInterval(() => {
    if (LIVE_WALL() && !IS_WALLPAPER) return; // 바탕화면 창이 대신 확인
    if (document.visibilityState === 'visible' || DESKTOP) pollNow();
  }, window.fandomDesktop?.spotifyNow ? 1000 : spotifyLinked() ? 2000 : 5000);
  pollNow();
}
setInterval(updateProgress, 1000);
let lastDay = new Date().toDateString();
setInterval(() => { const d = new Date().toDateString(); if (d !== lastDay) { lastDay = d; redraw(); } }, 60e3);

// 지금 화면에 보여줄 재생 정보 (미리듣기 > 음악 앱)
function currentNow() {
  if (YTP.track) {
    let progress = 0, duration = 0;
    try { progress = (YTP.player?.getCurrentTime?.() || 0) * 1000; duration = (YTP.player?.getDuration?.() || 0) * 1000; } catch {}
    return { title: YTP.track.title, artist: YTP.track.artist, cover: YTP.track.cover, playing: YTP.playing, source: 'youtube', progress, duration, canControl: true };
  }
  if (P.now) return { title: P.now.title, artist: P.now.artist, cover: P.now.cover, playing: P.playing, source: 'preview', progress: P.audio.currentTime * 1000, duration: (P.audio.duration || 30) * 1000, canControl: true };
  // 전곡 재생을 막 시작해서 Spotify·YouTube가 아직 곡을 알려 주기 전: 고른 곡을 먼저 보여 주기
  if (P.ext && !YTP.track && !(EXT && sameSong(EXT.title, P.ext.title))) return { title: P.ext.title, artist: P.ext.artist, cover: P.ext.cover, playing: false, source: P.engine === 'youtube' ? 'youtube' : 'spotify-app', progress: 0, duration: 0, canControl: true };
  const rn = remoteNow();
  if (rn) return rn;
  if (EXT) return { ...EXT, progress: EXT.progress != null && EXT.playing ? Math.min(EXT.duration || Infinity, EXT.progress + (Date.now() - EXT.at)) : EXT.progress };
  return null;
}
// 화면 모드: auto(재생 중이면 음악 화면) / widgets / music
function musicScreen() { return false; } // 음악 화면은 '올해의 앨범' 위젯으로 합쳐졌어요
function nowForScreen() {
  const n = currentNow();
  if (n) return n;
  const W = Recap.merged(R, S);
  return { title: W.song.title, artist: W.song.sub, cover: W.song.cover || (W.song.photo ? Recap.imgUrl({ photo: W.song.photo }) : null), playing: false, source: 'pick', canControl: true };
}
// 커버를 끝내 못 찾은 곡: 곡 이름으로 정해지는 색 (곡마다 다르고, 같은 곡은 항상 같은 색)
function songColorTheme(title = '') {
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)) % 360;
  const a = `hsl(${h} 55% 62%)`, b = `hsl(${(h + 40) % 360} 50% 38%)`, c = `hsl(${(h + 330) % 360} 60% 80%)`;
  return { wall: `radial-gradient(circle at 18% 15%, ${c} 0%, transparent 50%), radial-gradient(circle at 85% 90%, ${b} 0%, transparent 60%), linear-gradient(155deg, ${a} 0%, ${b} 100%)`, pen: a, dark: true };
}
function artTheme(cover) {
  const url = cover && Recap.imgUrl({ cover });
  if (!url) return null;
  if (!themeCache.has(url)) { analyze(url).then(() => redraw()); return null; }
  const a = themeCache.get(url);
  return a && buildThemes(a).art;
}
// 위젯 화면 또는 음악 화면 그리기
function renderScreen(dev, opts = {}) {
  if (musicScreen()) {
    const now = nowForScreen();
    const theme = artTheme(now.cover) || { wall: Recap.WALLS[7][0], dark: true };
    return { el: Recap.renderNowPlaying(R, S, dev, { ...opts, theme, now }), theme, music: true };
  }
  const now = currentNow();
  // 노래가 나오는 중이면 배경을 그 곡 앨범 커버를 흐리게 한 색으로 (커버가 없으면 곡마다 다른 색)
  const theme = (now?.cover && artTheme(now.cover)) || (now?.title && !now.cover && songColorTheme(now.title)) || currentTheme();
  const base = Recap.WALLS[S.wall ?? 0] || Recap.WALLS[0];
  return { el: Recap.render(R, S, dev, { ...opts, theme, now, player: P.now ? P : null, queueIndex: queueIndexNow(), folders: deskWidgetData(), queue: queueInfo() }), theme: theme || { wall: base[0], dark: base[2] } };
}

// ───────────── 유튜브 재생 (유튜브·유튜브 뮤직 링크는 전곡 재생) ─────────────
// 유튜브 규칙에 맞게 영상이 작은 창으로 보이면서 재생되고, 바탕화면에는 곡·커버·재생 시간이 떠요
const YTP = { player: null, ready: null, track: null, playing: false, big: false };
function loadYouTube() {
  return (YTP.ready ||= new Promise((res, rej) => {
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { YTP.ready = null; rej(new Error('유튜브를 불러오지 못했어요')); };
    document.head.append(s);
  }));
}
async function ytPlay(track) {
  const tgt = soundTarget();
  if (tgt) return void window.fandomDesktop.sendAction(tgt, { fn: 'ytPlay', args: [JSON.parse(JSON.stringify(track))] });
  pbClaim(); pauseOtherApp();
  if (!track.ctx) { P.ext = null; P.engine = 'preview'; } // 목록에서 틀지 않은 유튜브 곡
  if (P.now) { P.audio.pause(); Object.assign(P, { now: null, playing: false }); showNowBar(); }
  YTP.track = track;
  $('#yt-holder').classList.remove('hidden');
  $('#yt-title').textContent = `${track.title}${track.artist ? ` · ${track.artist}` : ''}`;
  try { await loadYouTube(); } catch (e) { toast(e.message); return; }
  if (!YTP.player) {
    YTP.player = new window.YT.Player('yt-player', {
      videoId: track.youtube, width: '100%', height: '100%',
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
      events: {
        onReady: (e) => e.target.playVideo(),
        onStateChange: (e) => {
          YTP.state = e.data;
          const wasPlaying = YTP.playing;
          YTP.playing = e.data === window.YT.PlayerState.PLAYING;
          if (wasPlaying !== YTP.playing) { redraw(); updateMediaSessionYT(); }
          if (wasPlaying !== YTP.playing) pbState();
          if (e.data === window.YT.PlayerState.ENDED) advance();
        },
        onError: () => {
          if (P.ext && P.engine === 'youtube') { ytForget(P.ext); toast('이 영상은 여기서 틀 수 없어서 미리듣기로 들려 드려요'); return playAt(P.list, P.i, P.from, { engine: 'preview' }); }
          toast('이 영상은 다른 곳에서 재생할 수 없게 막혀 있어요. 유튜브에서 열어 주세요');
        },
      },
    });
  } else YTP.player.loadVideoById(track.youtube);
  logPlay(track);
  updateMediaSessionYT();
  redraw(); desktopChanged();
}
function ytStop() {
  try { YTP.player?.stopVideo(); } catch {}
  Object.assign(YTP, { track: null, playing: false });
  if (P.engine === 'youtube') P.ext = null;
  $('#yt-holder').classList.add('hidden');
  redraw(); desktopChanged();
}
function ytToggle() {
  if (!YTP.player) return;
  YTP.playing ? YTP.player.pauseVideo() : YTP.player.playVideo();
}
function updateMediaSessionYT() {
  if (!('mediaSession' in navigator) || !YTP.track) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: YTP.track.title, artist: YTP.track.artist || '', album: '덕질로그', artwork: YTP.track.cover ? [{ src: YTP.track.cover, sizes: '600x600' }] : [] });
}
$('#yt-close').onclick = ytStop;
$('#yt-size').onclick = () => { YTP.big = !YTP.big; $('#yt-holder').classList.toggle('big', YTP.big); placeYt(); };
// 유튜브 창은 규칙상 화면에 보여야 해서, 대신 작고 깔끔하게 + 끌어서 원하는 곳에 둘 수 있게
const YT_POS_KEY = `yt-pos-${new URLSearchParams(location.search).has('wallpaper') ? 'wall' : 'win'}`;
function placeYt() {
  const h = $('#yt-holder');
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(YT_POS_KEY) || 'null'); } catch {}
  if (!pos) { h.style.left = h.style.top = ''; return; }
  const w = h.offsetWidth || 360, hh = h.offsetHeight || 230;
  h.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, pos.x))}px`;
  h.style.top = `${Math.max(8, Math.min(innerHeight - hh - 8, pos.y))}px`;
  h.style.bottom = 'auto';
}
(() => {
  const h = $('#yt-holder'), head = $('.yt-head', h);
  let drag = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = h.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    head.setPointerCapture(e.pointerId); h.classList.add('dragging');
  });
  head.addEventListener('pointermove', (e) => {
    if (!drag) return;
    h.style.left = `${e.clientX - drag.dx}px`; h.style.top = `${e.clientY - drag.dy}px`; h.style.bottom = 'auto';
  });
  const end = () => {
    if (!drag) return;
    drag = null; h.classList.remove('dragging');
    const r = h.getBoundingClientRect();
    try { localStorage.setItem(YT_POS_KEY, JSON.stringify({ x: r.left, y: r.top })); } catch {}
    placeYt();
  };
  head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  addEventListener('resize', placeYt);
  placeYt();
})();
$('#yt-open').onclick = () => YTP.track && window.open(YTP.track.link || `https://www.youtube.com/watch?v=${YTP.track.youtube}`, '_blank');

// 고른 곡 바로 틀기: 유튜브면 전곡, 아니면 30초 미리듣기
// ───────────── 화면 자동 업데이트 ─────────────
// 노트북 앱·홈 화면 앱은 며칠씩 켜 두니까, 웹사이트가 새 버전이 되면 스스로 새로 고침해요.
// 노래가 나오는 중이거나, 창을 열어 쓰는 중이거나, 글자를 치는 중에는 기다렸다가 해요.
let BUILD = null, buildNew = false;
async function checkBuild() {
  if (location.protocol === 'file:') return;
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { v } = await r.json();
    if (!BUILD) BUILD = v; else if (v && v !== BUILD) buildNew = true;
  } catch {}
  maybeReloadForUpdate();
}
function maybeReloadForUpdate() {
  if (!buildNew) return;
  const busy = P.playing || YTP.playing || (P.ext && EXT?.playing) || $('#sheet').classList.contains('open') || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
  if (busy) return;
  // 노래가 나오는 창은 소리를 끊지 않게, 다른 창이 새로 고치는 동안 그대로
  if (IS_OVERLAY && document.visibilityState === 'visible') return;
  location.reload();
}
setTimeout(checkBuild, 20e3);
setInterval(checkBuild, 15 * 60e3);
setInterval(maybeReloadForUpdate, 60e3);

// ═════════════ 전곡 재생 ═════════════
// 미리듣기(30초) 대신 끝까지: 노트북 앱이면 이 노트북의 Spotify 앱으로(무료 계정 OK, 광고 포함),
// 아니면 YouTube로(유튜브 API 키가 있을 때). 둘 다 안 되면 미리듣기.
let playTurn = 0, spFailed = false, spLastErr = '', spApiFailed = false;
const spotifyLinked = () => !!me?.integrations?.spotify;
const PLAY_PREF = () => { try { return localStorage.getItem('play-engine') || 'auto'; } catch { return 'auto'; } };
const ytKey = () => { try { return localStorage.getItem('yt-key') || window.FANDOM_CONFIG?.youtubeApiKey || ''; } catch { return window.FANDOM_CONFIG?.youtubeApiKey || ''; } };
const canSpotifyApp = () => !!window.fandomDesktop?.spotifyPlay && !spFailed;
function playEngine() {
  const pref = PLAY_PREF();
  if (pref === 'preview') return 'preview';
  if (pref === 'youtube') return ytKey() ? 'youtube' : 'preview';
  if (spotifyLinked() && !spApiFailed) return 'spotify'; // Spotify 계정 연결(Premium): 정확한 곡을 광고 없이
  if (canSpotifyApp()) return 'spotify'; // 노트북 앱: Spotify 앱이 먼저 (유튜브 창·유튜브 광고 없이)
  if (window.fandomDesktop && !window.fandomDesktop.spotifyPlay) oldAppNotice(); // 예전 노트북 앱이라 Spotify로 못 틀어요
  return ytKey() ? 'youtube' : 'preview';
}
let oldAppTold = false;
function oldAppNotice() {
  if (oldAppTold) return;
  oldAppTold = true;
  setTimeout(() => toast('노트북 앱 업데이트가 필요해요 → 작업 표시줄 덕질로그 아이콘 오른쪽 클릭 → "새 버전 설치하고 다시 시작" (그 전까지는 YouTube로 틀어요)'), 800);
}
const ENGINE_NAME = { spotify: 'Spotify', youtube: 'YouTube', preview: '미리듣기' };
let spWatch = { title: '', at: 0, seen: false, adv: '' };
async function playOnSpotify(t) {
  if (spotifyLinked() && !spApiFailed) {
    const ok = await playOnSpotifyApi(t);
    if (ok !== null) return ok;
  }
  if (!window.fandomDesktop?.spotifyPlay) return ytKey() ? playOnYouTube(t) : false;
  if (!t.link) { try { const m = await api(`/api/music/lookup?${new URLSearchParams({ title: t.title, artist: t.artist || '' })}`); t.link = m.url; t.cover ||= m.cover; t.preview ||= m.preview; } catch {} }
  spWatch = { title: t.title, at: Date.now(), seen: false, adv: '' };
  const r = await window.fandomDesktop.spotifyPlay({ title: t.title, artist: t.artist || '', link: t.link || '' }).catch(() => null);
  if (r?.ok) { spLastErr = ''; try { localStorage.removeItem('sp-last-err'); } catch {} setTimeout(pollNow, 300); return true; }
  spLastErr = `${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} '${t.title}' → ${r?.error || '응답 없음'}${r?.why ? ` (${r.why})` : ''}`;
  try { localStorage.setItem('sp-last-err', spLastErr); } catch {} // 다른 창(설정 화면)에서도 보이게
  toast(`Spotify로 못 틀었어요: ${r?.error || '응답 없음'}${ytKey() ? ' → YouTube로 틀어요' : ''}`);
  if (r?.noApp) spFailed = true; // Spotify 앱이 없으면 이번에는 YouTube·미리듣기로
  if (r?.opened) { toast(r.error); setTimeout(pollNow, 300); return true; } // 곡은 Spotify에 열렸어요 (▶만 누르면 돼요)
  if (ytKey()) { P.engine = 'youtube'; if (await playOnYouTube(t)) return true; } // Spotify에 없는 곡·Spotify 앱이 없을 때만 YouTube로
  toast(`${r?.error || 'Spotify에서 틀지 못했어요'} · 미리듣기로 들려 드려요`);
  return false;
}
// Spotify Premium 공식 방법: 곡을 Spotify에서 찾아 '이 기기에서 틀어' (노트북 Spotify 앱 / 이 브라우저 / 휴대폰 Spotify 앱)
const SDK_OK = () => !window.fandomDesktop && !/Android|iPhone|iPad|iPod|Mobile/i.test(UA) && !!navigator.requestMediaKeySystemAccess;
let spSdk = null;
function webPlayerDevice() {
  return (spSdk ||= new Promise((res, rej) => {
    const start = () => {
      const pl = new window.Spotify.Player({ name: '덕질로그', volume: 0.8, getOAuthToken: (cb) => api('/api/spotify/token').then((r) => cb(r.token)).catch(() => cb('')) });
      window.__spPlayer = pl;
      const to = setTimeout(() => { spSdk = null; rej(new Error('브라우저 플레이어가 준비되지 않았어요')); }, 12000);
      pl.addListener('ready', ({ device_id }) => { clearTimeout(to); res(device_id); });
      ['initialization_error', 'authentication_error', 'account_error'].forEach((ev) => pl.addListener(ev, ({ message }) => { clearTimeout(to); spSdk = null; rej(new Error(message)); }));
      pl.connect();
    };
    if (window.Spotify?.Player) return start();
    window.onSpotifyWebPlaybackSDKReady = start;
    const sc = document.createElement('script');
    sc.src = 'https://sdk.scdn.co/spotify-player.js';
    sc.onerror = () => { spSdk = null; rej(new Error('Spotify 플레이어를 불러오지 못했어요')); };
    document.head.append(sc);
  }));
}
addEventListener('pointerdown', () => { try { window.__spPlayer?.activateElement?.(); } catch {} }, { capture: true }); // 브라우저 소리 허용
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 성공 true / 실패 false / 이 방법을 못 쓰면 null (다른 방법으로)
async function playOnSpotifyApi(t) {
  const desk = !!window.fandomDesktop;
  let deviceId = null;
  if (SDK_OK()) deviceId = await webPlayerDevice().catch(() => null);
  const ask = () => api('/api/spotify/play', { method: 'POST', json: { title: t.title, artist: t.artist || '', deviceId, prefer: desk ? 'computer' : '' } }).catch((e) => ({ ok: false, error: e.message, auth: /연결/.test(e.message) }));
  let r = await ask();
  if (!r.ok && r.noDevice && desk && window.fandomDesktop.spotifyPlay) {
    toast('Spotify 앱을 켜는 중…');
    window.fandomDesktop.spotifyPlay({ title: t.title, artist: t.artist || '', link: t.link || '', uri: r.track?.uri || '' }).catch(() => {});
    for (let k = 0; k < 6 && !r.ok; k++) { await wait(1500); r = await ask(); }
  }
  if (r.ok) {
    spLastErr = ''; try { localStorage.removeItem('sp-last-err'); } catch {}
    if (r.track) { P.ext && (P.ext.spTitle = r.track.title); t.cover ||= r.track.cover; }
    spWatch = { title: t.title, at: Date.now(), seen: false, adv: '' };
    setTimeout(pollNow, 600); setTimeout(pollNow, 1800);
    return true;
  }
  spLastErr = `${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} '${t.title}' → ${r.error || '응답 없음'}`;
  try { localStorage.setItem('sp-last-err', spLastErr); } catch {}
  if (r.auth || r.premium) { spApiFailed = true; toast(r.error); return null; } // 연결이 풀렸거나 Premium이 아니면 예전 방법으로
  if (r.notFound) { toast(`${r.error}${ytKey() ? ' → YouTube로 틀어요' : ''}`); return ytKey() ? playOnYouTube(t) : false; }
  toast(r.error || 'Spotify로 틀지 못했어요');
  return null;
}
const tnorm = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const sameSong = (a, b) => { const x = tnorm(a), y = tnorm(b); return !!x && !!y && (x.includes(y.slice(0, 10)) || y.includes(x.slice(0, 10))); };
function spotifyWatch(now) {
  const want = P.ext?.title;
  if (!want) return;
  if (now && (sameSong(now.title, want) || sameSong(now.title, P.ext.spTitle))) {
    spWatch.seen = true;
    const rem = (now.duration || 0) - (now.progress || 0);
    if (now.playing && now.duration && rem < (window.fandomDesktop ? 2500 : 4500) && spWatch.adv !== want) { // 곡이 끝나면 덕질로그 목록의 다음 곡
      spWatch.adv = want;
      setTimeout(() => { if (P.ext?.title === want && P.engine === 'spotify') advance(); }, Math.max(0, rem - 400));
    }
  } else if (now?.playing && spWatch.seen && spWatch.adv !== want && Date.now() - spWatch.at > 6000) {
    P.ext = null; redraw(); // Spotify에서 직접 다른 곡을 틀었어요 → 그 곡을 따라가요
  }
}
// YouTube에서 곡 찾기 (곡마다 한 번만 찾고 기억해요)
const YT_CACHE_KEY = 'yt-find';
const ytCache = () => { try { return JSON.parse(localStorage.getItem(YT_CACHE_KEY) || '{}'); } catch { return {}; } };
const ytCk = (t) => `${tnorm(t.title)}|${tnorm(t.artist)}`;
function ytForget(t) { const c = ytCache(); c[ytCk(t)] = null; try { localStorage.setItem(YT_CACHE_KEY, JSON.stringify(c)); } catch {} }
let ytQuotaUntil = 0;
async function youtubeFind(t) {
  const c = ytCache(), k = ytCk(t);
  if (k in c) return c[k];
  const key = ytKey();
  if (!key || Date.now() < ytQuotaUntil) return null;
  let items = [];
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '6', videoEmbeddable: 'true', videoCategoryId: '10', q: `${t.artist || ''} ${t.title}`.trim(), key })}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { if (r.status === 403) ytQuotaUntil = Date.now() + 3600e3; console.warn('YouTube 검색 실패', j.error?.message); return null; }
    items = j.items || [];
  } catch { return null; }
  const T = t.title.toLowerCase();
  const score = (it) => {
    const ti = (it.snippet?.title || '').toLowerCase(), ch = (it.snippet?.channelTitle || '').toLowerCase();
    let v = 0;
    if (ch.endsWith('- topic')) v += 4; // 음원만 있는 공식 채널
    if (/official (audio|music video|mv)|m\/v|\bmv\b|audio/.test(ti)) v += 2;
    if (ti.includes(T)) v += 2;
    if (/live|cover|reaction|teaser|fancam|직캠|교차|stage|무대|hour|1시간|lyrics|가사|remix|sped|slowed|instrumental|karaoke|안무|dance practice/.test(ti)) v -= 4;
    return v;
  };
  const best = items.slice().sort((a, b) => score(b) - score(a))[0];
  const id = best?.id?.videoId || null;
  c[k] = id;
  const keys = Object.keys(c); if (keys.length > 800) keys.slice(0, 200).forEach((x) => delete c[x]);
  try { localStorage.setItem(YT_CACHE_KEY, JSON.stringify(c)); } catch {}
  return id;
}
async function playOnYouTube(t) {
  const id = t.youtube || await youtubeFind(t);
  if (!id) return false;
  if (!t.cover) { try { const m = await api(`/api/music/lookup?${new URLSearchParams({ title: t.title, artist: t.artist || '' })}`); t.cover = m.cover; } catch {} }
  P.engine = 'youtube';
  await ytPlay({ title: t.title, artist: t.artist, cover: t.cover, youtube: id, link: `https://www.youtube.com/watch?v=${id}`, ctx: true });
  // 휴대폰 브라우저가 자동 재생을 막으면 ▶를 한 번 눌러 달라고만 (광고가 나오는 중일 수도 있어서 창은 키우지 않아요)
  setTimeout(() => {
    if (YTP.track?.youtube === id && YTP.state === -1 && !window.fandomDesktop) toast('작은 영상 창의 ▶를 한 번 눌러 주세요');
  }, 5000);
  return true;
}
// 전곡 재생을 할 수 없을 때(키 없음) 한 번 물어보기: 그 자리에서 키를 넣으면 바로 전곡으로
let askedKey = false;
function replayFull() {
  const tgt = soundTarget();
  if (tgt) return void window.fandomDesktop.sendAction(tgt, { fn: 'replayFull', args: [] });
  if (ctxOn()) playAt(P.list, P.i, P.from);
}
function askYoutubeKey() {
  if (askedKey || ytKey() || PLAY_PREF() === 'preview') return;
  try { if (Number(localStorage.getItem('yt-ask-later') || 0) > Date.now()) return; } catch {}
  askedKey = true;
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<p class="hint" style="margin:0">지금은 <b>30초 미리듣기</b>로 나오고 있어요. YouTube API 키를 한 번만 넣으면 <b>이 기기에서는 노래가 끝까지</b> 나와요. 키는 이 기기에만 저장돼요.</p>
    <div class="copy-row"><input type="password" data-k placeholder="AIza로 시작하는 키" autocomplete="off" spellcheck="false"><button class="btn small" data-ok>저장</button></div>
    <p class="hint" data-st style="margin:0"></p>
    <button class="btn ghost" data-how>키 받는 법 보기</button><button class="btn ghost" data-later>다음에</button>`;
  $('[data-ok]', box).onclick = async () => {
    const v = $('[data-k]', box).value.trim(), st = $('[data-st]', box);
    if (!v) return;
    st.textContent = '확인하는 중…';
    try {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'id', type: 'video', maxResults: '1', q: 'fromis_9', key: v })}`);
      if (!r.ok && (await r.json().catch(() => ({}))).error?.errors?.[0]?.reason !== 'quotaExceeded') { st.textContent = '키가 맞지 않아요. 다시 복사해 주세요'; return; }
      localStorage.setItem('yt-key', v); ytQuotaUntil = 0;
      closeSheet(); toast('이제 노래가 끝까지 나와요');
      replayFull(); // 지금 곡을 전곡으로 다시
    } catch { st.textContent = '인터넷 연결을 확인해 주세요'; }
  };
  $('[data-how]', box).onclick = () => { closeSheet(); go('settings'); setTimeout(() => { $('#play-panel details')?.setAttribute('open', ''); $('#play-panel')?.scrollIntoView({ behavior: 'smooth' }); }, 300); };
  $('[data-later]', box).onclick = () => { try { localStorage.setItem('yt-ask-later', String(Date.now() + 3 * 864e5)); } catch {} closeSheet(); };
  openSheet('노래를 끝까지 들으려면', box);
}

// ───────────── 한 번에 한 곡만 ─────────────
// 여러 창(노트북 앱의 바탕화면·꾸미기·메인 창, 브라우저 탭)이 플레이어 하나를 같이 써요:
// 어느 창에서 틀면 다른 창의 소리는 멈추고, 모든 창에 '지금 나오는 곡'이 똑같이 보여요.
const PB = (() => { try { return new BroadcastChannel('fandom-player'); } catch { return null; } })();
const WID = Math.random().toString(36).slice(2);
let REMOTE_NOW = null;
const localNow = () => YTP.track || P.now || P.ext;
const ctxOn = () => !!(P.now || P.ext);
// 노트북 앱: 소리는 딱 한 창에서만 — 살아있는 바탕화면 창 (꺼져 있으면 메인 창). 꾸미기 창은 절대 소리를 내지 않아요.
function soundTarget() {
  if (!window.fandomDesktop || IS_WALLPAPER) return null;
  const live = LIVE_WALL() || (IS_OVERLAY && !DESKTOP); // 꾸미기 창은 살아있는 바탕화면용
  if (IS_OVERLAY) return live ? 'wallpaper' : 'main';
  return live ? 'wallpaper' : null;
}
const toWall = () => !!soundTarget();
function pbClaimed() { if (P.now) { P.audio.pause(); Object.assign(P, { now: null, playing: false }); showNowBar(); redraw(); } if (YTP.track) ytStop(); P.ext = null; }
function pbSend(m) { try { PB?.postMessage({ ...m, from: WID }); } catch {} }
function pbClaim() {
  REMOTE_NOW = null; pbSend({ t: 'claim' });
  // 창마다 주소가 달라도(인터넷 없을 때 등) 확실히: 앱을 통해 다른 창 소리 끄기
  if (window.fandomDesktop?.sendAction) {
    if (!IS_WALLPAPER && LIVE_WALL()) window.fandomDesktop.sendAction('wallpaper', { fn: 'pbClaimed', args: [] });
    if (IS_WALLPAPER || IS_OVERLAY) window.fandomDesktop.sendAction('main', { fn: 'pbClaimed', args: [] });
  }
}
function remoteNow() {
  const r = REMOTE_NOW;
  if (!r || localNow() || Date.now() - r.at > 4000) return null;
  return { ...r, progress: r.playing ? Math.min(r.duration || Infinity, r.progress + (Date.now() - r.at)) : r.progress };
}
let pbLast = '';
function pbState() {
  if (!PB) return;
  const n = localNow() ? currentNow() : null;
  if (!n && !pbLast) return;
  pbLast = n ? 'x' : '';
  pbSend({ t: 'state', now: n && { title: n.title, artist: n.artist, cover: n.cover, playing: !!n.playing, progress: n.progress || 0, duration: n.duration || 0, source: n.source, canControl: true, queue: queueInfo() } });
}
if (PB) PB.onmessage = ({ data: m }) => {
  if (!m || m.from === WID) return;
  if (m.t === 'claim') { // 다른 창에서 틀었어요 → 여기 소리는 멈춤
    if (P.now) { P.audio.pause(); Object.assign(P, { now: null, playing: false }); showNowBar(); }
    if (YTP.track) ytStop();
    pbLast = '';
  } else if (m.t === 'state') {
    const sig = (x) => x ? `${x.title}|${x.playing}|${x.cover}|${x.queue?.label}|${(x.queue?.items || []).map((q) => q.key + q.title).join(',')}` : '';
    const before = sig(REMOTE_NOW);
    REMOTE_NOW = m.now ? { ...m.now, at: Date.now() } : null;
    if (before !== sig(REMOTE_NOW)) redraw(); else updateProgress();
  } else if (m.t === 'ctl' && localNow()) handleAct(m.a, m.i);
  else if (m.t === 'settings' && m.s && R) { clearTimeout(saveTimer); applySettings(m.s); }
};
setInterval(pbState, 1000);
let remoteWasOn = false;
setInterval(() => { const on = !!remoteNow(); if (remoteWasOn && !on) redraw(); remoteWasOn = on; }, 2000); // 틀던 창이 닫히면

function playTopTrack(t) {

  if (t.youtube) return startTrack(t);
  if (YTP.track) ytStop();
  const list = topList();
  let k = list.findIndex((x) => x.title === t.title);
  if (k < 0) { list.unshift(t); k = 0; }
  return playAt(list, k, 'top');
}

// ───────────── 다음 곡으로 담기 ─────────────
const UPNEXT = [];
function queueNext(t) {
  t = { title: t.title, artist: t.artist || t.sub || '', cover: t.cover || null, preview: t.preview || null, link: t.link || null, youtube: t.youtube || null };
  const n = currentNow();
  if (!n?.playing && !localNow()) { toast(`▶ '${t.title}' 틀어요`); return startTrack(t); }
  UPNEXT.push(t);
  redraw(); pbState();
  toast(localNow() ? `⏭ '${t.title}'을(를) 다음 곡으로 담았어요` : `⏭ '${t.title}' 담았어요. ▶▶를 누르면 나와요`);
}
function playUpNext() {
  const t = UPNEXT.shift();
  if (!t) return false;
  if (t.youtube) { ytPlay(t); return true; }
  if (ctxOn() && P.from !== 'queue') { const list = P.list.slice(); list.splice(P.i + 1, 0, t); playAt(list, P.i + 1, P.from); }
  else playAt([t], 0, P.from === 'queue' ? 'queue' : 'song');
  return true;
}

// 노트북 앱: Spotify 등에서 나오던 곡은 멈추고 여기서 고른 곡 틀기 (소리 겹치지 않게)
let pausedOtherAt = 0;
function pauseOtherApp() {
  if (playEngine() === 'spotify') return; // Spotify 앱으로 듣는 중이면 멈추지 않기
  if (EXT?.playing && DESKTOP_SOURCES.includes(EXT.source) && window.fandomDesktop?.spotifyControl) {
    window.fandomDesktop.spotifyControl('toggle').catch?.(() => {});
    pausedOtherAt = Date.now();
    EXT = { ...EXT, playing: false };
  }
}
function startTrack(t) {
  if (t.youtube) return ytPlay(t);
  if (YTP.track) ytStop();
  if (!t.title) return;
  startRadio({ title: t.title, artist: t.artist, cover: t.cover, preview: t.preview, link: t.link });
}

// 링크·공유 글로 곡 찾기
async function resolveAndPick(text, { quiet = false, mode = 'song' } = {}) {
  try {
    const t = await api(`/api/music/resolve?text=${encodeURIComponent(text)}`);
    closeSheet();
    picked(t, mode);
    return t;
  } catch (e) { if (!quiet) toast(e.message); return null; }
}
const MUSIC_SITES = [
  ['YouTube', 'https://m.youtube.com/', '#ff0033'], ['YouTube Music', 'https://music.youtube.com/', '#ff0033'],
  ['멜론', 'https://m.melon.com/', '#00cd3c'], ['Spotify', 'https://open.spotify.com/', '#1ed760'],
  ['Apple Music', 'https://music.apple.com/kr/browse', '#fa2d48'], ['지니', 'https://www.genie.co.kr/', '#28a0ff'],
];

// 올해의 직캠 재생 창
function openFancam() {
  const v = Recap.merged(R, S).video;
  if (YTP.playing) ytToggle(); // 음악은 잠깐 멈춤
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<div class="fancam"><iframe src="https://www.youtube.com/embed/${encodeURIComponent(v.youtube)}?autoplay=1&playsinline=1&rel=0"
      title="${esc(v.title || '올해의 직캠')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
    <button class="btn ghost" data-edit>직캠 바꾸기 · 꾸미기</button>`;
  $('[data-edit]', box).onclick = () => { closeSheet(); setTimeout(() => editWidget('video'), 120); };
  openSheet(`▶ ${v.title || '올해의 직캠'}`, box);
}

// ═════════════ 나의 플레이리스트 (큰 음악 위젯) ═════════════
// 노래를 담아 두고 위젯에서 바로 재생. 유튜브 링크는 전곡, 나머지는 30초 미리듣기.
// 재생할 때마다 횟수를 세고, '많이 들은 아티스트'에도 반영돼요.
// 스트리밍 앱처럼 재생목록을 여러 개 만들고, 하나를 골라 그 안의 노래를 들어요.
const Q = { on: false, i: -1, pid: null }; // 지금 트는 재생목록(pid)과 몇 번째인지
function playlists() {
  if (!S.playlists) { // 예전 '나의 플레이리스트' 하나 → 재생목록 목록으로
    S.playlists = [{ id: 'pl1', name: '나의 플레이리스트', tracks: Array.isArray(S.playlist) ? S.playlist : [] }];
    S.activePl = 'pl1';
    delete S.playlist;
  }
  if (!S.playlists.length) S.playlists.push({ id: `pl${Date.now()}`, name: '나의 플레이리스트', tracks: [] });
  return S.playlists;
}
const plById = (id) => playlists().find((p) => p.id === id) || null;
const activePl = () => plById(S.activePl) || playlists()[0];
const playlist = (id) => ((id && plById(id)) || activePl()).tracks;
// "재생목록id:번호" 또는 번호만 (번호만이면 지금 고른 재생목록)
function plRef(i) { const s = String(i); const k = s.lastIndexOf(':'); return k >= 0 ? [s.slice(0, k), Number(s.slice(k + 1))] : [activePl().id, Number(s)]; }
const sameTrack = (a, b) => a && b && a.title === b.title && (a.artist || '') === (b.artist || '');
function addToPlaylist(t, pid) {
  if (!t?.title) return;
  const p = (pid && plById(pid)) || activePl();
  if (p.tracks.some((x) => sameTrack(x, t))) return toast(`이미 '${p.name}'에 있는 곡이에요`);
  p.tracks.push({ title: t.title, artist: t.artist || t.sub || '', cover: t.cover || null, youtube: t.youtube || null, preview: t.preview || null, link: t.link || null, plays: 0 });
  S.activePl = p.id; S.musicTab = 'pl';
  saveSettings(); redraw(); pbState();
  toast(`'${p.name}'에 추가했어요`);
}
function newPlaylist(name) {
  const p = { id: `pl${Date.now().toString(36)}`, name: (name || '').trim() || `재생목록 ${playlists().length + 1}`, tracks: [] };
  playlists().push(p);
  S.activePl = p.id; S.musicTab = 'pl';
  saveSettings(); redraw();
  return p;
}
function playQueueAt(i, pid) {
  const p = (pid && plById(pid)) || activePl();
  const pl = p.tracks;
  if (!pl.length) return openSongChooser('', { mode: 'add', pid: p.id });
  Q.on = true; Q.pid = p.id; Q.i = (i + pl.length) % pl.length;
  S.activePl = p.id; S.musicTab = 'pl'; // 트는 재생목록이 위젯에도 보이게 (모든 창 같게)
  const t = pl[Q.i];
  t.plays = (t.plays || 0) + 1;
  saveSettings();
  if (t.youtube) ytPlay(t);
  else playAt([{ ...t }], 0, 'queue');
}
function queueStep(d) { if (Q.on) playQueueAt(Q.i + d, Q.pid); }
function queueIndexNow() {
  const n = currentNow(), pl = Q.pid && plById(Q.pid)?.tracks;
  return Q.on && n && pl?.[Q.i] && sameSong(n.title, pl[Q.i].title) ? Q.i : -1;
}

// ───────────── AI 추천 (따로 고른 재생목록이 없을 때) ─────────────
// 들은 노래와 비슷한 곡을 Last.fm의 '비슷한 곡·비슷한 가수' 데이터로 찾아서 이어서 틀어요 (라디오처럼 끝없이).
// Last.fm에 없으면 같은 가수의 다른 곡(Apple Music)으로.
const LFM = 'https://ws.audioscrobbler.com/2.0/';
async function lfm(params) {
  const key = window.FANDOM_CONFIG?.lastfmApiKey;
  if (!key) return null;
  try {
    const r = await fetch(`${LFM}?${new URLSearchParams({ ...params, api_key: key, format: 'json', autocorrect: '1' })}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
const recKey = (t) => `${(t.title || '').toLowerCase()}|${(t.artist || '').toLowerCase()}`;
async function recommend(seed, n = 12, avoid = []) {
  const seen = new Set(avoid.map(recKey));
  const out = [];
  const add = (title, artist) => { const t = { title, artist }; const k = recKey(t); if (title && !seen.has(k)) { seen.add(k); out.push(t); } };
  if (seed?.title) {
    const sim = await lfm({ method: 'track.getsimilar', track: seed.title, artist: seed.artist || '', limit: '40' });
    const list = sim?.similartracks?.track || [];
    // 맨 위 몇 곡은 너무 비슷한 가수 위주라 살짝 섞기
    list.sort(() => Math.random() - 0.5).forEach((x) => add(x.name, x.artist?.name));
  }
  if (out.length < n && seed?.artist) {
    const arts = (await lfm({ method: 'artist.getsimilar', artist: seed.artist, limit: '8' }))?.similarartists?.artist || [];
    const names = [seed.artist, ...arts.map((a) => a.name)].slice(0, 6);
    const tops = await Promise.all(names.map((a) => lfm({ method: 'artist.gettoptracks', artist: a, limit: '4' })));
    tops.forEach((r) => (r?.toptracks?.track || []).sort(() => Math.random() - 0.5).slice(0, 3).forEach((x) => add(x.name, x.artist?.name)));
  }
  if (out.length < 3 && seed?.artist) { // 예비: 같은 가수의 다른 곡
    try { (await api(`/api/music/search?q=${encodeURIComponent(seed.artist)}`)).forEach((x) => add(x.title, x.artist)); } catch {}
  }
  const res = out.slice(0, n);
  coverize(res.slice(0, 5)); // 다음에 나올 몇 곡은 앨범 그림을 미리
  return res;
}
// 추천 곡의 앨범 그림·미리듣기를 뒤에서 채우기 (다 채우면 한 번만 다시 그리기)
async function coverize(list) {
  await Promise.all(list.map(async (t) => {
    if (t.cover) return;
    try { const m = await api(`/api/music/lookup?${new URLSearchParams({ title: t.title, artist: t.artist || '' })}`); t.cover = m.cover || null; t.preview ||= m.preview; t.link ||= m.url; } catch {}
  }));
  if (list.some((t) => t.cover)) { redraw(); pbState(); }
}
// 추천의 씨앗: 고른 곡 → 없으면 많이 들은 곡 → 없으면 최애 이름
function recSeed() {
  const W = Recap.merged(R, S);
  if (W.song?.title) return { title: W.song.title, artist: W.song.sub };
  const top = (R.playlist || []).filter((x) => x.n);
  if (top.length) { const t = top[Math.floor(Math.random() * Math.min(5, top.length))]; return { title: t.title, artist: t.artist }; }
  const fav = favorites[0]?.name || favMembers()[0]?.name;
  return fav ? { title: '', artist: fav } : { title: '', artist: 'fromis_9' };
}
let radioBusy = false;
// 유튜브 곡 등이 끝난 뒤 비슷한 곡으로 이어서
async function startRadioAfter(seed) {
  const recs = await recommend(seed, 12);
  if (recs.length) playAt(recs, 0, 'ai');
}
// seed 곡을 먼저 틀고(있으면), 뒤에 추천 곡을 이어 붙여요
async function startRadio(seed) {
  const tgt = soundTarget();
  if (tgt) return void window.fandomDesktop.sendAction(tgt, { fn: 'startRadio', args: [seed ? JSON.parse(JSON.stringify(seed)) : null] });
  Q.on = false;
  seed ||= recSeed();
  if (seed.youtube) return ytPlay(seed);
  if (seed.title) {
    const recP = recommend(seed, 12, [seed]); // 고른 곡이 나오는 동안 뒤에 이어질 곡 찾기
    await playAt([{ title: seed.title, artist: seed.artist, cover: seed.cover || null, preview: seed.preview || null, link: seed.link || null }], 0, 'ai');
    const recs = await recP;
    if (P.from === 'ai' && P.now?.title === seed.title) { P.list = [...P.list, ...recs]; redraw(); pbState(); }
    else if (!P.now && recs.length) playAt(recs, 0, 'ai'); // 고른 곡 미리듣기가 없으면 추천부터
    return;
  }
  toast('비슷한 곡을 찾고 있어요');
  const recs = await recommend(seed, 12);
  if (!recs.length) return toast('이어서 들을 곡을 찾지 못했어요. 노래를 하나 골라 주세요');
  playAt(recs, 0, 'ai');
}
async function fillRadio(seed) {
  if (radioBusy) return;
  radioBusy = true;
  try {
    const recs = await recommend(seed || P.now || P.ext, 12, P.list);
    if (P.from === 'ai' && recs.length) {
      if (P.i > 30) { P.list = P.list.slice(P.i - 5); P.i = 5; } // 오래 들어도 목록이 너무 길어지지 않게
      P.list = [...P.list, ...recs]; redraw(); pbState();
    }
  } finally { radioBusy = false; }
}

// ───────────── 지금 재생목록 · 다음 곡 (구별해서 보여 주고, 빼기) ─────────────
const FROM_LABEL = { top: '많이 들은 곡', song: '선택한 곡', album: '앨범', ai: '비슷한 곡 자동 재생', queue: '재생목록' };
function queueLabel() {
  if (queueIndexNow() >= 0) return `재생목록 · ${plById(Q.pid)?.name || ''}`;
  if (ctxOn()) return FROM_LABEL[P.from] || '재생 중';
  if (YTP.track) return 'YouTube';
  if (EXT) return EXT.source?.startsWith('spotify') ? 'Spotify' : '다른 앱';
  return null;
}
// 다음에 나올 곡들 (순서 그대로): 담은 곡 → 지금 목록의 나머지
function upcoming() {
  const out = UPNEXT.map((t, k) => ({ t, key: `u${k}`, kind: 'up' }));
  const qi = queueIndexNow();
  if (qi >= 0) {
    const pl = playlist(Q.pid);
    for (let s = 1; s < pl.length; s++) { const j = (qi + s) % pl.length; out.push({ t: pl[j], key: `q${j}`, kind: 'pl' }); }
  } else if (ctxOn() && P.from === 'ai') { // 추천은 돌아가지 않고 앞으로만
    for (let j = P.i + 1; j < P.list.length; j++) out.push({ t: P.list[j], key: `p${j}`, kind: 'ctx' });
  } else if (ctxOn() && P.list.length > 1) {
    for (let s = 1; s < P.list.length; s++) { const j = (P.i + s) % P.list.length; out.push({ t: P.list[j], key: `p${j}`, kind: 'ctx' }); }
  }
  return out.slice(0, 30);
}
function queueInfo() {
  if (!localNow()) { const r = remoteNow(); if (r?.queue) return r.queue; }
  const items = upcoming().map(({ t, key, kind }) => ({ title: t.title, artist: t.artist || '', cover: t.cover || null, key, kind }));
  return { label: queueLabel(), items, ctx: ctxOn(), engine: ctxOn() ? P.engine : null, waiting: !localNow() && !!EXT && UPNEXT.length > 0 };
}
// key = "u0|제목" 처럼 제목까지 맞는지 확인 (다른 창에서 누르는 사이에 목록이 바뀌어도 엉뚱한 곡을 빼지 않게)
function findQueueItem(key) {
  const [k, ...rest] = String(key).split('|');
  const title = rest.join('|');
  const it = upcoming().find((x) => x.key === k);
  return it && it.t.title === title ? it : null;
}
function queueRemove(key) {
  const it = findQueueItem(key);
  if (!it) return redraw();
  const j = Number(it.key.slice(1));
  if (it.kind === 'up') UPNEXT.splice(j, 1);
  else if (it.kind === 'pl') { playlist(Q.pid).splice(j, 1); if (j < Q.i) Q.i--; saveSettings(); }
  else { P.list = P.list.slice(); P.list.splice(j, 1); if (j < P.i) P.i--; }
  toast(it.kind === 'pl' ? `'${plById(Q.pid)?.name}'에서 뺐어요` : '대기열에서 뺐어요');
  redraw(); pbState(true);
}
function queuePlay(key) {
  const it = findQueueItem(key);
  if (!it) return redraw();
  const j = Number(it.key.slice(1));
  if (it.kind === 'up') { const [t] = UPNEXT.splice(j, 1); UPNEXT.unshift(t); return playUpNext(); }
  if (it.kind === 'pl') return playQueueAt(j, Q.pid);
  return playAt(P.list, j, P.from);
}

// 들은 기록 남기기 → '많이 들은 아티스트'·기록 수 업데이트
let statTimer;
async function logPlay(t) {
  if (!t?.title) return;
  // 같은 곡을 여러 창(바탕화면·꾸미기·메인)이 동시에 세지 않게: 1분 안의 같은 곡은 한 번만
  const key = `${t.title}|${t.artist || ''}`;
  try {
    const last = JSON.parse(localStorage.getItem('last-play') || '{}');
    if (last.key === key && Date.now() - last.at < 60e3) return;
    localStorage.setItem('last-play', JSON.stringify({ key, at: Date.now() }));
  } catch {}
  const fd = new FormData();
  fd.set('kind', 'music'); fd.set('title', t.title);
  if (t.artist) fd.set('artist', t.artist);
  fd.set('occurred_at', new Date().toISOString());
  try { await api('/api/activities', { method: 'POST', body: fd }); } catch { return; }
  clearTimeout(statTimer);
  statTimer = setTimeout(async () => {
    try { const fresh = await api(`/api/recap?year=${recapYear}`); R = { ...fresh, settings: S }; redraw(); } catch {}
  }, 1500);
}

function editPlaylist(pid) {
  const p = (pid && plById(pid)) || activePl();
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  const draw = () => {
    const pl = p.tracks;
    box.innerHTML = `<div class="song-list">${pl.length ? pl.map((t, i) => `<div class="pl-edit-row"><span class="sl-cover" style="${t.cover ? `background-image:url('${esc(t.cover)}')` : ''}">${t.cover ? '' : '♪'}</span>
        <span class="sl-body"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}${t.plays ? ` · ${t.plays}번 재생` : ''}${t.youtube ? ' · 유튜브 전곡' : ''}</small></span>
        <button data-up="${i}" aria-label="위로" ${i ? '' : 'disabled'}>▲</button><button data-del="${i}" aria-label="빼기">✕</button></div>`).join('') : '<p class="hint">아직 담은 노래가 없어요</p>'}</div>
      <button class="btn" data-add>＋ 노래 추가</button>`;
    $$('[data-up]', box).forEach((b) => b.onclick = () => { const i = Number(b.dataset.up); pl.splice(i - 1, 0, pl.splice(i, 1)[0]); saveSettings(); redraw(); draw(); });
    $$('[data-del]', box).forEach((b) => b.onclick = () => { const k = Number(b.dataset.del); pl.splice(k, 1); if (Q.on && Q.pid === p.id && k < Q.i) Q.i--; saveSettings(); redraw(); draw(); });
    $('[data-add]', box).onclick = () => { closeSheet(); setTimeout(() => openSongChooser('', { mode: 'add', pid: p.id }), 120); };
  };
  draw();
  openSheet(p.name, box);
}
// 내 재생목록들: 고르기·재생·이름 바꾸기·지우기·새로 만들기
function openPlaylists() {
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  const draw = () => {
    const pls = playlists(), act = activePl().id;
    box.innerHTML = `<div class="pls">${pls.map((p) => {
      const cvs = [...new Set(p.tracks.map((t) => t.cover).filter(Boolean))].slice(0, 4);
      const art = cvs.length >= 4 ? `<span class="pls-art grid">${cvs.map((c) => `<i style="background-image:url('${esc(c)}')"></i>`).join('')}</span>`
        : `<span class="pls-art" style="${cvs[0] ? `background-image:url('${esc(cvs[0])}')` : ''}">${cvs[0] ? '' : '♪'}</span>`;
      const on = Q.on && Q.pid === p.id && queueIndexNow() >= 0;
      return `<div class="pls-row ${p.id === act ? 'on' : ''}">
        <button type="button" class="pls-main" data-sel="${esc(p.id)}">${art}
          <span class="sl-body"><b class="${on ? 'now' : ''}">${esc(p.name)}</b><small>재생목록 · ${p.tracks.length}곡${on ? ' · 재생 중' : ''}</small></span></button>
        <button type="button" class="pls-play" data-play="${esc(p.id)}" title="재생" ${p.tracks.length ? '' : 'disabled'}>${ROW_ICO.play}</button>
        <button type="button" class="pls-more" data-more="${esc(p.id)}" title="더 보기">⋯</button>
        <div class="pls-acts hidden" data-acts="${esc(p.id)}">
          <button type="button" data-edit="${esc(p.id)}">곡 편집</button><button type="button" data-ren="${esc(p.id)}">이름 바꾸기</button>
          <button type="button" class="warn" data-rm="${esc(p.id)}" ${pls.length > 1 ? '' : 'disabled'}>삭제</button></div></div>`;
    }).join('')}</div>
      <div class="copy-row"><input data-name placeholder="새 재생목록 이름" maxlength="24"><button class="btn small" data-new>만들기</button></div>
      <button class="btn ghost" data-radio>비슷한 곡 자동 재생</button>
      <p class="hint" style="margin:0;text-align:center">재생목록을 고르지 않고 재생하면, 들은 곡과 비슷한 곡이 이어서 나와요.</p>`;
    $$('[data-more]', box).forEach((b) => b.onclick = () => $(`[data-acts="${b.dataset.more}"]`, box).classList.toggle('hidden'));
    $$('[data-sel]', box).forEach((b) => b.onclick = () => { S.activePl = b.dataset.sel; S.musicTab = 'pl'; saveSettings(); redraw(); draw(); });
    $$('[data-play]', box).forEach((b) => b.onclick = () => { S.activePl = b.dataset.play; S.musicTab = 'pl'; saveSettings(); redraw(); closeSheet(); handleAct('pl-play', `${b.dataset.play}:0`); });
    $$('[data-edit]', box).forEach((b) => b.onclick = () => { closeSheet(); setTimeout(() => editPlaylist(b.dataset.edit), 120); });
    $$('[data-ren]', box).forEach((b) => b.onclick = () => {
      const p = plById(b.dataset.ren), row = b.closest('.pls-row');
      row.innerHTML = `<div class="copy-row" style="width:100%"><input data-rn maxlength="24" value="${esc(p.name)}"><button type="button" class="btn small" data-ok>저장</button></div>`;
      const inp = $('[data-rn]', row); inp.focus(); inp.select();
      const ok = () => { if (inp.value.trim()) { p.name = inp.value.trim().slice(0, 24); saveSettings(); redraw(); } draw(); };
      $('[data-ok]', row).onclick = ok; inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') draw(); };
    });
    $$('[data-rm]', box).forEach((b) => b.onclick = () => {
      const p = plById(b.dataset.rm);
      if (!p || playlists().length < 2) return;
      if (b.dataset.sure !== '1' && p.tracks.length) { b.dataset.sure = '1'; b.textContent = `${p.tracks.length}곡이 들어 있어요. 한 번 더 누르면 삭제`; return; } // 한 번 더 누르면 지워요
      S.playlists = playlists().filter((x) => x !== p);
      if (Q.pid === p.id) Q.on = false;
      if (S.activePl === p.id) S.activePl = S.playlists[0].id;
      saveSettings(); redraw(); draw();
    });
    const mk = () => { const inp = $('[data-name]', box); newPlaylist(inp.value); toast('재생목록을 만들었어요'); draw(); };
    $('[data-new]', box).onclick = mk;
    $('[data-name]', box).onkeydown = (e) => { if (e.key === 'Enter') mk(); };
    $('[data-radio]', box).onclick = () => { closeSheet(); pauseOtherApp(); startRadio(null); };
  };
  draw();
  openSheet('내 라이브러리', box);
}

// ═════════════ 내 폴더 (노트북 앱에서 누르면 폴더가 열려요) ═════════════
let DESK_FOLDERS = [];
const FOLDERS_OK = () => !!window.fandomDesktop?.openFolder;
const folderList = () => (S.folders?.length ? S.folders : DESK_FOLDERS);
async function loadDeskFolders() { if (FOLDERS_OK()) { try { DESK_FOLDERS = await window.fandomDesktop.folders(); } catch {} } }
async function openFolderAt(i) {
  if (!FOLDERS_OK()) return toast('노트북 앱에서 누르면 폴더가 열려요 (설정 → 노트북 앱)');
  const f = folderList()[i];
  const r = await window.fandomDesktop.openFolder(f.path);
  if (!r?.ok) return toast(r?.error || '폴더를 열지 못했어요');
  if (typeof IS_OVERLAY !== 'undefined' && IS_OVERLAY) window.fandomDesktop.hideOverlay(); // 폴더가 보이게 바탕화면 꾸미기 창은 닫기
}
async function addFolder() {
  if (!FOLDERS_OK()) return toast('노트북 앱에서 폴더를 추가할 수 있어요');
  const f = await window.fandomDesktop.pickFolder();
  if (!f) return;
  S.folders = [...folderList().filter((x) => x.path !== f.path), f];
  saveSettings(); redraw();
  toast(`'${f.name}' 폴더를 추가했어요`);
}
function editFolders() {
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  const draw = () => {
    const list = folderList();
    box.innerHTML = FOLDERS_OK() ? `<div class="song-list">${list.map((f, i) => `<div class="pl-edit-row"><span class="sl-cover" style="display:grid;place-items:center;font-size:22px;background:none">📁</span>
        <span class="sl-body"><b>${esc(f.name)}</b><small>${esc(f.path)}</small></span><button data-open="${i}">열기</button><button data-del="${i}" aria-label="빼기">✕</button></div>`).join('')}</div>
      <button class="btn" data-add>＋ 폴더 추가</button><button class="btn ghost" data-reset>기본 폴더로 되돌리기</button>`
      : `<p class="hint" style="margin:0">폴더 열기는 <b>노트북 앱</b>에서 쓸 수 있어요. 웹사이트는 보안 때문에 내 컴퓨터 폴더를 열 수 없어요.</p>
         <a class="btn" href="${esc((/Windows/.test(UA) ? window.FANDOM_CONFIG.desktopDownload?.windows : window.FANDOM_CONFIG.desktopDownload?.mac) || '#')}">노트북 앱 받기</a>`;
    $$('[data-open]', box).forEach((b) => b.onclick = () => openFolderAt(Number(b.dataset.open)));
    $$('[data-del]', box).forEach((b) => b.onclick = () => { S.folders = folderList().filter((_, i) => i !== Number(b.dataset.del)); saveSettings(); redraw(); draw(); });
    $('[data-add]', box)?.addEventListener('click', async () => { await addFolder(); draw(); });
    $('[data-reset]', box)?.addEventListener('click', () => { delete S.folders; saveSettings(); redraw(); draw(); });
  };
  draw();
  openSheet('📁 내 폴더', box);
}

// ───────────── '올해의 노래' 고르기 (+ 버튼) ─────────────
function setSongFromTrack(t, { toMusic = true } = {}) {
  S.w.song = { title: t.title, sub: t.artist, cover: t.cover || null, preview: t.preview || null, link: t.link || null, youtube: t.youtube || null, photo: 0 };
  S.theme = { src: 'song', style: 'art' }; // 배경은 그 노래 커버를 흐리게
  delete S.wall;
  saveSettings(); redraw();
  toast(`'${t.title}'(으)로 바꿨어요 🎵`);
}
const SEARCH_ICO = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
const ROW_ICO = {
  add: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 5v6M5 8h6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3v10a.5.5 0 0 0 .77.42l7.6-5a.5.5 0 0 0 0-.84l-7.6-5A.5.5 0 0 0 5 3z" fill="currentColor"/></svg>',
};
const songRow = (t, i, mode) => `<button data-i="${i}"><span class="sl-cover" style="${t.cover ? `background-image:url('${esc(t.cover)}')` : ''}">${t.cover ? '' : '♪'}</span>
  <span class="sl-body"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}${t.n ? ` · ${t.n}번 들음` : t.album ? ` · ${esc(t.album)}` : ''}</small></span><span class="sl-pick" title="${mode === 'add' ? '추가' : '재생'}">${mode === 'add' ? ROW_ICO.add : typeof mode === 'string' ? ROW_ICO.play : '선택'}</span></button>`;

// 고른 곡: '올해의 노래'로 하고 바로 재생, 또는 플레이리스트에 담기
function picked(t, mode, pid) {
  if (mode === 'add') return addToPlaylist(t, pid);
  if (mode === 'song') setSongFromTrack(t);
  if (toWall()) { // 살아있는 바탕화면이 켜져 있으면 소리는 바탕화면 창 한 곳에서만
    window.fandomDesktop.sendAction(soundTarget(), { fn: mode === 'next' ? 'queueNext' : 'startTrack', args: [JSON.parse(JSON.stringify(t))] });
    if (IS_OVERLAY) { closeSheet(); window.fandomDesktop.hideOverlay(); }
    return;
  }
  if (mode === 'next') return queueNext(t);
  startTrack(t);
}
function openSongChooser(query = '', { mode = 'song', pid = null } = {}) {
  if (mode === 'next') mode = 'add'; // 예전 '다음 곡으로 담기' → 재생목록에 담기
  let target = (pid && plById(pid)?.id) || activePl().id;
  const nowT = currentNow(); // 지금 나오는 곡 (Spotify·유튜브·미리듣기)
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  const connected = me.integrations.spotify || me.integrations.lastfm;
  const recent = (R?.playlist || []).slice(0, 6);
  box.className = 'sp-sheet';
  box.innerHTML = `
    <label class="sp-search">${SEARCH_ICO}<input type="search" placeholder="노래, 가수 검색" value="${esc(query)}" enterkeyhint="search" autocomplete="off"><button type="button" class="sp-go" data-search>검색</button></label>
    ${mode === 'add' ? `<div class="sp-sec"><h4>추가할 재생목록</h4><div class="pl-pick-row" data-pltarget></div></div>` : ''}
    ${nowT?.title ? `<div class="sp-sec"><h4>지금 재생 중</h4><div class="song-list" data-list="now">${songRow(nowT, 0, mode)}</div></div>` : ''}
    <div class="song-list" data-list="search"></div>
    ${recent.length ? `<div class="sp-sec" data-recent><h4>자주 들은 곡</h4><div class="song-list" data-list="recent">${recent.map((t, i) => songRow(t, i, mode)).join('')}</div></div>` : ''}
    <details class="sp-more"><summary>다른 곳에서 가져오기</summary>
      <div class="sp-more-in">
        <div class="site-row">${MUSIC_SITES.map(([n, u, c], i) => `<button data-site="${i}" style="--c:${c}">${n}</button>`).join('')}</div>
        <p class="hint" style="margin:0">사이트에서 노래의 <b>공유 → 링크 복사</b>를 누른 뒤 아래에 붙여 넣으세요.</p>
        <div class="copy-row"><input data-link placeholder="유튜브·멜론·Spotify 링크" inputmode="url"><button class="btn small" data-paste>붙여넣기</button></div>
        <button class="btn spotify" data-app>Spotify에서 틀고 돌아오기</button>
        <p class="hint" style="margin:0">${window.fandomDesktop ? 'Spotify 앱에서 노래를 틀면 바로 알아채요.' : connected ? 'Spotify에서 노래를 틀고 돌아오면 그 노래로 바뀌어요.' : '설정에서 Last.fm을 연결하면 Spotify에서 튼 노래를 알아채요.'}</p>
        ${mode === 'song' ? '<button class="btn ghost" data-edit>올해의 노래 글자·사진 바꾸기</button>' : ''}
      </div></details>`;
  let results = [];
  const bind = (name, list) => $$(`[data-list=${name}] button`, box).forEach((b) => b.onclick = () => {
    const t = list[b.dataset.i]; closeSheet();
    if (name === 'now' && mode === 'song') return setSongFromTrack(t); // 이미 나오는 곡은 그대로
    picked(t, mode, target);
  });
  bind('now', [nowT]); bind('recent', recent);
  let searchNo = 0;
  const search = async () => {
    const q = $('input[type=search]', box).value.trim();
    const out = $('[data-list=search]', box);
    $('[data-recent]', box)?.classList.toggle('hidden', !!q);
    if (!q) { out.innerHTML = ''; return; }
    const no = ++searchNo;
    out.innerHTML = '<p class="hint">찾는 중…</p>';
    let r = [];
    try { r = await api(`/api/music/search?q=${encodeURIComponent(q)}`); } catch {}
    if (no !== searchNo) return; // 더 최근 검색이 있으면 버리기
    results = r;
    out.innerHTML = results.length ? `<h4 class="sp-h">검색 결과</h4>${results.map((t, i) => songRow(t, i, mode)).join('')}` : '<p class="hint">검색 결과가 없어요. 다른 이름으로 찾아보세요.</p>';
    bind('search', results);
  };
  let typeTimer;
  $('input[type=search]', box).oninput = () => { clearTimeout(typeTimer); typeTimer = setTimeout(search, 400); }; // 치는 대로 찾기
  $('[data-search]', box).onclick = search;
  const linkIn = $('[data-link]', box);
  linkIn.onchange = () => linkIn.value.trim() && resolveAndPick(linkIn.value.trim(), { mode });
  linkIn.onkeydown = (e) => { if (e.key === 'Enter' && linkIn.value.trim()) resolveAndPick(linkIn.value.trim(), { mode }); };
  $('[data-paste]', box).onclick = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt.trim()) return toast('복사한 링크가 없어요');
      linkIn.value = txt.trim();
      resolveAndPick(txt.trim(), { mode });
    } catch { linkIn.focus(); toast('입력칸을 길게 눌러 붙여넣기 해 주세요'); }
  };
  $$('[data-site]', box).forEach((b) => b.onclick = () => {
    sessionStorage.setItem('pick-link', String(Date.now()));
    window.open(MUSIC_SITES[b.dataset.site][1], '_blank');
  });
  $('input[type=search]', box).onkeydown = (e) => { if (e.key === 'Enter') search(); };
  $('[data-edit]', box)?.addEventListener('click', () => { closeSheet(); setTimeout(() => editWidget('song'), 120); });
  $('[data-app]', box).onclick = () => {
    if (!connected && !window.fandomDesktop) { closeSheet(); return go('settings'); }
    sessionStorage.setItem('pick-mode', mode);
    sessionStorage.setItem('pick-song', String(Date.now()));
    toast('음악 앱에서 노래를 틀고 돌아오세요');
    window.open('https://open.spotify.com/', '_blank');
  };
  // 담을 재생목록 칩 (＋ 새 재생목록)
  const tbox = $('[data-pltarget]', box);
  const drawTargets = () => {
    if (!tbox) return;
    tbox.innerHTML = playlists().map((p) => `<button type="button" class="${p.id === target ? 'on' : ''}" data-t="${esc(p.id)}">${esc(p.name)}</button>`).join('') + '<button type="button" class="ghost" data-new>새 재생목록</button>';
    $$('[data-t]', tbox).forEach((b) => b.onclick = () => { target = b.dataset.t; drawTargets(); });
    $('[data-new]', tbox).onclick = () => {
      tbox.innerHTML = `<div class="copy-row" style="width:100%"><input data-nn maxlength="24" placeholder="새 재생목록 이름" value="재생목록 ${playlists().length + 1}"><button type="button" class="btn small" data-ok>만들기</button></div>`;
      const inp = $('[data-nn]', tbox); inp.focus(); inp.select();
      const ok = () => { target = newPlaylist(inp.value).id; drawTargets(); };
      $('[data-ok]', tbox).onclick = ok; inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
    };
  };
  drawTargets();
  openSheet(mode === 'add' ? '재생목록에 추가' : '검색', box);
  if (query) search();
  else setTimeout(() => $('input[type=search]', box)?.focus(), 150);
}
// 음악 앱에 다녀오면: 그 사이 튼 노래로 바꾸기
let lastClip = '';
async function backFromMusicApp() {
  if (document.visibilityState !== 'visible') return;
  const tl = Number(sessionStorage.getItem('pick-link') || 0);
  if (tl && Date.now() - tl < 15 * 60e3) {
    // 음악 사이트에서 '링크 복사'를 하고 돌아왔다면 바로 그 노래로 (브라우저가 허용할 때)
    try {
      const txt = (await navigator.clipboard.readText()).trim();
      if (txt && txt !== lastClip && /https?:\/\//.test(txt)) {
        lastClip = txt;
        sessionStorage.removeItem('pick-link');
        if (await resolveAndPick(txt, { quiet: true })) return;
      }
    } catch {}
  }
  const t = Number(sessionStorage.getItem('pick-song') || 0);
  const now = await pollNow();
  if (t && Date.now() - t < 15 * 60e3 && now) {
    sessionStorage.removeItem('pick-song');
    closeSheet();
    picked(now, sessionStorage.getItem('pick-mode') || 'song');
  }
}
document.addEventListener('visibilitychange', backFromMusicApp);
addEventListener('focus', backFromMusicApp);

// 안드로이드: 음악 앱에서 '공유' → 덕질로그를 고르면 그 노래로
async function handleShare() {
  const q = new URLSearchParams(location.search);
  if (!q.has('share_text') && !q.has('share_title') && !q.has('share_url')) return;
  history.replaceState(null, '', location.pathname + '#recap');
  const raw = [q.get('share_title'), q.get('share_text'), q.get('share_url')].filter(Boolean).join(' ');
  const got = await resolveAndPick(raw, { quiet: true });
  if (got) return;
  let query = raw.replace(/https?:\/\/\S+/g, '').replace(/\[[^\]]*\]|【[^】]*】|#\S+/g, '').replace(/(Spotify|YouTube Music|멜론|Melon|지니|FLO|에서 들어보세요|공유)/gi, '').replace(/\s+/g, ' ').trim();
  const link = q.get('share_url') || (raw.match(/https?:\/\/\S+/) || [])[0];
  if (!query && link && /open\.spotify\.com\/track/.test(link)) {
    try { query = (await (await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(link)}`)).json()).title || ''; } catch {}
  }
  setTimeout(() => openSongChooser(query), 400);
}

// ═════════════ 바탕화면 모드 (화면 자체가 살아있는 배경화면) ═════════════
// 화면 비율에 맞는 배치를 고르고, 진짜 상태바·독 자리는 비워 둠
function liveLayout() {
  const w = innerWidth, h = innerHeight;
  if (w / h > 1.15) return 'mac';
  return w < 600 ? 'iphone' : 'ipad';
}
function drawLive() {
  if (!R) return;
  const dev = liveLayout();
  const [w, h] = Recap.DEVICES[dev].size;
  const { el, theme: wall, music } = renderScreen(dev, { live: true });
  $('#view-live').classList.toggle('np', !!music);
  const stage = $('#live-stage');
  stage.innerHTML = '';
  stage.append(el);
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.style.transform = `translate(-50%, -50%) scale(${Math.min(innerWidth / w, innerHeight / h)})`;
  $('#view-live').style.background = wall.wall;
  $('#view-live').classList.toggle('dark', !!wall.dark);
  updateProgress();
}

// 노래 고르기: 고르면 바로 재생되고 바탕화면에 '지금 재생 중'으로 떠요
function openSongPicker() {
  const list = songList();
  if (!list.length) {
    return openSheet('노래 고르기', `<p class="hint" style="margin:0">아직 들은 노래 기록이 없어요. 설정에서 음악 앱을 연결해 주세요.</p>
      <button class="btn" onclick="closeSheet();go('settings')">음악 앱 연결하러 가기</button>`);
  }
  const box = document.createElement('div');
  box.className = 'song-list';
  box.innerHTML = list.map((t, i) => `<button data-i="${i}" class="${P.now?.title === t.title ? 'on' : ''}">
      <span class="sl-cover" style="${t.cover ? `background-image:url('${esc(t.cover)}')` : ''}">${t.cover ? '' : '♪'}</span>
      <span class="sl-body"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}${t.n ? ` · ${t.n}번 들음` : ''}</small></span>
      <span class="sl-play">${P.now?.title === t.title && P.playing ? '❚❚' : '▶'}</span></button>`).join('');
  $$('button', box).forEach((b) => b.onclick = () => {
    const i = Number(b.dataset.i);
    if (P.now?.title === list[i].title) toggle(); else playAt(list, i, 'song');
    closeSheet();
  });
  openSheet('🎵 어떤 노래를 틀까요?', box);
}

// 바탕화면 모드 메뉴
$('#live-menu').onclick = (e) => {
  e.stopPropagation();
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  const srcs = themeSources();
  const src = S.theme?.src || srcs[0];
  const a = src && themeCache.get(Recap.imgUrl(Recap.merged(R, S)[src]));
  const tiles = [
    ...(a ? Object.entries(buildThemes(a)).map(([k, t]) => ({ on: S.theme?.style === k && S.theme?.src === src, bg: t.wall, label: THEME_STYLE[k], set: () => { S.theme = { src, style: k }; } })) : []),
    ...Recap.WALLS.map((w, i) => ({ on: !S.theme && (S.wall ?? 0) === i, bg: w[0], label: '', set: () => { S.theme = null; S.wall = i; } })),
  ];
  box.innerHTML = `
    <button class="btn" data-m="song">🎵 노래 고르기</button>
    <div class="field"><span>배경 바꾸기 ${a ? '(앞의 3개는 노래·사진 색에 맞춘 추천)' : ''}</span>
      <div class="live-tiles">${tiles.map((t, i) => `<button data-t="${i}" class="${t.on ? 'on' : ''}" style="background:${t.bg.replace(/"/g, "'")}" title="${t.label}"></button>`).join('')}</div></div>
    <button class="btn" data-m="apply">📲 이 화면을 내 기기 배경화면으로</button>
    ${document.fullscreenEnabled ? '<button class="btn ghost" data-m="full">⛶ 전체 화면으로 보기</button>' : ''}
    <button class="btn ghost" data-m="edit">✏️ 위젯 꾸미기 · 기록 관리</button>`;
  $$('[data-t]', box).forEach((b) => b.onclick = () => { tiles[b.dataset.t].set(); drawLive(); saveSettings(); $$('[data-t]', box).forEach((x) => x.classList.toggle('on', x === b)); });
  $('[data-m=song]', box).onclick = () => { closeSheet(); setTimeout(openSongPicker, 250); };
  $('[data-m=apply]', box).onclick = () => { closeSheet(); setTimeout(applyWallpaper, 250); };
  $('[data-m=edit]', box).onclick = () => { closeSheet(); go('recap'); };
  $('[data-m=full]', box)?.addEventListener('click', () => { closeSheet(); document.documentElement.requestFullscreen?.().catch(() => {}); });
  openSheet('바탕화면', box);
};
$('#live-btn').onclick = () => go('live');

// 내 기기의 진짜 배경화면으로 적용
function applyWallpaper() {
  const liveUrl = `${location.origin}${location.pathname}#live`;
  const run = async (btn) => {
    btn.disabled = true; btn.textContent = '만드는 중…';
    try {
      await exportImage(false, { dev: DETECTED, withPlayer: true });
      if (!(IS_IOS || IS_ANDROID)) toast('다운로드 폴더에 저장했어요');
    } catch { toast('만들기에 실패했어요'); } finally { btn.disabled = false; btn.textContent = '지금 화면을 배경화면으로 만들기'; }
  };
  if (DESKTOP) return desktopSetupSheet();
  let html, title;
  if (IS_IOS) {
    title = IS_IPAD ? 'iPad 배경화면으로 적용' : 'iPhone 배경화면으로 적용';
    html = `<p class="hint" style="margin:0">아이폰·아이패드는 앱이 배경화면을 직접 바꾸는 걸 허용하지 않아서, <b>단축어</b>를 한 번 만들어 두면 다음부터 버튼 → 단축어 한 번으로 바뀌어요.</p>
      <details class="more" open><summary><b>처음 한 번만: 단축어 만들기 (1분)</b></summary><ol class="steps" style="margin-top:10px">
        <li><span><b>단축어</b> 앱 → 오른쪽 위 <b>＋</b></span></li>
        <li><span><b>동작 추가</b> → 검색창에 <b>배경화면</b> → <b>배경화면 사진 설정</b> (iOS 버전에 따라 '배경화면 설정')</span></li>
        <li><span>사진 칸을 눌러 <b>단축어 입력</b>을 고르고, <b>미리보기 표시</b>는 꺼요</span></li>
        <li><span>아래 <b>ⓘ</b>에서 <b>공유 시트에 표시</b>를 켜고, 이름을 <b>덕질 배경</b>으로 저장</span></li></ol></details>
      <ol class="steps"><li><span>아래 버튼을 누르면 공유 창이 떠요</span></li><li><span>목록에서 <b>덕질 배경</b>을 누르면 끝! (노래를 바꿀 때마다 다시 누르면 돼요)</span></li></ol>`;
  } else if (IS_ANDROID) {
    title = IS_ANDROID_TAB ? '갤럭시 탭 배경화면으로 적용' : '안드로이드 배경화면으로 적용';
    html = `<ol class="steps"><li><span>아래 버튼을 누르고 <b>저장</b>(또는 갤러리)을 골라요</span></li>
      <li><span><b>갤러리</b>에서 이미지를 열고 <b>⋮</b> → <b>배경화면으로 설정</b></span></li><li><span><b>홈 화면</b>을 고르면 끝!</span></li></ol>
      <p class="hint" style="margin:0">💡 홈 화면에 설치한 덕질로그 앱을 열면 이 화면이 바로 떠요. 노래를 고르고 들으면서 쓰기 좋아요.</p>`;
  } else {
    const isWin = /Windows/.test(UA);
    title = '노트북 바탕화면으로 적용';
    const dl = window.FANDOM_CONFIG.desktopDownload || {};
    html = `<div class="banner" style="margin:0;border-color:#dbe6fb;flex-direction:column;align-items:stretch"><div><b>💻 덕질로그 노트북 앱을 설치하세요</b>
        <p>웹사이트는 보안 때문에 바탕화면을 직접 바꿀 수 없어요. 앱을 한 번 설치하면 <b>완료</b> 버튼 한 번으로 바탕화면이 바뀌고, 이후 노래·사진을 바꾸면 자동으로 업데이트돼요.</p></div>
        <a class="btn" href="${esc(isWin ? dl.windows : dl.mac)}">${isWin ? 'Windows용 설치 파일 받기 (.exe)' : 'Mac용 앱 받기 (.dmg)'}</a>
        <p style="margin:0">${isWin ? '설치할 때 "PC 보호" 창이 뜨면 <b>추가 정보 → 실행</b>' : '처음 열 때 막히면 <b>시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기</b>'}</p></div>
      <details class="more"><summary>프로그램 없이: 배경화면 앱으로 살아있는 바탕화면 만들기</summary><div style="display:grid;gap:12px;margin-top:10px">
      <p class="hint" style="margin:0">컴퓨터는 이 화면을 <b>움직이는 배경화면</b>으로 그대로 깔 수 있어요. 바탕화면에서 바로 노래를 고르고, 지금 나오는 노래가 바탕화면에 떠요.</p>
      <div class="field"><span>바탕화면 주소</span><div class="copy-row"><input readonly value="${esc(liveUrl)}"><button class="btn small" data-copy>복사</button></div></div>
      ${isWin ? `<ol class="steps"><li><span>Microsoft Store에서 무료 앱 <b>Lively Wallpaper</b>를 설치해요</span></li>
        <li><span>Lively 열기 → <b>＋ (배경화면 추가)</b> → 위 주소를 붙여 넣고 <b>→</b></span></li>
        <li><span>추가된 배경을 눌러 <b>바탕화면으로 설정</b></span></li>
        <li><span>소리가 안 나면 Lively <b>설정 → 오디오</b>에서 배경화면 소리를 켜요</span></li></ol>`
      : `<ol class="steps"><li><span>App Store에서 무료 앱 <b>Plash</b>를 설치해요</span></li>
        <li><span>위쪽 메뉴 막대의 Plash 아이콘 → <b>Add Website</b> → 위 주소를 붙여 넣기</span></li>
        <li><span>바탕화면을 누르려면 Plash 메뉴에서 <b>Browsing Mode</b>를 켜요</span></li></ol>`}
      <p class="hint" style="margin:0">⚠️ 배경화면 앱 안의 화면은 브라우저와 저장 공간이 따로예요. 처음 한 번 배경화면 안의 <b>⋯ → 위젯 꾸미기</b>에서 음악을 연결하거나, 설정의 <b>백업 파일</b>을 불러와 주세요.</p>
      </div></details>
      <details class="more"><summary>그냥 이미지로 바꾸고 싶다면</summary><p class="hint">아래 버튼으로 저장한 뒤 이미지를 오른쪽 클릭 → ${isWin ? '<b>바탕 화면 배경으로 설정</b>' : '<b>데스크탑 사진 설정</b>'}</p></details>`;
  }
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  box.innerHTML = html + '<button class="btn" data-run>지금 화면을 배경화면으로 만들기</button>';
  $('[data-run]', box).onclick = (e) => run(e.currentTarget);
  $('[data-copy]', box)?.addEventListener('click', () => { navigator.clipboard?.writeText(liveUrl); toast('주소를 복사했어요'); });
  openSheet(title, box);
}
$('#apply-btn').onclick = applyWallpaper;

// ═════════════ 최애 ═════════════
async function loadFavorites() {
  favorites = await api('/api/favorites');
  const opts = favorites.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('');
  $('#tl-fav').innerHTML = `<option value="">모든 최애</option>${opts}`;
  $('#add-fav').innerHTML = `<option value="">최애 자동 연결</option>${opts}`;
}
function renderFavorites() {
  const dday = (d) => Math.floor((Date.now() - new Date(d)) / 864e5) + 1;
  $('#fav-list').innerHTML = favorites.length ? favorites.map((f) => `
    <div class="fav" style="--c:${esc(f.color)}"><button class="x" data-del="${f.id}" aria-label="삭제">✕</button>
      <div class="name">${esc(f.name)}</div><div class="al">${esc(f.aliases) || '&nbsp;'}</div>
      <div class="nums">${f.since ? `<div><b>D+${dday(f.since).toLocaleString()}</b>입덕</div>` : ''}<div><b>${f.count.toLocaleString()}</b>기록</div></div>
    </div>`).join('') : '<div class="empty">아직 최애가 없어요 💕</div>';
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('최애를 삭제할까요? (기록은 남아요)')) return;
    await api(`/api/favorites/${b.dataset.del}`, { method: 'DELETE' });
    await loadFavorites(); renderFavorites();
  });
}
$('#fav-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const r = await api('/api/favorites', { json: Object.fromEntries(new FormData(e.target)) });
    e.target.reset(); e.target.color.value = '#f2a7c3';
    await loadFavorites(); renderFavorites();
    toast(r.retagged ? `기존 기록 ${r.retagged}개를 연결했어요` : '최애를 추가했어요');
  } catch (err) { toast(err.message); }
};

// ═════════════ 타임라인 ═════════════
let tlKind = '', tlCursor = null, tlTimer, tlLastDay = '';
$('#tl-kinds').innerHTML = `<button class="on" data-k="">전체</button>` + Object.entries(KINDS).map(([k, [l, i]]) => `<button data-k="${k}">${i} ${l}</button>`).join('');
$$('#tl-kinds button').forEach((b) => b.onclick = () => { tlKind = b.dataset.k; $$('#tl-kinds button').forEach((x) => x.classList.toggle('on', x === b)); loadTimeline(true); });
$('#tl-fav').onchange = () => loadTimeline(true);
$('#tl-search').oninput = () => { clearTimeout(tlTimer); tlTimer = setTimeout(() => loadTimeline(true), 120); };
$('#tl-more').onclick = () => loadTimeline(false);

async function loadTimeline(reset) {
  if (reset) { tlCursor = null; tlLastDay = ''; $('#timeline').innerHTML = ''; }
  const p = new URLSearchParams({ limit: 50 });
  if (tlKind) p.set('kind', tlKind);
  if ($('#tl-fav').value) p.set('favorite', $('#tl-fav').value);
  if ($('#tl-search').value) p.set('search', $('#tl-search').value);
  if (tlCursor) p.set('before', tlCursor);
  const items = await api(`/api/activities?${p}`);
  if (reset && !items.length) $('#timeline').innerHTML = '<div class="empty">기록이 없어요<br><br>아래 <b>＋</b> 버튼으로 첫 기록을 남겨 보세요</div>';
  let html = '';
  for (const a of items) {
    const d = new Date(a.occurred_at);
    const day = d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
    if (day !== tlLastDay) { html += `<div class="day">${day}</div>`; tlLastDay = day; }
    const [label, ico] = KINDS[a.kind] || KINDS.memo;
    const src = a.image_path ? LocalServer.photoUrl(a.id) : a.cover_url || null;
    const sub = [a.artist, a.detail, a.amount ? `${a.amount.toLocaleString()}원` : null].filter(Boolean).map(esc).join(' · ');
    html += `<div class="item"><div class="ico ${a.image_path ? 'zoom' : ''}" ${src ? `style="background-image:url('${src}')" data-src="${src}"` : ''}>${src ? '' : ico}</div>
      <div class="body"><div class="t">${esc(a.title)}</div>
      <div class="s">${a.favorite_name ? `<span class="pill" style="background:${esc(a.favorite_color)}">${esc(a.favorite_name)}</span>` : ''}${d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })} · ${label}${sub ? ' · ' + sub : ''}</div></div>
      <button class="x" data-rm="${a.id}" aria-label="삭제">✕</button></div>`;
  }
  $('#timeline').insertAdjacentHTML('beforeend', html);
  tlCursor = items.at(-1)?.occurred_at;
  $('#tl-more').classList.toggle('hidden', items.length < 50);
}
$('#timeline').onclick = async (e) => {
  const rm = e.target.closest('[data-rm]');
  if (rm && confirm('이 기록을 삭제할까요?')) {
    await api(`/api/activities/${rm.dataset.rm}`, { method: 'DELETE' });
    rm.closest('.item').remove();
  }
  const z = e.target.closest('.ico.zoom');
  if (z) { $('#lightbox img').src = z.dataset.src; $('#lightbox').classList.remove('hidden'); }
};
$('#lightbox').onclick = () => $('#lightbox').classList.add('hidden');

// ═════════════ 기록 추가 ═════════════
let addKind = 'event', pickedFiles = [];
$('#kind-pick').innerHTML = Object.entries(KINDS).map(([k, [l, i]]) => `<button type="button" data-k="${k}" class="${k === addKind ? 'on' : ''}">${i} ${l}</button>`).join('');
$$('#kind-pick button').forEach((b) => b.onclick = () => { addKind = b.dataset.k; $$('#kind-pick button').forEach((x) => x.classList.toggle('on', x === b)); });
const fileInput = $('#add-form [name=photos]');
function setFiles(files) {
  pickedFiles = [...files].filter((f) => f.type.startsWith('image/'));
  $('#previews').innerHTML = pickedFiles.slice(0, 30).map((f) => `<div style="background-image:url('${URL.createObjectURL(f)}')"></div>`).join('');
  if (pickedFiles.length && (addKind === 'memo' || addKind === 'music')) $('#kind-pick [data-k=photo]').click();
}
fileInput.onchange = () => setFiles(fileInput.files);
const drop = $('#drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); setFiles(e.dataTransfer.files); };
$('#add-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, fd = new FormData();
  for (const n of ['title', 'artist', 'favorite_id', 'detail', 'amount']) if (f[n].value) fd.set(n, f[n].value);
  if (f.occurred_at.value) fd.set('occurred_at', new Date(f.occurred_at.value).toISOString());
  fd.set('kind', addKind);
  for (const file of pickedFiles) fd.append('photos', await shrinkImage(file));
  fd.set('file_dates', JSON.stringify(pickedFiles.map((file) => file.lastModified)));
  try {
    const r = await api('/api/activities', { method: 'POST', body: fd });
    f.reset(); setFiles([]);
    toast(`${r.added}개 기록했어요 ✨`);
    desktopChanged();
  } catch (err) { toast(err.message); }
};

// ═════════════ 연동 · 설정 ═════════════
const ago = (t) => {
  if (!t) return '';
  const m = Math.round((Date.now() - new Date(t)) / 60e3);
  return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`;
};
async function renderSettings() {
  me = await api('/api/me');
  const sp = me.integrations.spotify, lf = me.integrations.lastfm;
  $('#sp-status').textContent = sp ? `연결됨 · 자동으로 기록 중${sp.last_synced_at ? ` (${ago(sp.last_synced_at)} 확인)` : ''}` : me.available.spotify ? '버튼 한 번으로 연결' : '아직 준비 중이에요 (config.js 설정 필요)';
  $('#sp-connect').classList.toggle('hidden', !!sp);
  $('#sp-connect').style.pointerEvents = me.available.spotify ? '' : 'none';
  $('#sp-connect').style.opacity = me.available.spotify ? '' : '.4';
  $('#sp-disconnect').classList.toggle('hidden', !sp);
  $('#lf-status').textContent = lf ? `${lf.username} · 자동으로 기록 중${lf.last_synced_at ? ` (${ago(lf.last_synced_at)} 확인)` : ''}` : me.available.lastfm ? '멜론·애플뮤직·유튜브뮤직 사용자용' : '아직 준비 중이에요 (config.js 설정 필요)';
  $('#lf-connect').classList.toggle('hidden', !!lf);
  $('#lf-connect').disabled = !me.available.lastfm;
  $('#lf-disconnect').classList.toggle('hidden', !lf);
  $('#nick-input').value = me.display_name || '';
  renderInstall();
  renderDeskPanel();
  renderPlayPanel();
}
// 전곡으로 듣기 설정
function renderPlayPanel() {
  const pref = PLAY_PREF(), desk = !!window.fandomDesktop?.spotifyPlay;
  $$('#play-engine button').forEach((b) => {
    b.classList.toggle('on', b.dataset.e === pref);
    b.disabled = b.dataset.e === 'spotify' && !desk;
    b.onclick = () => { try { localStorage.setItem('play-engine', b.dataset.e); } catch {} spFailed = false; renderPlayPanel(); toast(`${b.textContent}(으)로 들을게요`); };
  });
  const eng = playEngine();
  $('#play-now').innerHTML = (eng === 'spotify' && spotifyLinked() && !spApiFailed) ? '지금: <b>Spotify 계정</b>으로 전곡 재생 — 정확한 곡을 바로 틀어요 (Premium이면 광고 없음). 노트북은 Spotify 앱에서, 웹은 이 브라우저에서, 휴대폰은 Spotify 앱에서 나와요.' : {
    spotify: '지금: <b>Spotify 앱</b>으로 전곡 재생 — 이 노트북의 Spotify 앱이 노래를 틀어요 (무료 계정은 광고가 나와요). 덕질로그의 재생목록·다음 곡·버튼은 그대로 써요.',
    youtube: '지금: <b>YouTube</b>로 전곡 재생 — 작은 영상 창이 같이 떠요.',
    preview: `지금: <b>30초 미리듣기</b>${desk ? '' : ' — 노트북 앱에서는 Spotify 앱으로, 아래에 YouTube 키를 넣으면 어디서나 전곡으로 들을 수 있어요'}`,
  }[eng] + (window.fandomDesktop && !desk ? '<br><b style="color:#e0245e">노트북 앱이 예전 버전이라 Spotify 앱으로 틀 수 없어요.</b> 작업 표시줄의 덕질로그 아이콘 오른쪽 클릭 → <b>"새 버전 설치하고 다시 시작"</b>(없으면 "업데이트 확인")을 눌러 주세요.' : '')
    + ((() => { const e = spLastErr || (() => { try { return localStorage.getItem('sp-last-err'); } catch { return ''; } })(); return e ? `<br><b style="color:#e0245e">마지막 Spotify 실패: ${esc(e)}</b>` : ''; })());
  // Spotify Premium 연결
  const cid = window.FANDOM_CONFIG?.spotifyClientId || '';
  const linked = spotifyLinked();
  $('#spl-status').textContent = linked ? (spApiFailed ? '연결은 됐지만 지금은 쓸 수 없어요 (Premium 계정인지 확인해 주세요)' : '연결됨 · 정확한 곡을 광고 없이 바로 틀어요')
    : cid ? '연결하기를 누르고 Spotify에 로그인하면 끝' : '먼저 아래에 Client ID를 넣어 주세요';
  $('#spl-connect').textContent = linked ? '다시 연결' : '연결하기';
  $('#spl-connect').disabled = !cid;
  $('#spl-connect').onclick = () => startSpotify();
  $('#spl-client').value = (() => { try { return localStorage.getItem('sp-client') || ''; } catch { return ''; } })() || cid;
  $('#spl-client-row').classList.toggle('hidden', linked && !!cid);
  if (!cid) $('#spl-how').setAttribute('open', '');
  const k = ytKey(), own = (() => { try { return localStorage.getItem('yt-key') || ''; } catch { return ''; } })();
  $('#yt-key').value = own;
  $('#yt-key-state').textContent = own ? '이 기기에만 저장된 내 키를 써요 (다른 곳으로 보내지 않아요)' : k ? '개발용 키(.env)를 쓰고 있어요' : '키는 이 기기에만 저장돼요. 다른 사람·GitHub에 공유되지 않아요';
}
$('#spl-client-save').onclick = () => {
  const v = $('#spl-client').value.trim();
  if (v && !/^[0-9a-f]{32}$/i.test(v)) return toast('Client ID는 32자리 영문·숫자예요. 다시 복사해 주세요');
  try { v ? localStorage.setItem('sp-client', v) : localStorage.removeItem('sp-client'); } catch {}
  window.FANDOM_CONFIG.spotifyClientId = v;
  toast(v ? 'Client ID를 저장했어요. 이제 연결하기를 눌러 주세요' : 'Client ID를 지웠어요');
  renderSettings();
};
$('#yt-key-save').onclick = async () => {
  const v = $('#yt-key').value.trim();
  const st = $('#yt-key-state');
  if (!v) { try { localStorage.removeItem('yt-key'); } catch {} renderPlayPanel(); return toast('키를 지웠어요'); }
  st.textContent = '키를 확인하는 중…';
  try {
    const r = await fetch(`https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'id', type: 'video', maxResults: '1', q: 'fromis_9', key: v })}`);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const why = j.error?.errors?.[0]?.reason || '';
      st.textContent = why === 'quotaExceeded' ? '오늘 쓸 수 있는 양을 다 썼어요. 내일 다시 돼요 (키는 저장했어요)'
        : /referer|blocked|forbidden/i.test(`${why} ${j.error?.message}`) ? '키 제한 설정에 이 주소가 빠져 있어요. 받는 법 4번을 확인해 주세요'
        : '키가 맞지 않아요. 다시 복사해 주세요';
      if (why !== 'quotaExceeded') return;
    }
    localStorage.setItem('yt-key', v); ytQuotaUntil = 0;
    renderPlayPanel(); toast('YouTube 키를 저장했어요. 이제 전곡으로 들을 수 있어요');
  } catch { st.textContent = '인터넷 연결을 확인해 주세요'; }
};
const disconnect = (p, name) => async () => {
  if (!confirm(`${name} 연결을 해제할까요? (이미 가져온 기록은 남아요)`)) return;
  await api(`/api/integrations/${p}`, { method: 'DELETE' });
  renderSettings();
};
$('#sp-disconnect').onclick = disconnect('spotify', 'Spotify');
$('#lf-disconnect').onclick = disconnect('lastfm', 'Last.fm');
$('#lf-connect').onclick = () => {
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<p class="hint" style="margin:0">멜론·애플뮤직·유튜브뮤직 등에서 Last.fm 기록(스크로블)을 켜 두었다면, Last.fm 아이디만 적으면 돼요.</p>
    <input placeholder="Last.fm 아이디" autocapitalize="off" autocomplete="off"><button class="btn">연결하기</button>`;
  $('button', box).onclick = async () => {
    const btn = $('button', box);
    btn.disabled = true; btn.textContent = '가져오는 중…';
    try {
      const r = await api('/api/integrations/lastfm', { json: { username: $('input', box).value } });
      closeSheet(); toast(`연결 완료! ${r.added.toLocaleString()}곡을 가져왔어요`); renderSettings();
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = '연결하기'; }
  };
  openSheet('Last.fm 연결', box);
};
$('#sp-files').onchange = async (e) => {
  const fd = new FormData();
  [...e.target.files].forEach((f) => fd.append('files', f));
  toast('가져오는 중…');
  try {
    const r = await api('/api/import/spotify-history', { method: 'POST', body: fd });
    toast(`${r.added.toLocaleString()}곡을 새로 가져왔어요`);
  } catch (err) { toast(err.message); }
  e.target.value = '';
};
$('#nick-input').onchange = async (e) => { await api('/api/me', { method: 'PUT', json: { display_name: e.target.value.trim() } }); me = await api('/api/me'); toast('닉네임을 바꿨어요'); };
$('#backup-btn').onclick = async () => {
  toast('백업 파일 만드는 중…');
  const data = await api('/api/backup');
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const name = `덕질로그-백업-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([blob], name, { type: 'application/json' });
  if ((IS_IOS || IS_ANDROID) && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
};
$('#restore-file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !confirm('백업을 불러오면 지금 이 기기의 기록은 백업 내용으로 바뀌어요. 계속할까요?')) return;
  const fd = new FormData();
  fd.set('file', f);
  try { await api('/api/restore', { method: 'POST', body: fd }); toast('백업을 불러왔어요'); me = await api('/api/me'); await loadFavorites(); renderSettings(); }
  catch (err) { toast(err.message); }
};
$('#wipe-btn').onclick = async () => {
  if (prompt('이 기기의 기록·사진이 모두 지워져요. 지우려면 "삭제"라고 입력해 주세요') !== '삭제') return;
  await api('/api/me', { method: 'DELETE' });
  location.reload();
};
$$('.sp-start').forEach((b) => b.onclick = startSpotify);

// ───────────── 홈 화면에 앱 설치 (PWA) ─────────────
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; if (view === 'settings') renderInstall(); });
addEventListener('appinstalled', () => { toast('설치 완료! 홈 화면에서 열어 보세요'); installEvt = null; renderInstall(); });
function renderInstall() {
  const btn = $('#install-btn');
  if (STANDALONE) { $('#install-hint').textContent = '이미 앱으로 쓰고 있어요 ✓'; btn.classList.add('hidden'); return; }
  btn.classList.remove('hidden');
  btn.textContent = IS_IOS || IS_ANDROID || installEvt ? '홈 화면에 추가' : '컴퓨터에 앱으로 설치';
}
$('#install-btn').onclick = async () => {
  if (installEvt) { installEvt.prompt(); await installEvt.userChoice; installEvt = null; return renderInstall(); }
  const inApp = /KAKAOTALK|Instagram|FBAN|FBAV|NAVER|Line\//i.test(UA);
  const steps = inApp ? ['지금은 앱 안의 브라우저로 열려 있어요', `오른쪽 위 <b>⋮</b> 또는 <b>공유</b> 메뉴에서 <b>${IS_IOS ? 'Safari' : 'Chrome'}로 열기</b>를 눌러요`, '열린 화면에서 다시 이 버튼을 눌러 주세요']
    : IS_IOS ? ['Safari 아래쪽의 <b>공유</b> 버튼 (네모에 위쪽 화살표)을 눌러요', '목록을 내려서 <b>홈 화면에 추가</b>를 눌러요', '오른쪽 위 <b>추가</b>를 누르면 홈 화면에 아이콘이 생겨요']
    : IS_ANDROID ? ['Chrome 오른쪽 위 <b>⋮</b> 메뉴를 눌러요', '<b>홈 화면에 추가</b> 또는 <b>앱 설치</b>를 눌러요', '<b>설치</b>를 누르면 홈 화면에 아이콘이 생겨요']
    : ['Chrome·Edge 주소창 오른쪽의 <b>설치</b> 아이콘을 눌러요', '또는 메뉴 → <b>앱 설치</b> / <b>앱으로 이 사이트 설치</b>'];
  openSheet('앱으로 설치하기', `<ol class="steps">${steps.map((s) => `<li><span>${s}</span></li>`).join('')}</ol>`);
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

// ═════════════ 바탕화면에서 꾸미기 (노트북 앱: 바탕화면 아이콘·트레이·단축키로 열기) ═════════════
const IS_OVERLAY = new URLSearchParams(location.search).has('overlay') && !!window.fandomDesktop;
if (IS_OVERLAY) {
  document.body.classList.add('overlay-mode');
  $('#live-close').classList.remove('hidden');
  const close = () => { closeSheet(); window.fandomDesktop.hideOverlay(); };
  $('#live-close').onclick = close;
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('#sheet').classList.contains('open')) closeSheet(); else close();
  });
  // 다시 열 때마다 최신 내용으로 (다른 창에서 바꾼 것도 반영)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (view !== 'live') go('live'); else loadRecap();
    toast('바탕화면을 바로 눌러 꾸며 보세요 · Esc를 누르면 닫혀요');
  });
}

// ═════════════ 노트북 바탕화면 자동 적용 (덕질로그 연결 프로그램으로 열었을 때) ═════════════
let DESKTOP = null, deskTimer = null, lastApply = 0, applying = false;
// 노트북 앱 안에서는 앱이 준 연결 다리(fandomDesktop)를, 아니면 내 컴퓨터의 연결 프로그램(server.js)을 사용
const deskBridge = window.fandomDesktop ? {
  status: () => window.fandomDesktop.status(),
  wallpaper: async (blob) => window.fandomDesktop.setWallpaper(new Uint8Array(await blob.arrayBuffer())),
  autostart: (on) => window.fandomDesktop.setAutostart(on),
} : {
  status: async () => { const r = await fetch('/api/desktop/status'); return r.ok ? r.json() : null; },
  wallpaper: async (blob) => {
    const r = await fetch('/api/desktop/wallpaper', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob });
    return { ...(await r.json().catch(() => ({}))), ok: r.ok };
  },
  autostart: async (on) => {
    const r = await fetch('/api/desktop/autostart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enable: on }) });
    return { ok: r.ok };
  },
};
async function checkDesktop() {
  try { DESKTOP = (await deskBridge.status()) || null; } catch { DESKTOP = null; }
  await loadDeskFolders();
  if (FOLDERS_OK() && !window.__deskTimer) { loadDeskItems(); window.__deskTimer = setInterval(loadDeskItems, 20000); }
  $('#desk-panel').classList.toggle('hidden', !DESKTOP);
}
const autoWallOn = () => DESKTOP && localStorage.getItem('desk-setup') && localStorage.getItem('auto-wall') !== 'off';

// 무언가 바뀌면 (노래 고르기, 사진 추가, 위젯 편집, 배경 변경) 잠깐 기다렸다가 바탕화면 다시 만들기
function desktopChanged() {
  if (!autoWallOn() || Date.now() - lastApply < 2500) return;
  if (LIVE_WALL() && !IS_WALLPAPER) return; // 바탕화면 창이 알아서
  clearTimeout(deskTimer);
  // 살아있는 바탕화면이 켜져 있으면 그림 바탕화면은 천천히 (노래를 빨리 넘겨도 버벅이지 않게)
  deskTimer = setTimeout(() => applyDesktopNow({ quiet: true }).catch(() => {}), LIVE_WALL() ? 20000 : 1500);
}

async function applyDesktopNow({ quiet = false } = {}) {
  if (applying) return;
  applying = true;
  try {
    // 최신 기록으로 다시 계산 (방금 추가한 사진·노래 반영), 꾸민 설정은 지금 화면 그대로
    const fresh = await api(`/api/recap?year=${recapYear}`);
    if (!R) { S = fresh.settings || {}; S.w ||= {}; }
    R = { ...fresh, settings: S };
    const nc = musicScreen() ? nowForScreen().cover : null;
    if (nc) await analyze(Recap.imgUrl({ cover: nc }));
    if (S.theme) { const u = S.theme.src === 'song' && currentNow()?.cover ? currentNow().cover : Recap.imgUrl(Recap.merged(R, S)[S.theme.src]); if (u) await analyze(Recap.imgUrl({ cover: u })); }
    // 이 노트북 화면 비율·해상도에 딱 맞게 (진짜 메뉴바·작업 표시줄이 있으니 가짜 장식은 빼고)
    const sw = screen.width, sh = screen.height, dpr = Math.min(devicePixelRatio || 1, 2);
    const W = 1280, H = Math.max(720, Math.round((W * sh) / sw));
    const desk = renderScreen('mac', { noChrome: true }).el;
    desk.style.width = `${W}px`; desk.style.height = `${H}px`;
    const holder = document.createElement('div');
    holder.style.cssText = `position:fixed;left:-30000px;top:0;width:${W}px;height:${H}px`;
    holder.append(desk);
    document.body.append(holder);
    let blob;
    try {
      const canvas = await html2canvas(desk, { scale: (sw * dpr) / W, useCORS: true, backgroundColor: null, width: W, height: H, logging: false });
      blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    } finally { holder.remove(); }
    const j = await deskBridge.wallpaper(blob);
    if (!j?.ok) throw new Error(j?.error || '바탕화면을 바꾸지 못했어요');
    lastApply = Date.now();
    toast(quiet ? '💻 바탕화면을 업데이트했어요' : '💻 노트북 바탕화면에 적용했어요!');
  } catch (e) {
    toast(e.message);
    throw e;
  } finally { applying = false; }
}

// 처음 한 번: '완료'를 누르면 바로 바탕화면 + 앞으로 자동 업데이트 + 컴퓨터 켤 때 자동 실행
function desktopSetupSheet() {
  const mac = DESKTOP?.os === 'darwin';
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  box.innerHTML = `<p class="hint" style="margin:0"><b>완료</b>를 누르면 지금 화면이 바로 이 노트북의 바탕화면이 돼요.<br>
      그다음부터는 이 창에서 <b>노래를 고르거나 사진·기록을 추가하면 바탕화면도 자동으로 바뀌어요.</b> 지금 나오는 노래도 바탕화면에 떠요.</p>
    <label class="switch-row"><input type="checkbox" id="setup-autostart" checked><span class="sw"></span><span>컴퓨터를 켤 때 자동으로 실행 <small>(다시 켤 필요 없어요)</small></span></label>
    ${mac ? '<p class="hint" style="margin:0">🍎 처음 한 번 <b>"System Events를 제어하려고 합니다"</b> 창이 뜨면 <b>허용</b>을 눌러 주세요.</p>' : ''}
    <button class="btn" data-done>완료</button>
    <button class="btn ghost" data-later>나중에</button>`;
  $('[data-done]', box).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = '적용하는 중…';
    try {
      localStorage.setItem('desk-setup', '1');
      localStorage.setItem('auto-wall', 'on');
      await deskBridge.autostart($('#setup-autostart', box).checked).catch(() => {});
      await applyDesktopNow();
      lastApply = Date.now();
      closeSheet();
      if (DESKTOP?.liveSupported && !localStorage.getItem('live-asked')) setTimeout(liveWallSheet, 500);
    } catch { btn.disabled = false; btn.textContent = '다시 시도'; }
  };
  $('[data-later]', box).onclick = () => { localStorage.setItem('desk-asked', '1'); closeSheet(); };
  openSheet('💻 이 노트북 바탕화면으로 쓸까요?', box);
  $('#sheet-done').classList.add('hidden'); // '완료'는 아래 버튼 하나만
}
function maybeDesktopSetup() {
  if (DESKTOP && !localStorage.getItem('desk-setup') && !localStorage.getItem('desk-asked')) setTimeout(desktopSetupSheet, 600);
}

// 설정 화면의 '노트북 바탕화면' 칸
async function renderDeskPanel() {
  if (!DESKTOP) return;
  DESKTOP = (await deskBridge.status()) || DESKTOP;
  $('#auto-wall').checked = !!autoWallOn();
  $('#autostart').checked = !!DESKTOP.autostart;
  $('#live-rows').classList.toggle('hidden', !DESKTOP.liveSupported);
  $('#live-wall').checked = !!DESKTOP.liveWallpaper;
  $('#hide-icons').checked = !!DESKTOP.hideIcons;
  $('#live-state').innerHTML = DESKTOP.liveWallpaper
    ? (DESKTOP.wallpaper ? '✅ 바탕화면에 연결됨 — 바탕화면을 눌러 보세요' : `⚠️ 바탕화면에 연결하지 못했어요${DESKTOP.liveError ? ` (${esc(DESKTOP.liveError)})` : ''}`) : '';
  $('#live-log').classList.toggle('hidden', !DESKTOP.liveSupported);
  $('#desk-folder').textContent = DESKTOP.folder;
}
$('#auto-wall').onchange = (e) => {
  localStorage.setItem('auto-wall', e.target.checked ? 'on' : 'off');
  if (e.target.checked) { localStorage.setItem('desk-setup', '1'); applyDesktopNow().catch(() => {}); }
};
$('#autostart').onchange = async (e) => {
  const r = await deskBridge.autostart(e.target.checked).catch(() => ({}));
  toast(r?.ok ? (e.target.checked ? '컴퓨터를 켤 때 자동으로 실행돼요' : '자동 실행을 껐어요') : '바꾸지 못했어요');
};
$('#live-wall').onchange = (e) => setLiveWallpaper(e.target.checked);
$('#hide-icons').onchange = async (e) => { await window.fandomDesktop.setHideIcons(e.target.checked); toast(e.target.checked ? '바탕화면 아이콘을 숨겼어요 (내 바탕화면 위젯에 있어요)' : '바탕화면 아이콘을 다시 보여요'); };
$('#live-log').onclick = liveDiagnose;
$('#live-banner-on').onclick = async () => { const r = await setLiveWallpaper(true, true); if (r?.ok) redraw(); else liveDiagnose(); };
async function liveDiagnose() {
  const st = (await deskBridge.status()) || {};
  const log = (await window.fandomDesktop.liveLog?.()) || '(기록 없음)';
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:12px';
  box.innerHTML = `<p class="hint" style="margin:0">켜짐: <b>${st.liveWallpaper ? '예' : '아니요'}</b> · 바탕화면 창: <b>${st.wallpaper ? '있음' : '없음'}</b>${st.liveError ? ` · 오류: <b>${esc(st.liveError)}</b>` : ''} · 앱 ${esc(st.version || '')}</p>
    <p class="hint" style="margin:0">바탕화면을 몇 번 클릭한 뒤 이 창을 다시 열면, 클릭이 어디로 갔는지 아래에 기록돼요. <b>기록 복사</b>를 눌러 보내 주세요.</p>
    <textarea readonly rows="12" style="font-family:monospace;font-size:11px">${esc(log)}</textarea>
    <div class="actions" style="margin:0"><button class="btn" data-copy>기록 복사</button><button class="btn ghost" data-restart>다시 연결</button></div>`;
  $('[data-copy]', box).onclick = () => { navigator.clipboard?.writeText(log); toast('기록을 복사했어요'); };
  $('[data-restart]', box).onclick = async () => { toast('다시 연결하는 중…'); const r = await window.fandomDesktop.liveRestart(); toast(r?.ok ? '다시 연결했어요. 바탕화면을 눌러 보세요' : (r?.error || '연결하지 못했어요')); closeSheet(); };
  openSheet('🔧 바탕화면 연결 진단', box);
}
$('#desk-apply').onclick = () => applyDesktopNow().catch(() => {});

// ═════════════ 내 바탕화면 (노트북 바탕화면의 폴더·파일) + 자비스 스타일 폴더 스캔 ═════════════
let DESK_ITEMS = [], DESK_TOTAL = 0;
const ICONS = new Map(); // 경로 → 진짜 아이콘 그림
async function loadDeskItems() {
  if (!window.fandomDesktop?.listDir) return;
  try {
    const r = await window.fandomDesktop.listDir(':desktop');
    DESK_ITEMS = r.entries; DESK_TOTAL = r.total;
  } catch { return; }
  // 위젯에 보이는 것들의 진짜 아이콘 (Windows 바로가기·앱 아이콘 등)
  const need = deskItems().slice(0, 12).filter((x) => !x.dir && !ICONS.has(x.path));
  await Promise.all(need.map(async (x) => ICONS.set(x.path, await window.fandomDesktop.fileIcon(x.path).catch(() => null))));
  redraw();
}
// 내가 추가한 폴더 + 바탕화면에 있는 것들
function deskItems() {
  const pinned = (S.folders || []).filter((f) => f.path).map((f) => ({ name: f.name, path: f.path, dir: true, pinned: true }));
  return [...pinned, ...DESK_ITEMS.filter((x) => !pinned.some((p) => p.path === x.path))];
}
function deskWidgetData() {
  return { items: deskItems().map((x) => ({ ...x, icon: (!x.dir && ICONS.get(x.path)) || null })), total: DESK_TOTAL + (S.folders?.length || 0), available: FOLDERS_OK() };
}
async function openDeskItem(i) {
  const x = deskItems()[i];
  if (!x) return;
  if (x.dir) return openHud(x.path);
  const r = await window.fandomDesktop.openPath(x.path);
  if (!r?.ok) toast(r?.error || '열지 못했어요');
}

// 폴더 스캔 HUD
const HUD = { stack: [] };
const fmtSize = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)}GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)}MB` : n > 1e3 ? `${Math.round(n / 1e3)}KB` : `${n}B`);
async function openHud(dir, { push = true } = {}) {
  if (!FOLDERS_OK()) return toast('노트북 앱에서 폴더 안을 볼 수 있어요');
  const r = await window.fandomDesktop.listDir(dir);
  if (!r) return toast('폴더를 열지 못했어요');
  if (push) HUD.stack.push({ path: r.path, name: r.name });
  const files = r.entries.filter((x) => !x.dir), dirs = r.entries.filter((x) => x.dir);
  const size = files.reduce((a, x) => a + (x.size || 0), 0);
  const EXT = { png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', webp: '🖼️', mp4: '🎬', mov: '🎬', mp3: '🎵', wav: '🎵', m4a: '🎵', pdf: '📕', doc: '📝', docx: '📝', hwp: '📝', txt: '📄', xls: '📊', xlsx: '📊', ppt: '📽️', pptx: '📽️', zip: '📦', lnk: '🚀', exe: '🚀' };
  const hud = $('#hud');
  hud.innerHTML = `<div class="hud-panel">
    <div class="hud-head"><div class="hud-ring">📁</div>
      <div class="hud-title"><div class="hud-kick">내 폴더 <span class="hud-np"></span></div><div class="hud-name">${esc(r.name)}</div>
        <div class="hud-crumbs">${HUD.stack.map((c, i) => `<span data-crumb="${i}">${esc(c.name)}</span>`).join('<em>›</em>')}</div></div>
      <div class="hud-stats"><div><b>${dirs.length}</b><span>FOLDERS</span></div><div><b>${files.length}</b><span>FILES</span></div><div><b>${fmtSize(size)}</b><span>SIZE</span></div></div></div>
    <div class="hud-btns">${HUD.stack.length > 1 ? '<button class="hud-btn" data-back>← 뒤로</button>' : ''}
      ${r.path !== ':desktop' ? '<button class="hud-btn" data-explorer>탐색기에서 열기</button>' : ''}<button class="hud-btn close" data-close>✕ 닫기</button></div>
    <div class="hud-grid">${r.entries.length ? r.entries.map((x, i) => `<div class="hud-item" data-i="${i}" style="animation-delay:${Math.min(i, 40) * 18}ms" title="${esc(x.name)}">
        ${!x.dir && ICONS.get(x.path) ? `<img src="${esc(ICONS.get(x.path))}" alt="">` : `<i>${x.dir ? '📁' : EXT[x.ext] || '📄'}</i>`}<b>${esc(x.name)}</b><small>${x.dir ? '폴더' : fmtSize(x.size || 0)}</small></div>`).join('')
      : '<div class="hud-empty">비어 있는 폴더예요</div>'}</div></div>`;
  hud.classList.add('open');
  applyHudTheme();
  $$('.hud-item', hud).forEach((el) => el.onclick = async () => {
    const x = r.entries[el.dataset.i];
    if (x.dir) return openHud(x.path);
    const res = await window.fandomDesktop.openPath(x.path);
    if (!res?.ok) toast(res?.error || '열지 못했어요');
  });
  $('[data-close]', hud).onclick = closeHud;
  $('[data-back]', hud)?.addEventListener('click', () => { HUD.stack.pop(); openHud(HUD.stack[HUD.stack.length - 1].path, { push: false }); });
  $('[data-explorer]', hud)?.addEventListener('click', () => window.fandomDesktop.openPath(r.path));
  $$('[data-crumb]', hud).forEach((el) => el.onclick = () => { HUD.stack = HUD.stack.slice(0, Number(el.dataset.crumb) + 1); openHud(HUD.stack[HUD.stack.length - 1].path, { push: false }); });
  hud.onclick = (e) => { if (e.target === hud) closeHud(); };
  // 아이콘은 나중에 채우기
  const need = r.entries.slice(0, 80).filter((x) => !x.dir && !ICONS.has(x.path));
  if (need.length) Promise.all(need.map(async (x) => ICONS.set(x.path, await window.fandomDesktop.fileIcon(x.path).catch(() => null)))).then(() => {
    if (hud.classList.contains('open') && HUD.stack[HUD.stack.length - 1]?.path === r.path) {
      $$('.hud-item', hud).forEach((el) => { const x = r.entries[el.dataset.i]; const ic = ICONS.get(x?.path); if (ic && !$('img', el)) { $('i', el)?.remove(); el.insertAdjacentHTML('afterbegin', `<img src="${ic}" alt="">`); el.style.animation = 'none'; el.style.opacity = 1; } });
    }
  });
}
function closeHud() { $('#hud').classList.remove('open'); HUD.stack = []; }
// 지금 바탕화면 배경 (노래가 나오면 그 곡 커버를 흐리게, 아니면 고른 배경)
function wallTheme() {
  const now = currentNow();
  const t = (now?.cover && artTheme(now.cover)) || (now?.title && !now.cover && songColorTheme(now.title)) || currentTheme();
  if (t) return t;
  const b = Recap.WALLS[S.wall ?? 0] || Recap.WALLS[0];
  return { wall: b[0], dark: !!b[2] };
}
function applyHudTheme() {
  const hud = $('#hud');
  if (!hud?.classList.contains('open')) return;
  const t = wallTheme();
  hud.style.setProperty('--hud-wall', t.wall);
  hud.classList.toggle('dark', !!t.dark || !!currentNow()?.cover);
  const n = currentNow();
  const np = $('.hud-np', hud);
  if (np) np.textContent = n?.title ? `· ♪ ${n.title}${n.artist ? ` — ${n.artist}` : ''}` : '';
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#hud').classList.contains('open')) { e.stopImmediatePropagation(); closeHud(); } }, true);

// ═════════════ 살아있는 바탕화면 (Windows: 바탕화면을 직접 눌러서 쓰기) ═════════════
const IS_WALLPAPER = new URLSearchParams(location.search).has('wallpaper') && !!window.fandomDesktop;
const LIVE_WALL = () => !!DESKTOP?.wallpaper; // 지금 살아있는 바탕화면이 켜져 있나
// 다른 창에서 넘어온 일 처리
window.fandomDesktop?.onAction?.(({ fn, args }) => {
  const f = { picked, openSongChooser, editWidget, editPlaylist, editFolders, applyWallpaper, handleAct, loadRecap, openFavCircles, openFavMember, editLabel, openSchedule, openOffAdd, applySettings, startTrack, queueNext, playAt, ytPlay, pbClaimed, playTopTrack, startRadio, openPlaylists, askYoutubeKey, replayFull }[fn];
  if (f) f(...(args || []));
});
if (IS_WALLPAPER) {
  document.body.classList.add('wallpaper-mode');
  // '살아있는 바탕화면' 표시: 시계가 1분마다 바뀌면 진짜 바탕화면이 연결된 거예요 (그림이면 멈춰 있어요)
  const badge = document.createElement('div');
  badge.className = 'live-badge';
  document.body.append(badge);
  const tick = () => { const n = new Date(); badge.textContent = `● LIVE ${n.getHours()}:${String(n.getMinutes()).padStart(2, '0')}`; };
  tick(); setInterval(tick, 15000);
  // 바탕화면 창은 글자를 칠 수 없어서, 입력이 필요한 창은 '꾸미기' 창에서 열기
  const viaOverlay = (fn) => (...args) => window.fandomDesktop.sendAction('overlay', { fn, args });
  openSongChooser = viaOverlay('openSongChooser');
  editWidget = viaOverlay('editWidget');
  editPlaylist = viaOverlay('editPlaylist');
  openPlaylists = viaOverlay('openPlaylists');
  askYoutubeKey = viaOverlay('askYoutubeKey');
  editFolders = viaOverlay('editFolders');
  openFavCircles = viaOverlay('openFavCircles');
  openFavMember = viaOverlay('openFavMember');
  editLabel = viaOverlay('editLabel');
  openSchedule = viaOverlay('openSchedule');
  openOffAdd = viaOverlay('openOffAdd');
  applyWallpaper = viaOverlay('applyWallpaper');
}

// 살아있는 바탕화면 켜기/끄기 (설정·처음 안내)
async function setLiveWallpaper(on, hideIcons) {
  if (hideIcons !== undefined) await window.fandomDesktop.setHideIcons(hideIcons);
  const r = await window.fandomDesktop.setLiveWallpaper(on);
  DESKTOP = (await deskBridge.status()) || DESKTOP;
  if (!r?.ok) toast(r?.error || '켜지 못했어요');
  else toast(on ? '✨ 이제 바탕화면을 직접 눌러서 쓸 수 있어요' : '살아있는 바탕화면을 껐어요');
  renderDeskPanel();
  return r;
}
function liveWallSheet() {
  localStorage.setItem('live-asked', '1');
  const box = document.createElement('div');
  box.style.cssText = 'display:grid;gap:14px';
  box.innerHTML = `<p class="hint" style="margin:0">덕질로그를 <b>진짜 바탕화면</b>으로 깔아요. 이제 바탕화면에서 바로 노래를 누르고, 플레이리스트를 틀고, 폴더를 열 수 있어요.</p>
    <label class="switch-row"><input type="checkbox" id="lw-icons" checked><span class="sw"></span><span>바탕화면 아이콘은 숨기고 <b>'내 바탕화면'</b> 위젯에 모아 보기 <small>(언제든 되돌릴 수 있어요)</small></span></label>
    <p class="hint" style="margin:0">💡 노래 검색처럼 글자를 쳐야 하는 창은 잠깐 앞으로 떠요. 끄려면 설정 또는 작업 표시줄 아이콘 → 종료.</p>
    <button class="btn" data-on>완료 — 바탕화면을 살아있게</button><button class="btn ghost" data-later>나중에</button>`;
  $('[data-on]', box).onclick = async (e) => {
    e.currentTarget.disabled = true; e.currentTarget.textContent = '바탕화면에 까는 중…';
    await setLiveWallpaper(true, $('#lw-icons', box).checked);
    closeSheet();
  };
  $('[data-later]', box).onclick = closeSheet;
  openSheet('🖱️ 바탕화면을 직접 눌러서 쓸까요?', box);
}


boot();
