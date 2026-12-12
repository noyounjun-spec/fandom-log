// ═══════ 기기 안의 서버: 모든 데이터는 이 기기(브라우저 저장소 IndexedDB)에만 저장 ═══════
// 로그인 없이 각자 기기에서 따로 동작. 화면 코드는 예전처럼 api('/api/...')를 부르면 여기서 처리함.
(() => {
  const CONFIG = window.FANDOM_CONFIG || {};
  class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  const KINDS = ['music', 'photo', 'video', 'event', 'goods', 'memo'];

  // ───────────── 저장소 ─────────────
  let dbp;
  const openDB = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('fandom-log', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('favorites', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('activities', { keyPath: 'id', autoIncrement: true }).createIndex('ext', 'ext', { unique: true });
      d.createObjectStore('photos'); // 활동 id → 사진 Blob
      d.createObjectStore('kv'); // 설정, 연동 정보, 곡 정보 캐시
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const done = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function tx(stores, mode, fn) {
    const d = await openDB();
    return new Promise((res, rej) => {
      const t = d.transaction(stores, mode);
      let out;
      Promise.resolve(fn(t)).then((v) => (out = v), rej);
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('저장 실패'));
    });
  }
  const getAll = (s) => tx(s, 'readonly', (t) => done(t.objectStore(s).getAll()));
  const get = (s, k) => tx(s, 'readonly', (t) => done(t.objectStore(s).get(k)));
  const put = (s, v, k) => tx(s, 'readwrite', (t) => done(k === undefined ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k)));
  const del = (s, k) => tx(s, 'readwrite', (t) => done(t.objectStore(s).delete(k)));
  const kvGet = async (k, d = null) => (await get('kv', k)) ?? d;
  const kvSet = (k, v) => put('kv', v, k);

  let ACTS = null; // 활동 목록 메모리 캐시
  const acts = async () => (ACTS ||= await getAll('activities'));
  const PHOTO_URLS = new Map();

  // ───────────── 유틸 ─────────────
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const toIso = (v) => { const d = v ? new Date(v) : new Date(); return isNaN(d) ? new Date().toISOString() : d.toISOString(); };
  const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  const groupCount = (list, keyFn) => {
    const m = new Map();
    for (const x of list) { const k = keyFn(x); if (k == null) continue; const e = m.get(k) || { n: 0, items: [] }; e.n++; e.items.push(x); m.set(k, e); }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  };

  async function makeTagger() {
    const favs = (await getAll('favorites')).map((f) => ({ id: f.id, keys: [f.name, ...(f.aliases || '').split(',')].map((s) => s.trim().toLowerCase()).filter(Boolean) }));
    return (...texts) => {
      const hay = texts.filter(Boolean).join(' ').toLowerCase();
      return (hay && favs.find((f) => f.keys.some((k) => hay.includes(k)))?.id) || null;
    };
  }

  // 여러 개 한꺼번에 저장 (같은 곡 같은 시각은 중복 저장 안 함). photos: [Blob] (rows와 같은 순서)
  async function bulkAdd(rows, photos = []) {
    const r = await tx(['activities', 'photos'], 'readwrite', (t) => {
      const s = t.objectStore('activities'), ps = t.objectStore('photos');
      const out = { added: 0, ids: [] };
      rows.forEach((row, i) => {
        const rec = {
          favorite_id: row.favorite_id ?? null, kind: row.kind, title: row.title, artist: row.artist ?? null, detail: row.detail ?? null,
          amount: row.amount ?? null, source: row.source || 'manual', external_id: row.external_id ?? null, has_photo: !!photos[i],
          cover_url: row.cover_url ?? null, occurred_at: row.occurred_at, created_at: new Date().toISOString(),
        };
        if (row.external_id) rec.ext = `${rec.source}|${row.external_id}`;
        const q = s.add(rec);
        q.onsuccess = () => { out.added++; out.ids.push(q.result); if (photos[i]) ps.put(photos[i], q.result); };
        q.onerror = (e) => { e.preventDefault(); e.stopPropagation(); }; // 중복은 건너뜀
      });
      return out;
    });
    ACTS = null;
    for (const id of r.ids) { const b = await get('photos', id); if (b) PHOTO_URLS.set(id, URL.createObjectURL(b)); }
    return r;
  }

  // ───────────── 음악 미리듣기·커버 (Apple iTunes 검색: 키 불필요) ─────────────
  const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)|\[.*?\]|feat\..*$/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  async function itunesLookup(title, artist) {
    if (!title) return null;
    const key = `m2:${norm(title)}|${norm(artist)}`;
    const hit = await kvGet(key);
    if (hit && Date.now() - hit.at < (hit.data ? 30 : 3) * 864e5) return hit.data;
    let found = null, failed = false;
    const nt = norm(title), na = norm(artist).slice(0, 6);
    outer: for (const country of ['US', 'JP']) {
      for (const [k, term] of [`${title} ${artist || ''}`, title].entries()) {
        try {
          const r = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: term.trim(), entity: 'song', limit: '10', country })}`);
          if (!r.ok) { failed = true; continue; }
          const list = (await r.json()).results || [];
          const artOk = (x) => !na || norm(x.artistName).includes(na) || na.includes(norm(x.artistName).slice(0, 6));
          // 가수 이름까지 넣어 찾은 결과는 가수 이름이 한글/영어로 달라도(프로미스나인 = fromis_9) 곡 제목이 같으면 맞는 곡
          const best = list.find((x) => norm(x.trackName) === nt && artOk(x))
            || (k === 0 && artist && list.find((x) => norm(x.trackName) === nt))
            || list.find((x) => norm(x.trackName).includes(nt) && artOk(x))
            || (k === 0 && artist && list.find((x) => norm(x.trackName).includes(nt) || nt.includes(norm(x.trackName))));
          if (best) { found = { preview: best.previewUrl || null, cover: best.artworkUrl100?.replace('100x100bb', '600x600bb') || null, url: best.trackViewUrl }; break outer; }
        } catch { failed = true; }
      }
    }
    if (!found && failed) return null;
    await kvSet(key, { data: found, at: Date.now() });
    return found;
  }
  async function enrich(tracks) {
    const queue = tracks.filter((t) => t && t.title);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let t; (t = queue.shift());) {
        const m = await itunesLookup(t.title, t.artist);
        if (m) { t.preview = m.preview; t.link = m.url; if (!t.cover) t.cover = m.cover; }
      }
    }));
  }


  // ───────────── 음악 사이트·유튜브 링크 → 곡 정보 ─────────────
  // 유튜브 / 유튜브 뮤직 / Spotify / Apple Music 링크, 또는 멜론·지니 등에서 '공유'한 글
  function parseYtTitle(raw, author) {
    let t = String(raw || '').replace(/\[[^\]]*\]|【[^】]*】/g, ' ').replace(/\s+/g, ' ').trim();
    let artist = '', title = '';
    let m = t.match(/^(.*?)\s*['‘’"“”]([^'‘’"“”]+)['‘’"“”]/);
    if (m && m[1].trim()) { artist = m[1]; title = m[2]; }
    else if ((m = t.match(/^(.+?)\s+[-–_|]\s+(.+)$/))) { artist = m[1]; title = m[2]; }
    else title = t;
    title = title.replace(/\((?:official|mv|m\/v|music video|lyric|lyrics|audio|performance|dance|live|visualizer|teaser)[^)]*\)/gi, '')
      .replace(/\b(official\s*(music\s*)?video|official\s*mv|m\/v|mv|music video|lyric video|performance video|special video|visualizer)\b/gi, '').replace(/\s+/g, ' ').trim();
    artist = (artist || String(author || '').replace(/\s*-\s*Topic$/i, '').replace(/(official|vevo)$/i, '')).trim();
    return { title: title || t, artist };
  }
  async function itunesTop(term) {
    try {
      const r = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term, entity: 'song', limit: '5', country: 'US' })}`);
      const x = ((await r.json()).results || [])[0];
      return x && { title: x.trackName, artist: x.artistName, album: x.collectionName, cover: x.artworkUrl100?.replace('100x100bb', '600x600bb'), preview: x.previewUrl, link: x.trackViewUrl };
    } catch { return null; }
  }
  async function resolveLink(text) {
    text = String(text || '').trim();
    if (!text) throw new HttpError(400, '링크나 곡 이름을 넣어 주세요');
    const url = (text.match(/https?:\/\/\S+/) || [])[0] || '';
    // 유튜브 · 유튜브 뮤직: 영상 그대로 전곡 재생
    const yt = text.match(/(?:youtube\.com\/(?:watch\?(?:[^ ]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
    if (yt) {
      const id = yt[1];
      let info = {};
      try { info = await (await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)).json(); } catch {}
      const { title, artist } = parseYtTitle(info.title, info.author_name);
      const song = title ? await itunesTop(`${title} ${artist}`) : null; // 정사각형 앨범 커버 찾기
      const same = song && norm(song.title).includes(norm(title).slice(0, 6));
      return { title: title || '유튜브 영상', artist, cover: (same && song.cover) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, youtube: id, link: `https://www.youtube.com/watch?v=${id}`, videoTitle: info.title || '', source: 'youtube' };
    }
    // Spotify 링크
    const sp = url.match(/open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/(\w+)/);
    if (sp) {
      let info = {};
      try { info = await (await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`)).json(); } catch {}
      const song = info.title ? await itunesTop(info.title) : null;
      return { title: info.title || song?.title || 'Spotify 곡', artist: song?.artist || '', cover: info.thumbnail_url || song?.cover, preview: song?.preview, link: url, source: 'spotify-link' };
    }
    // Apple Music 링크
    const am = url.match(/music\.apple\.com\/.*?(?:[?&]i=(\d+)|\/song\/[^/]+\/(\d+))/);
    if (am) {
      for (const country of ['KR', 'US']) {
        const x = ((await (await fetch(`https://itunes.apple.com/lookup?id=${am[1] || am[2]}&country=${country}`)).json()).results || [])[0];
        if (x) return { title: x.trackName, artist: x.artistName, cover: x.artworkUrl100?.replace('100x100bb', '600x600bb'), preview: x.previewUrl, link: url, source: 'apple' };
      }
    }
    // 멜론·지니·벅스·FLO 등: 공유한 글 속 곡 이름으로 찾기
    const q = text.replace(/https?:\/\/\S+/g, ' ').replace(/\[[^\]]*\]|【[^】]*】/g, ' ')
      .replace(/(멜론|Melon|지니|Genie|벅스|Bugs|FLO|플로|바이브|VIBE|YouTube Music|유튜브 뮤직|에서 (들어|감상해|확인해) ?보세요|이 곡을|공유|노래|듣기)/gi, ' ').replace(/[-–|·•]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) throw new HttpError(400, '링크만으로는 곡을 찾지 못했어요. 곡 제목을 함께 넣어 주세요');
    const song = await itunesTop(q);
    if (!song) throw new HttpError(404, `'${q}' 곡을 찾지 못했어요`);
    return { ...song, link: url || song.link, source: 'search' };
  }

  // ───────────── 연동 ─────────────
  const ints = () => kvGet('integrations', {});
  async function saveInt(p, data) { const all = await ints(); all[p] = data; await kvSet('integrations', all); }

  async function syncLastfm() {
    if (!CONFIG.lastfmApiKey) throw new HttpError(400, 'Last.fm 키가 설정되지 않았어요 (config.js)');
    const data = (await ints()).lastfm;
    if (!data) throw new HttpError(400, '먼저 Last.fm 아이디를 연결해 주세요');
    const tag = await makeTagger();
    const rows = [];
    let maxUts = data.from || 0;
    for (let page = 1; page <= 10; page++) {
      const j = await (await fetch(`https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(data.username)}&api_key=${CONFIG.lastfmApiKey}&format=json&limit=200&page=${page}` + (data.from ? `&from=${data.from + 1}` : ''))).json();
      if (j.error) throw new HttpError(400, `Last.fm: ${j.message}`);
      for (const t of [].concat(j.recenttracks?.track || [])) {
        if (t['@attr']?.nowplaying || !t.date) continue;
        const uts = Number(t.date.uts);
        maxUts = Math.max(maxUts, uts);
        const artist = t.artist?.['#text'] || t.artist?.name;
        rows.push({ kind: 'music', title: t.name, artist, detail: t.album?.['#text'] || null, source: 'lastfm', external_id: `${uts}|${t.name}`,
          occurred_at: new Date(uts * 1000).toISOString(), cover_url: t.image?.find((i) => i.size === 'large')?.['#text'] || null, favorite_id: tag(artist, t.name) });
      }
      if (page >= Number(j.recenttracks?.['@attr']?.totalPages || 1)) break;
    }
    const { added } = await bulkAdd(rows);
    await saveInt('lastfm', { ...data, from: maxUts, last_synced_at: new Date().toISOString() });
    return added;
  }

  // Spotify: 비밀키 없이 기기에서 바로 로그인하는 방식(PKCE)
  async function spotifyToken(body) {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ ...body, client_id: CONFIG.spotifyClientId }),
    });
    const j = await r.json();
    if (!r.ok) throw new HttpError(400, `Spotify: ${j.error_description || j.error}`);
    return j;
  }
  async function spotifyGet(d, url) {
    if (Date.now() > d.exp - 60000) {
      const t = await spotifyToken({ grant_type: 'refresh_token', refresh_token: d.refresh });
      Object.assign(d, { access: t.access_token, refresh: t.refresh_token || d.refresh, exp: Date.now() + t.expires_in * 1000 });
      await saveInt('spotify', d);
    }
    const r = await fetch(`https://api.spotify.com/v1${url}`, { headers: { Authorization: `Bearer ${d.access}` } });
    if (r.status === 401 || r.status === 403) throw new HttpError(400, 'Spotify 연결이 끊겼어요. 다시 연결해 주세요');
    if (!r.ok) throw new HttpError(400, `Spotify 오류 (${r.status})`);
    return r.json();
  }
  // 지금 음악 앱에서 재생 중인 곡 (Spotify 우선, 없으면 Last.fm)
  async function spotifyRaw(d, method, url, body) {
    if (Date.now() > d.exp - 60000) await spotifyGet(d, '/me'); // 토큰 새로 받기
    return fetch(`https://api.spotify.com/v1${url}`, { method, headers: { Authorization: `Bearer ${d.access}`, 'Content-Type': 'application/json' }, body });
  }
  const LASTFM_BLANK = /2a96cbd8b46e442fc41c2b86b821562f/;
  async function nowPlaying() {
    const it = await ints();
    if (it.spotify) {
      const r = await spotifyRaw(it.spotify, 'GET', '/me/player/currently-playing');
      if (r.status === 401 || r.status === 403) throw new HttpError(400, 'Spotify를 다시 연결해 주세요 (지금 재생 중 권한 필요)');
      if (r.ok && r.status !== 204) {
        const j = await r.json();
        if (j.item && j.currently_playing_type === 'track') {
          return { id: j.item.id, title: j.item.name, artist: j.item.artists.map((a) => a.name).join(', '), album: j.item.album?.name,
            cover: j.item.album?.images?.[0]?.url, playing: !!j.is_playing, progress: j.progress_ms, duration: j.item.duration_ms, source: 'spotify', canControl: true, at: Date.now() };
        }
      }
    }
    if (it.lastfm && CONFIG.lastfmApiKey) {
      const j = await (await fetch(`https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(it.lastfm.username)}&api_key=${CONFIG.lastfmApiKey}&format=json&limit=1`)).json();
      const t = [].concat(j.recenttracks?.track || [])[0];
      if (t?.['@attr']?.nowplaying) {
        const artist = t.artist?.['#text'] || t.artist?.name;
        let cover = t.image?.find((i) => i.size === 'extralarge')?.['#text'];
        if (!cover || LASTFM_BLANK.test(cover)) cover = (await itunesLookup(t.name, artist))?.cover || null;
        return { id: `${t.name}|${artist}`, title: t.name, artist, cover, playing: true, source: 'lastfm', canControl: false, at: Date.now() };
      }
    }
    return null;
  }
  // ───── Spotify Premium: 정확한 곡을 내 기기(Spotify 앱·이 브라우저·휴대폰)에서 바로 틀기 ─────
  const nz = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  async function spotifyFind(d, title, artist) {
    for (const q of [`track:${title} artist:${artist}`, `${title} ${artist}`, title]) {
      if (!q.trim()) continue;
      const r = await spotifyRaw(d, 'GET', `/search?${new URLSearchParams({ q, type: 'track', limit: '8' })}`);
      if (!r.ok) continue;
      const items = (await r.json()).tracks?.items || [];
      const T = nz(title), A = nz(artist);
      const hit = items.find((x) => nz(x.name) === T && (!A || x.artists.some((y) => nz(y.name).includes(A.slice(0, 5)) || A.includes(nz(y.name).slice(0, 5)))))
        || items.find((x) => nz(x.name) === T) || items.find((x) => nz(x.name).includes(T) || T.includes(nz(x.name)));
      if (hit) return hit;
    }
    return null;
  }
  async function spotifyPlay({ title, artist, deviceId, prefer }) {
    const d = (await ints()).spotify;
    if (!d) throw new HttpError(400, 'Spotify가 연결되어 있지 않아요');
    const tr = await spotifyFind(d, title || '', artist || '');
    if (!tr) return { ok: false, notFound: true, error: 'Spotify에서 이 곡을 찾지 못했어요' };
    let dev = deviceId;
    let devices = [];
    if (!dev) {
      const r = await spotifyRaw(d, 'GET', '/me/player/devices');
      devices = r.ok ? (await r.json()).devices || [] : [];
      const usable = devices.filter((x) => !x.is_restricted);
      dev = (prefer === 'computer' && usable.find((x) => x.type === 'Computer' && x.name !== '덕질로그'))?.id
        || usable.find((x) => x.is_active)?.id || usable.find((x) => x.type === 'Computer' && x.name !== '덕질로그')?.id || usable.find((x) => x.type === 'Smartphone')?.id || usable[0]?.id;
    }
    const track = { uri: tr.uri, title: tr.name, artist: tr.artists.map((x) => x.name).join(', '), cover: tr.album?.images?.[0]?.url || null, duration: tr.duration_ms };
    if (!dev) return { ok: false, noDevice: true, track, error: 'Spotify 앱이 켜져 있지 않아요' };
    const r = await spotifyRaw(d, 'PUT', `/me/player/play?device_id=${encodeURIComponent(dev)}`, JSON.stringify({ uris: [tr.uri] }));
    if (r.status === 403) return { ok: false, premium: true, track, error: 'Spotify Premium 계정에서만 여기서 틀 수 있어요' };
    if (r.status === 404) return { ok: false, noDevice: true, track, error: 'Spotify 앱이 켜져 있지 않아요' };
    if (!r.ok && r.status !== 204) return { ok: false, track, error: `Spotify 재생 실패 (${r.status})` };
    return { ok: true, track, device: devices.find((x) => x.id === dev)?.name || '' };
  }
  async function spotifyAccess() {
    const d = (await ints()).spotify;
    if (!d) throw new HttpError(400, 'Spotify가 연결되어 있지 않아요');
    if (Date.now() > d.exp - 60000) await spotifyGet(d, '/me');
    return { token: d.access };
  }
  async function control(action, playing, sec = 0, progress = 0) {
    const d = (await ints()).spotify;
    if (!d) throw new HttpError(400, 'Spotify가 연결되어 있지 않아요');
    if (action === 'seek') {
      const r = await spotifyRaw(d, 'PUT', `/me/player/seek?position_ms=${Math.max(0, Math.round(progress + sec * 1000))}`);
      if (!r.ok && r.status !== 204) throw new HttpError(400, `Spotify 이동 실패 (${r.status})`);
      return { ok: true };
    }
    const [m, u] = { toggle: playing ? ['PUT', '/me/player/pause'] : ['PUT', '/me/player/play'], next: ['POST', '/me/player/next'], prev: ['POST', '/me/player/previous'] }[action];
    const r = await spotifyRaw(d, m, u);
    if (r.status === 403) throw new HttpError(400, 'Spotify Premium에서만 여기서 조작할 수 있어요');
    if (!r.ok && r.status !== 204) throw new HttpError(400, `Spotify 조작 실패 (${r.status})`);
    return { ok: true };
  }

  async function syncSpotify(withTop = false) {
    const d = (await ints()).spotify;
    if (!d) throw new HttpError(400, '먼저 Spotify를 연결해 주세요');
    const j = await spotifyGet(d, `/me/player/recently-played?limit=50${d.after ? `&after=${d.after}` : ''}`);
    const tag = await makeTagger();
    const rows = (j.items || []).map((it) => {
      const artist = it.track.artists.map((a) => a.name).join(', ');
      return { kind: 'music', title: it.track.name, artist, detail: it.track.album?.name, source: 'spotify', external_id: `${toIso(it.played_at)}|${it.track.name}`,
        occurred_at: toIso(it.played_at), cover_url: it.track.album?.images?.[1]?.url || it.track.album?.images?.[0]?.url || null, favorite_id: tag(artist, it.track.name) };
    });
    if (j.cursors?.after) d.after = Number(j.cursors.after);
    if (withTop || !d.top || Date.now() - (d.top.at || 0) > 864e5) {
      const [tracks, artists] = await Promise.all([spotifyGet(d, '/me/top/tracks?time_range=long_term&limit=20'), spotifyGet(d, '/me/top/artists?time_range=long_term&limit=10')]);
      d.top = {
        at: Date.now(),
        tracks: tracks.items.map((t) => ({ title: t.name, artist: t.artists.map((a) => a.name).join(', '), album: t.album?.name, cover: t.album?.images?.[1]?.url || t.album?.images?.[0]?.url })),
        artists: artists.items.map((a) => ({ name: a.name })),
      };
    }
    const { added } = await bulkAdd(rows);
    d.last_synced_at = new Date().toISOString();
    await saveInt('spotify', d);
    return added;
  }

  // 덕질을 시작한 날: 입덕일·첫 기록·앱을 처음 연 날 중 가장 이른 날
  async function startDate(all, favs) {
    const c = [];
    favs.forEach((f) => f.since && c.push(new Date(f.since)));
    const pr = await kvGet('profile', {});
    if (pr.startedAt) c.push(new Date(pr.startedAt));
    const ok = c.filter((d) => !isNaN(d));
    return ok.length ? new Date(Math.min(...ok)).toISOString() : new Date().toISOString();
  }

  // ───────────── 연말결산 계산 ─────────────
  async function recap(year) {
    const all = await acts();
    const Y = all.filter((a) => new Date(a.occurred_at).getFullYear() === year);
    const music = Y.filter((a) => a.kind === 'music');
    const favs = await getAll('favorites');
    const counts = {};
    Y.forEach((a) => (counts[a.kind] = (counts[a.kind] || 0) + 1));
    const days = new Set(Y.map((a) => localDay(a.occurred_at))).size;
    const spending = Y.reduce((s, a) => s + (a.amount || 0), 0);

    const favTop = groupCount(Y.filter((a) => a.favorite_id), (a) => a.favorite_id)[0];
    const topFav = favTop && favs.find((f) => f.id === favTop[0]);
    const favPhoto = topFav && favTop[1].items.filter((a) => a.has_photo).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))[0];

    const sp = (await ints()).spotify?.top;
    const songs = groupCount(music, (a) => `${a.title}\u0000${a.artist || ''}`).map(([, e]) => ({
      title: e.items[0].title, artist: e.items[0].artist, cover: e.items.find((x) => x.cover_url)?.cover_url || null, n: e.n,
    }));
    let topSong = songs[0] || null;
    if ((!topSong || topSong.n < 3) && sp?.tracks?.[0]) topSong = { ...sp.tracks[0], n: null };
    const albumG = groupCount(music.filter((a) => a.detail), (a) => `${a.detail}\u0000${a.artist || ''}`)[0];
    let topAlbum = null, albumTracks = [];
    if (albumG) {
      const [name, artist] = albumG[0].split('\u0000');
      topAlbum = { name, artist, cover: albumG[1].items.find((x) => x.cover_url)?.cover_url || null };
      albumTracks = groupCount(albumG[1].items, (a) => a.title).slice(0, 7).map(([title, e]) => ({ title, artist, n: e.n }));
    } else if (sp?.tracks?.length) {
      const t = sp.tracks[0];
      topAlbum = { name: t.album, artist: t.artist, cover: t.cover };
      albumTracks = sp.tracks.filter((x) => x.album === t.album).slice(0, 7).map((x) => ({ title: x.title, artist: x.artist, n: null }));
    }
    let topArtists = groupCount(music.filter((a) => a.artist), (a) => a.artist).slice(0, 3).map(([name, e]) => ({ name, n: e.n }));
    if (!topArtists.length && sp?.artists) topArtists = sp.artists.slice(0, 3).map((a) => ({ name: a.name, n: null }));

    const latest = (kind) => Y.filter((a) => a.kind === kind).sort((a, b) => (b.has_photo - a.has_photo) || ((b.amount || 0) - (a.amount || 0)) || b.occurred_at.localeCompare(a.occurred_at))[0];
    const photo = Y.filter((a) => a.has_photo).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))[0];
    const monthly = Array.from({ length: 12 }, (_, i) => ({ m: i + 1, n: 0 }));
    Y.forEach((a) => monthly[new Date(a.occurred_at).getMonth()].n++);
    const years = [...new Set([year, ...all.map((a) => new Date(a.occurred_at).getFullYear())])].sort((a, b) => b - a);

    let playlist = songs.slice(0, 10).map(({ title, artist, cover, n }) => ({ title, artist, cover, n }));
    if (playlist.length < 3 && sp?.tracks?.length) playlist = sp.tracks.slice(0, 10).map((t) => ({ title: t.title, artist: t.artist, cover: t.cover, n: null }));
    const songObj = topSong && { title: topSong.title, artist: topSong.artist, cover: topSong.cover };
    const albumObj = topAlbum && { title: albumTracks[0]?.title, artist: topAlbum.artist, cover: topAlbum.cover };
    await enrich([...playlist, ...albumTracks, songObj, albumObj].filter(Boolean));
    if (topAlbum) topAlbum.cover ||= albumObj.cover;

    const e = latest('event'), v = latest('video'), g = latest('goods'), mm = latest('memo');
    const profile = await kvGet('profile', {});
    return {
      year, years, nick: profile.nick || '나의 덕질', settings: await kvGet(`recap:${year}`, {}), playlist,
      stats: { total: Y.length, days, spending, counts, favCount: favs.length, monthly, startDate: await startDate(all, favs) },
      auto: {
        fav: topFav && { title: topFav.name, sub: `${favTop[1].n}개 기록`, photo: favPhoto?.id || null, color: topFav.color },
        song: songObj && { title: songObj.title, sub: songObj.artist, cover: songObj.cover, n: topSong.n, preview: songObj.preview, link: songObj.link },
        album: topAlbum && { title: topAlbum.name, sub: topAlbum.artist, cover: topAlbum.cover, tracks: albumTracks },
        artists: topArtists,
        off: e && { title: e.title, sub: e.detail, date: e.occurred_at, photo: e.has_photo ? e.id : null },
        photo: photo && { title: photo.detail || '', photo: photo.id, date: photo.occurred_at },
        video: v && { title: v.title, sub: v.detail, photo: v.has_photo ? v.id : null },
        goods: g && { title: g.title, sub: g.amount ? `${g.amount.toLocaleString()}원` : g.detail, photo: g.has_photo ? g.id : null },
        memo: mm && { title: mm.title, sub: mm.detail },
      },
    };
  }

  // ───────────── 백업 / 복원 (기기를 바꾸거나 다른 기기로 옮길 때) ─────────────
  const blobToDataUrl = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  async function backup() {
    const photos = {};
    for (const a of await acts()) if (a.has_photo) { const b = await get('photos', a.id); if (b) photos[a.id] = await blobToDataUrl(b); }
    const kv = {};
    await tx('kv', 'readonly', (t) => new Promise((res) => {
      const c = t.objectStore('kv').openCursor();
      c.onsuccess = () => { const cur = c.result; if (!cur) return res(); if (!String(cur.key).startsWith('m:')) kv[cur.key] = cur.value; cur.continue(); };
    }));
    return { app: 'fandom-log', version: 1, exported_at: new Date().toISOString(), favorites: await getAll('favorites'), activities: await acts(), kv, photos };
  }
  async function restore(data) {
    if (data?.app !== 'fandom-log') throw new HttpError(400, '덕질로그 백업 파일이 아니에요');
    await wipe();
    await tx(['favorites', 'activities', 'photos', 'kv'], 'readwrite', (t) => {
      data.favorites.forEach((f) => t.objectStore('favorites').put(f));
      data.activities.forEach((a) => t.objectStore('activities').put(a));
      Object.entries(data.kv || {}).forEach(([k, v]) => t.objectStore('kv').put(v, k));
    });
    for (const [id, url] of Object.entries(data.photos || {})) await put('photos', await (await fetch(url)).blob(), Number(id));
    ACTS = null;
    await loadPhotoUrls();
  }
  async function wipe() {
    await tx(['favorites', 'activities', 'photos', 'kv'], 'readwrite', (t) => { ['favorites', 'activities', 'photos', 'kv'].forEach((s) => t.objectStore(s).clear()); });
    ACTS = null;
    PHOTO_URLS.forEach((u) => URL.revokeObjectURL(u));
    PHOTO_URLS.clear();
  }
  async function loadPhotoUrls() {
    await tx('photos', 'readonly', (t) => new Promise((res) => {
      const c = t.objectStore('photos').openCursor();
      c.onsuccess = () => { const cur = c.result; if (!cur) return res(); PHOTO_URLS.set(Number(cur.key), URL.createObjectURL(cur.value)); cur.continue(); };
    }));
  }

  // ───────────── 길 찾기 (예전 서버 주소 그대로) ─────────────
  async function route(req) {
    const url = new URL(req.url);
    const p = url.pathname, M = req.method, Q = url.searchParams;
    const body = async () => (req.headers.get('content-type') || '').includes('json') ? req.json() : {};
    let m;

    if (p === '/api/me' && M === 'GET') {
      const it = await ints(), profile = await kvGet('profile', {});
      if (!profile.startedAt) { profile.startedAt = new Date().toISOString(); await kvSet('profile', profile); } // 앱을 처음 연 날
      return { display_name: profile.nick || '', integrations: Object.fromEntries(Object.entries(it).map(([k, v]) => [k, { connected: true, last_synced_at: v.last_synced_at, username: v.username, hasTop: !!v.top }])),
        available: { spotify: !!CONFIG.spotifyClientId, lastfm: !!CONFIG.lastfmApiKey } };
    }
    if (p === '/api/me' && M === 'PUT') { const b = await body(); await kvSet('profile', { ...(await kvGet('profile', {})), nick: String(b.display_name || '').slice(0, 40) }); return { ok: true }; }
    if (p === '/api/me' && M === 'DELETE') { await wipe(); return { ok: true }; }

    if (p === '/api/favorites' && M === 'GET') {
      const all = await acts();
      return (await getAll('favorites')).map((f) => ({ ...f, count: all.filter((a) => a.favorite_id === f.id).length }));
    }
    if (p === '/api/favorites' && M === 'POST') {
      const { name, aliases = '', color = '#f2a7c3', since = null } = await body();
      if (!name?.trim()) throw new HttpError(400, '이름을 입력해 주세요');
      const id = await put('favorites', { name: name.trim(), aliases, color, since: since || null, created_at: new Date().toISOString() });
      const tag = await makeTagger();
      const changed = [];
      for (const a of await acts()) if (!a.favorite_id) { const f = tag(a.artist, a.title); if (f) changed.push({ ...a, favorite_id: f }); }
      await tx('activities', 'readwrite', (t) => changed.forEach((a) => t.objectStore('activities').put(a)));
      const retagged = changed.length;
      ACTS = null;
      return { id, retagged };
    }
    if ((m = p.match(/^\/api\/favorites\/(\d+)$/)) && M === 'DELETE') {
      const id = Number(m[1]);
      await del('favorites', id);
      const changed = (await acts()).filter((a) => a.favorite_id === id).map((a) => ({ ...a, favorite_id: null }));
      await tx('activities', 'readwrite', (t) => changed.forEach((a) => t.objectStore('activities').put(a)));
      ACTS = null;
      return { ok: true };
    }

    if (p === '/api/activities' && M === 'GET') {
      const favs = new Map((await getAll('favorites')).map((f) => [f.id, f]));
      const kind = Q.get('kind'), fav = Number(Q.get('favorite')), before = Q.get('before'), search = (Q.get('search') || '').toLowerCase();
      const limit = Math.min(Number(Q.get('limit')) || 50, 300);
      return (await acts())
        .filter((a) => (!kind || a.kind === kind) && (!fav || a.favorite_id === fav) && (!before || a.occurred_at < before) && (!Q.get('has_photo') || a.has_photo)
          && (!search || [a.title, a.artist, a.detail].some((x) => (x || '').toLowerCase().includes(search))))
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, limit)
        .map((a) => ({ ...a, image_path: a.has_photo ? 'local' : null, favorite_name: favs.get(a.favorite_id)?.name, favorite_color: favs.get(a.favorite_id)?.color }));
    }
    if (p === '/api/activities' && M === 'POST') {
      const fd = await req.formData();
      const b = Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string'));
      const files = fd.getAll('photos').filter((f) => typeof f !== 'string');
      const kind = KINDS.includes(b.kind) ? b.kind : 'memo';
      const tag = await makeTagger();
      const base = { kind, favorite_id: b.favorite_id ? Number(b.favorite_id) : tag(b.artist, b.title), artist: b.artist?.trim() || null, detail: b.detail?.trim() || null, amount: b.amount ? Number(b.amount) : null };
      if (files.length) {
        const dates = JSON.parse(b.file_dates || '[]');
        const rows = files.map((f, i) => ({ ...base, kind: kind === 'memo' ? 'photo' : kind, title: b.title?.trim() || f.name, source: 'upload', occurred_at: toIso(b.occurred_at || dates[i]) }));
        return bulkAdd(rows, files);
      }
      if (!b.title?.trim()) throw new HttpError(400, '제목을 입력해 주세요');
      return bulkAdd([{ ...base, title: b.title.trim(), occurred_at: toIso(b.occurred_at) }]);
    }
    if ((m = p.match(/^\/api\/activities\/(\d+)$/)) && M === 'DELETE') {
      const id = Number(m[1]);
      await tx(['activities', 'photos'], 'readwrite', (t) => { t.objectStore('activities').delete(id); t.objectStore('photos').delete(id); });
      if (PHOTO_URLS.has(id)) { URL.revokeObjectURL(PHOTO_URLS.get(id)); PHOTO_URLS.delete(id); }
      ACTS = null;
      return { ok: true };
    }

    if (p === '/api/recap' && M === 'GET') return recap(Number(Q.get('year')) || new Date().getFullYear());
    if ((m = p.match(/^\/api\/recap\/(\d+)$/)) && M === 'PUT') { await kvSet(`recap:${m[1]}`, await body()); return { ok: true }; }
    if (p === '/api/music/lookup') return (await itunesLookup(Q.get('title'), Q.get('artist'))) || {};

    if (p === '/api/import/spotify-history' && M === 'POST') {
      const fd = await req.formData();
      const tag = await makeTagger();
      const rows = [];
      for (const f of fd.getAll('files')) {
        let list;
        try { list = JSON.parse(await f.text()); } catch { throw new HttpError(400, `${f.name}: 기록 파일이 아니에요`); }
        if (!Array.isArray(list)) continue;
        for (const e of list) {
          const title = e.master_metadata_track_name ?? e.trackName, artist = e.master_metadata_album_artist_name ?? e.artistName;
          const ms = e.ms_played ?? e.msPlayed ?? 0, when = e.ts ?? (e.endTime && e.endTime.replace(' ', 'T') + ':00Z');
          if (!title || !when || ms < 30000) continue;
          rows.push({ kind: 'music', title, artist, source: 'spotify', occurred_at: toIso(when), detail: e.master_metadata_album_album_name || null, external_id: `${toIso(when)}|${title}`, favorite_id: tag(artist, title) });
        }
      }
      return { parsed: rows.length, added: (await bulkAdd(rows)).added };
    }
    if (p === '/api/integrations/lastfm' && M === 'POST') {
      const username = String((await body()).username || '').trim();
      if (!username) throw new HttpError(400, 'Last.fm 아이디를 입력해 주세요');
      await saveInt('lastfm', { username, from: 0 });
      return { added: await syncLastfm() };
    }
    if (p === '/api/integrations/lastfm/sync') return { added: await syncLastfm() };
    if (p === '/api/integrations/spotify/connect' && M === 'POST') {
      const { code, verifier, redirect_uri } = await body();
      const t = await spotifyToken({ grant_type: 'authorization_code', code, redirect_uri, code_verifier: verifier });
      await saveInt('spotify', { access: t.access_token, refresh: t.refresh_token, exp: Date.now() + t.expires_in * 1000, after: 0 });
      return { added: await syncSpotify(true) };
    }
    if (p === '/api/integrations/spotify/sync') return { added: await syncSpotify() };
    if (p === '/api/now') return { now: await nowPlaying() };
    if (p === '/api/now/control' && M === 'POST') { const b = await body(); return control(b.action, b.playing, b.sec, b.progress); }
    if (p === '/api/spotify/play' && M === 'POST') return spotifyPlay(await body());
    if (p === '/api/spotify/token') return spotifyAccess();
    if (p === '/api/music/resolve') return resolveLink(Q.get('text'));
    if (p === '/api/music/search') {
      // 노래 검색 (Apple 음악 목록) — 올해의 노래 고르기용
      const r = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: Q.get('q') || '', entity: 'song', limit: '25', country: 'US' })}`);
      const list = (await r.json()).results || [];
      return list.map((x) => ({ title: x.trackName, artist: x.artistName, album: x.collectionName, cover: x.artworkUrl100?.replace('100x100bb', '600x600bb'), preview: x.previewUrl, link: x.trackViewUrl }));
    }
    if ((m = p.match(/^\/api\/integrations\/(\w+)$/)) && M === 'DELETE') { const all = await ints(); delete all[m[1]]; await kvSet('integrations', all); return { ok: true }; }

    if (p === '/api/backup') return backup();
    if (p === '/api/restore' && M === 'POST') { await restore(JSON.parse(await (await req.formData()).get('file').text())); return { ok: true }; }
    throw new HttpError(404, '없는 기능이에요');
  }

  async function handle(req) {
    try { return json(await route(req)); } catch (e) {
      if (!e.status) console.error(e);
      return json({ error: e.status ? e.message : (e.name === 'QuotaExceededError' ? '기기 저장 공간이 부족해요' : '오류가 발생했어요') }, e.status || 500);
    }
  }

  window.LocalServer = {
    handle,
    photoUrl: (id) => PHOTO_URLS.get(Number(id)) || '',
    async init() {
      await openDB();
      await loadPhotoUrls();
      navigator.storage?.persist?.().catch(() => {}); // 브라우저가 저장 공간을 함부로 지우지 않게 요청
    },
  };
})();
