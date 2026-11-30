// ═══════ 연말결산 바탕화면 그리기: Mac / iPhone / Android ═══════
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // 배경화면: [그라데이션, 형광펜 색, 어두운지]
  const WALLS = [
    ['radial-gradient(circle at 18% 15%, #f3f7ff 0%, rgba(243,247,255,0) 45%), radial-gradient(circle at 82% 88%, #8db0ea 0%, rgba(141,176,234,0) 55%), linear-gradient(155deg, #d6e4fa 0%, #a6c2ee 100%)', '#a9c3ee'],
    ['radial-gradient(circle at 18% 15%, #fff3f7 0%, rgba(255,243,247,0) 45%), radial-gradient(circle at 82% 88%, #ec97b4 0%, rgba(236,151,180,0) 55%), linear-gradient(155deg, #fde0e9 0%, #f0b5c9 100%)', '#f3b8cc'],
    ['radial-gradient(circle at 18% 15%, #f6f2ff 0%, rgba(246,242,255,0) 45%), radial-gradient(circle at 82% 88%, #a28ee3 0%, rgba(162,142,227,0) 55%), linear-gradient(155deg, #e5dcfb 0%, #c0aff0 100%)', '#c6b5f2'],
    ['radial-gradient(circle at 18% 15%, #f0fcf6 0%, rgba(240,252,246,0) 45%), radial-gradient(circle at 82% 88%, #86cdb0 0%, rgba(134,205,176,0) 55%), linear-gradient(155deg, #d9f3e7 0%, #a9ddc7 100%)', '#ade0ca'],
    ['radial-gradient(circle at 18% 15%, #fff9f1 0%, rgba(255,249,241,0) 45%), radial-gradient(circle at 82% 88%, #e9b787 0%, rgba(233,183,135,0) 55%), linear-gradient(155deg, #fde9d5 0%, #f0cba5 100%)', '#f2d0ad'],
    ['radial-gradient(circle at 18% 15%, #fffdf2 0%, rgba(255,253,242,0) 45%), radial-gradient(circle at 82% 88%, #efc95a 0%, rgba(239,201,90,0) 55%), linear-gradient(155deg, #fdf5cf 0%, #f4dc8a 100%)', '#f6dd8c'],
    ['radial-gradient(circle at 15% 85%, #f6c1d1 0%, rgba(246,193,209,0) 45%), radial-gradient(circle at 85% 15%, #bcd2f7 0%, rgba(188,210,247,0) 50%), linear-gradient(155deg, #e9e2fb 0%, #fbe4ee 100%)', '#e8c3dc'],
    ['radial-gradient(circle at 18% 12%, #3e4c86 0%, rgba(62,76,134,0) 50%), radial-gradient(circle at 85% 92%, #4d3474 0%, rgba(77,52,116,0) 55%), linear-gradient(155deg, #1f2549 0%, #10132a 100%)', '#5b4a9a', true],
    ['linear-gradient(165deg, #2a2440 0%, #5b4677 55%, #c98aa2 100%)', '#8a5f86', true],
    ['radial-gradient(circle at 18% 15%, #ffffff 0%, rgba(255,255,255,0) 45%), radial-gradient(circle at 82% 88%, #dcdde4 0%, rgba(220,221,228,0) 55%), linear-gradient(155deg, #fbfbfc 0%, #e8e9ee 100%)', '#dcdde4', false, true],
    ['radial-gradient(circle at 100% 100%, #9c9ca4 0%, rgba(156,156,164,.3) 18%, rgba(156,156,164,0) 42%), linear-gradient(160deg, #09090b 0%, #131316 70%, #1d1d21 100%)', '#4a4a52', true],
  ];

  const LABEL = {
    profile: '프로필', fav: '올해의 최애', song: '올해의 노래', album: '올해의 노래 · 플레이리스트', off: '올해의 오프',
    photo: '올해의 사진', video: '올해의 직캠', goods: '올해의 굿즈', memo: '올해 최고의 순간', rank: '많이 들은 아티스트', folders: '내 폴더',
  };

  // 위젯 배치 (CSS grid-area: 줄시작 / 칸시작 / 줄끝 / 칸끝)
  const WIDE = { profile: '1/1/3/3', fav: '1/3/4/5', album: '1/5/4/8', photo: '3/1/6/3', video: '4/3/6/5', folders: '4/5/6/8', memo: '1/8/5/9', off: '5/8/6/9' };
  const LAYOUT = {
    mac: WIDE, win: WIDE,
    tab: { ...WIDE, folders: undefined, goods: '4/5/6/8' }, // 갤럭시 탭은 폴더 대신 굿즈
    ipad: { profile: '1/1/2/3', fav: '1/3/3/5', album: '2/1/4/3', off: '3/3/4/4', memo: '3/4/4/5', photo: '4/1/6/3', video: '4/3/6/5' },
    iphone: { profile: '1/1/2/3', album: '2/1/4/3', fav: '4/1/5/2', photo: '4/2/5/3' },
    android: { album: '1/1/3/3', fav: '3/1/4/2', photo: '3/2/4/3', profile: '4/1/5/3' },
  };
  for (const l of Object.values(LAYOUT)) for (const k of Object.keys(l)) if (!l[k]) delete l[k];
  LABEL.folders = '내 바탕화면';
  const COMPACT_OFF = { mac: true, win: true, tab: true }; // 칸이 작아서 사진 없이

  const DOCK = [['💕', 'linear-gradient(160deg,#ffd6e4,#ff8fb4)'], ['🎵', 'linear-gradient(160deg,#ff7a95,#fa2d48)'], ['📷', 'linear-gradient(160deg,#cfe6ff,#7fb6f5)'],
    ['🎤', 'linear-gradient(160deg,#c9f2e3,#5ccfa6)'], ['🛍️', 'linear-gradient(160deg,#fff1b8,#f7c948)'], ['🎬', 'linear-gradient(160deg,#d9d2ff,#8f7cf0)'],
    ['📝', 'linear-gradient(160deg,#fffdf0,#f3e7b2)'], ['🗓️', 'linear-gradient(160deg,#ffffff,#ecebef)'], ['✉️', 'linear-gradient(160deg,#bfe0ff,#4b9df2)']];

  // 기기: 크기, 저장 배율, 종류(노트북·패드·폰)
  const DEVICES = {
    iphone: { size: [390, 844], scale: 3, group: 'phone', name: 'iPhone' },
    android: { size: [412, 915], scale: 3, group: 'phone', name: 'Android' },
    ipad: { size: [820, 1180], scale: 2, group: 'pad', name: 'iPad' },
    tab: { size: [1280, 800], scale: 2, group: 'pad', name: '갤럭시 탭' },
    mac: { size: [1280, 800], scale: 2, group: 'laptop', name: 'MacBook' },
    win: { size: [1280, 720], scale: 2, group: 'laptop', name: 'Windows 노트북' },
  };
  const isWide = (d) => d === 'mac' || d === 'win' || d === 'tab';

  const imgUrl = (w) => {
    if (w?.crop) return w.crop; // 보일 부분을 맞춰 자른 사진
    if (w?.photo) return window.LocalServer.photoUrl(w.photo) || null; // 이 기기에 저장된 사진
    if (w?.cover) return w.cover;
    return null;
  };
  const bg = (url) => (url ? `<div class="bgimg" style="background-image:url('${esc(url)}')"></div>` : '<div class="plus">+</div>');
  const two = (n) => String(n).padStart(2, '0');

  function widget(id, W, ctx) {
    const w = W[id] || {};
    const area = `style="grid-area:${LAYOUT[ctx.device][id]}"`;
    const img = imgUrl(w);
    const tag = `<span class="tag" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>`;
    const photoCard = (cls, extra = '') => `<div class="w ${cls} ${img ? '' : 'noimg'}" data-w="${id}" ${area}>${bg(img)}${tag}${extra}
      <div class="cap">${w.title ? `<b>${esc(w.title)}</b>` : ''}${esc(w.sub || '')}</div></div>`;

    switch (id) {
      case 'fav': {
        const ms = [];
        if (!ms.length) return photoCard('w-fav'); // 최애 동그라미는 프로필의 '최애'에서만
        const max = isWide(ctx.device) ? 8 : 3;
        const circles = ms.slice(0, max).map((m, i) => `<span class="fv" data-act="fav-member" data-i="${i}"><span class="fv-c">${m.photo ? `<i style="background-image:url('${esc(m.photo)}')"></i>` : '♥'}</span><small>${esc(m.name || '이름')}</small></span>`).join('');
        return `<div class="w w-fav has-members ${img ? '' : 'noimg'}" data-w="fav" ${area}>${img ? bg(img) : ''}<span class="tag" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>
          <div class="fv-wrap"><div class="fv-row">${circles}${ms.length > max ? `<span class="fv more" data-act="fav-edit"><span class="fv-c">+${ms.length - max}</span><small>더 보기</small></span>` : ''}<span class="fv add" data-act="fav-add"><span class="fv-c">＋</span><small>추가</small></span></div></div></div>`;
      }
      case 'photo': case 'goods': return photoCard(`w-${id}`);
      case 'video': return photoCard('w-video', `${img ? '<div class="play">▶</div>' : ''}<div class="vbar"><i></i></div>`);

      case 'profile': {
        const nick = ctx.S.nick || ctx.D.nick;
        const avUrl = ctx.S.avatar && window.LocalServer.photoUrl(ctx.S.avatar);
        const av = avUrl ? `<div class="bgimg" style="background-image:url('${esc(avUrl)}')"></div>` : esc([...nick][0] || '♥');
        const st = ctx.D.stats;
        const day0 = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
        const from = ctx.S.startDay || st.startDate;
        const days = from ? Math.max(1, Math.round((day0(Date.now()) - day0(from)) / 864e5) + 1) : 1;
        const favN = (ctx.S.w?.fav?.members || []).length;
        return `<div class="w w-profile" data-w="profile" ${area}>
          <div class="pf-top"><div class="avatar">${av}</div><div style="min-width:0">
            <div class="pf-nick">${esc(nick)}</div><div class="pf-handle">${esc(ctx.S.handle || '@my.fandom.log')}</div></div></div>
          <div class="pf-stats two"><div data-act="pf-days"><b>${days.toLocaleString()}</b><span>덕질한 날</span></div><div class="pf-fav" data-act="fav-edit"><b>${favN}</b><span>최애 ＋</span></div></div>
          <div class="pf-quote"><span class="hl">${esc(ctx.S.quote || '올해 한마디')}</span></div></div>`;
      }

      case 'song': {
        // '올해의 노래' (내가 고른 곡) — 지금 재생 중인 곡은 '올해의 앨범' 자리의 음악 플레이어에 떠요
        const playIco = ctx.now?.playing && ctx.now.title === w.title ? '❚❚' : '▶';
        if (isWide(ctx.device)) {
          return `<div class="w w-song" data-w="song" ${area}>
            <div class="cover" style="width:44px;height:44px">${bg(img)}<span class="pbtn" data-act="song">${playIco}</span></div><span class="tag r" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>
            <div class="song-t">${esc(w.title || '곡 제목')}</div><div class="song-a">${esc(w.sub || '가수')}${w.n ? ` · ${w.n}번 재생` : ''}</div></div>`;
        }
        return `<div class="w w-song" data-w="song" ${area}>
          <div class="cover" style="width:62px;height:62px">${bg(img)}</div><span class="tag r" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>
          <div class="song-t">${esc(w.title || '곡 제목')}</div><div class="song-a">${esc(w.sub || '가수')}${w.n ? ` · ${w.n}번 재생` : ''}</div>
          <div class="ctrls"><span data-act="song" class="tg">${playIco} 듣기</span></div></div>`;
      }

      case 'album': {
        // 음악 플레이어 (스트리밍 앱처럼): 지금 재생 중 + 많이 들은 곡 / 재생목록 / 대기열
        const now = ctx.now;
        const SRC = { spotify: 'Spotify에서 재생 중', 'spotify-app': 'Spotify에서 재생 중', lastfm: 'Spotify에서 재생 중', youtube: 'YouTube', browser: '브라우저에서 재생 중', melon: '멜론에서 재생 중', app: '다른 앱에서 재생 중' };
        const song = W.song?.title ? W.song : W.album;
        const cimg = now ? imgUrl({ cover: now.cover }) : imgUrl(song);
        const name = now ? now.title : (song?.title || '들을 노래를 골라 보세요');
        const artist = now ? now.artist : (song?.sub || '검색하거나 재생목록에서 골라요');
        const qu = ctx.queue || { items: [] };
        const ENG = { spotify: 'Spotify', youtube: 'YouTube', preview: '미리듣기' };
        const nz = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        const same = (a, b) => !!nz(a) && nz(a) === nz(b);
        const kicker = now ? (qu.ctx && qu.label ? `${qu.label}${qu.engine ? ` · ${ENG[qu.engine]}` : ''}` : SRC[now.source] || qu.label || '재생 중') : (W.song?.title ? '올해의 노래' : '');
        const fmt = (ms) => { const x = Math.max(0, Math.round((ms || 0) / 1000)); return `${Math.floor(x / 60)}:${two(x % 60)}`; };
        const pct = now?.duration ? Math.min(100, (now.progress / now.duration) * 100) : 0;
        const pls = ctx.S.playlists || [];
        const act = pls.find((p) => p.id === ctx.S.activePl) || pls[0] || { id: 'pl1', name: '나의 플레이리스트', tracks: ctx.S.playlist || [] };
        const pl = act.tracks || [];
        const wide = isWide(ctx.device);
        const maxRows = wide ? 4 : ctx.device === 'ipad' ? 4 : 3;
        const tab = ['pl', 'q'].includes(ctx.S.musicTab) ? ctx.S.musicTab : 'top';
        const nextT = qu.items[0];
        // 한 줄: 번호(재생 중이면 움직이는 막대) · 커버 · 제목/가수 · 오른쪽
        const row = ({ act: a, i, t, on, right = '', del = '' }) => `<li class="sp-row ${on ? 'playing' : ''}" data-act="${a}" data-i="${esc(i)}">
            <span class="no">${on ? '<span class="eq"><i></i><i></i><i></i></span>' : ''}<b>${typeof right === 'number' ? '' : ''}</b></span>
            <span class="pl-c" style="${t.cover ? `background-image:url('${esc(t.cover)}')` : ''}"></span>
            <span class="tt">${esc(t.title)}<small>${esc(t.artist || '')}</small></span>${right}${del}</li>`;
        const numbered = (html, n) => html.replace('<b></b>', `<b>${n}</b>`);
        const delBtn = (a, i, title) => `<span class="q-del" data-act="${a}" data-i="${esc(i)}" title="${title}">${ICON.x}</span>`;
        const rows = pl.slice(0, maxRows).map((t, i) => numbered(row({ act: 'pl-play', i: `${act.id}:${i}`, t, on: now && (ctx.queueIndex === i || (ctx.queueIndex < 0 && same(now.title, t.title))), del: delBtn('pl-del', `${act.id}:${i}`, '이 재생목록에서 빼기') }), i + 1)).join('');
        const more = pl.length > maxRows ? `<li class="pl-more" data-act="pl-edit">${pl.length - maxRows}곡 더 보기</li>` : '';
        const qRows = qu.items.slice(0, maxRows).map((q) => numbered(row({ act: 'q-play', i: `${q.key}|${q.title}`, t: q, on: false, del: delBtn('q-del', `${q.key}|${q.title}`, '대기열에서 빼기') }).replace('sp-row', 'sp-row q-row'), '')).join('');
        const qMore = qu.items.length > maxRows ? `<li class="pl-more" data-act="tab-q">${qu.items.length - maxRows}곡 더</li>` : '';
        const top = (ctx.D.playlist || []).filter((t) => t.n).slice(0, maxRows);
        const topRows = top.map((t, i) => numbered(row({ act: 'top-play', i, t, on: now && same(now.title, t.title), right: `<span class="n">${t.n}회</span>` }), i + 1)).join('');
        const chip = (k, label) => `<span class="pl-tab sp-chip ${tab === k ? 'on' : ''}" data-act="tab-${k}">${label}</span>`;
        return `<div class="w w-album w-music sp ${now ? 'is-playing' : ''}" data-w="album" ${area}>
          <div class="mu-head">
            <div class="cover mu-cover" data-act="pick" title="노래 고르기">${bg(cimg)}</div>
            <div class="mu-info">
              ${kicker ? `<div class="al-kick">${esc(kicker)}</div>` : ''}<div class="al-name">${esc(name)}</div><div class="al-art">${esc(artist)}</div>
              ${now && nextT ? `<div class="q-line" data-act="tab-q"><span class="q-from">다음</span><span class="q-next">${esc(nextT.title)}<small> · ${esc(nextT.artist || '')}</small></span></div>` : ''}
            </div>
            <div class="mu-side">
              ${now ? `<span data-act="add-now" class="sp-ico" title="재생목록에 추가">${ICON.plus}</span>` : ''}
              <span data-act="pick" class="sp-ico mp-pick" title="노래 검색">${ICON.search}</span>
            </div>
          </div>
          <div class="mp">
            <div class="mp-ctrl">
              <span data-act="seek-back" class="sk" title="10초 뒤로">${ICON.back10}</span>
              <span data-act="prev" title="이전">${ICON.prev}</span>
              <span data-act="${now ? 'toggle' : 'song'}" class="big" title="${now?.playing ? '일시정지' : '재생'}">${now?.playing ? ICON.pause : ICON.play}</span>
              <span data-act="next" title="다음">${ICON.next}</span>
              <span data-act="seek-fwd" class="sk" title="10초 앞으로">${ICON.fwd10}</span>
            </div>
            <div class="mp-time" style="${now?.duration ? '' : 'visibility:hidden'}"><span data-np-el>${fmt(now?.progress)}</span><div class="mp-track"><i data-np-bar style="width:${pct}%"></i></div><span data-np-total>${fmt(now?.duration)}</span></div>
          </div>
          <div class="pl-head">${chip('top', '많이 들은 곡')}${chip('pl', esc(act.name))}${chip('q', `대기열${qu.items.length ? ` ${qu.items.length}` : ''}`)}
            ${tab === 'pl' ? `<span class="pl-tools"><span data-act="pl-lists" class="sp-ico sm" title="내 재생목록">${ICON.lib}</span><span data-act="pl-add" data-i="${esc(act.id)}" class="sp-ico sm" title="이 재생목록에 노래 추가">${ICON.plus}</span></span>` : ''}</div>
          ${tab === 'q'
            ? `${qu.label && now ? `<div class="sp-sub">이어서 재생 · ${esc(qu.label)}</div>` : ''}<ul class="pl">${qRows || `<li class="pl-empty">${now ? '다음에 나올 곡이 없어요' : '노래를 틀면 다음에 나올 곡이 여기에 보여요'}</li>`}${qMore}</ul>`
            : tab === 'top'
            ? `<ul class="pl">${topRows || '<li class="pl-empty">노래를 들을수록 여기에 쌓여요</li>'}</ul>`
            : `<ul class="pl">${rows || `<li class="pl-empty" data-act="pl-add" data-i="${esc(act.id)}">이 재생목록은 비어 있어요 · 노래 추가</li>`}${more}</ul>`}
        </div>`;
      }

      case 'folders': {
        // 내 바탕화면: 노트북 바탕화면의 폴더·파일을 진짜 아이콘으로. 누르면 자비스처럼 안이 펼쳐져요
        const f = ctx.folders || { items: [], available: false };
        const EXT = { png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', webp: '🖼️', heic: '🖼️', mp4: '🎬', mov: '🎬', mkv: '🎬', avi: '🎬', mp3: '🎵', wav: '🎵', m4a: '🎵', flac: '🎵',
          pdf: '📕', doc: '📝', docx: '📝', hwp: '📝', hwpx: '📝', txt: '📄', xls: '📊', xlsx: '📊', csv: '📊', ppt: '📽️', pptx: '📽️', zip: '📦', rar: '📦', '7z': '📦',
          js: '💻', py: '💻', html: '💻', css: '💻', java: '💻', c: '💻', cpp: '💻', ts: '💻', json: '💻', lnk: '🚀', url: '🌐', exe: '🚀', app: '🚀' };
        const ico = (x) => (x.icon ? `<img src="${esc(x.icon)}" alt="">` : `<i>${x.dir ? '📁' : EXT[x.ext] || '📄'}</i>`);
        const max = 11;
        const tiles = f.items.slice(0, max).map((x, i) => `<span class="fd" data-act="fd-open" data-i="${i}" title="${esc(x.name)}">${ico(x)}<small>${esc(x.name)}</small></span>`).join('');
        return `<div class="w w-folders" data-w="folders" ${area}><span class="tag" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>
          ${f.available ? `<span class="tag r fd-all" data-act="fd-all">모두 보기 ${f.total ? `· ${f.total}개` : ''}</span>` : ''}
          <div class="fd-grid">${tiles}${f.available ? '<span class="fd add" data-act="folder-add"><i>＋</i><small>폴더 추가</small></span>' : ''}</div>
          ${f.available ? (f.items.length ? '' : '<div class="fd-hint">바탕화면이 비어 있어요</div>') : '<div class="fd-hint">노트북 앱에서는 내 바탕화면의 폴더·파일이 여기에 모여요</div>'}</div>`;
      }

      case 'off': {
        // 일정·To do list 전용: 가장 가까운 일정 + ＋ 일정 추가 (사진 없음)
        const items = (ctx.S.w?.off?.items || []).filter((x) => x.date || x.title).slice().sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const key = (x) => x.date ? new Date(`${x.date}T00:00:00`) : null;
        const up = items.filter((x) => !x.done && (!x.date || key(x) >= today));
        const next = up[0] || items.at(-1);
        const d = next?.date ? key(next) : null;
        const dd = d ? Math.round((d - today) / 864e5) : null;
        const ddTxt = dd == null ? '' : dd === 0 ? 'D-DAY' : dd > 0 ? `D-${dd}` : '지난 일정';
        const wide = isWide(ctx.device) && !COMPACT_OFF[ctx.device];
        return `<div class="w w-off todo ${wide ? '' : 'compact'}" data-w="off" ${area}>
          <span class="tag r" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span>
          <span class="off-add" data-act="off-add" title="일정 추가">＋</span>
          <div class="off-date" style="${d ? '' : 'opacity:.45'}"><div class="off-dow">${d ? '일월화수목금토'[d.getDay()] + '요일' : '일정'}${ddTxt ? ` · ${ddTxt}` : ''}</div>
            <div class="off-num">${d ? d.getDate() : '—'}</div><div class="off-ym">${d ? `${d.getFullYear()}년 ${d.getMonth() + 1}월` : '＋로 일정을 추가해요'}</div></div>
          <div class="off-ev ${next?.done ? 'done' : ''}"><i></i><span>${esc(next?.title || 'To do list')}</span></div>
          ${next?.sub ? `<div class="off-sub">${esc(next.sub)}</div>` : ''}${up.length > 1 ? `<div class="off-more">외 ${up.length - 1}개</div>` : ''}</div>`;
      }

      case 'memo':
        return `<div class="w w-memo" data-w="memo" ${area}><span class="tag" data-act="label" data-i="${id}" title="눌러서 이름 바꾸기">${esc(w.label || LABEL[id])}</span><div class="memo-lines"></div>
          <div class="memo-t">${esc(w.title || '눌러서 적어 보세요')}</div><div class="memo-s">${esc(w.sub || '')}</div></div>`;

      case 'rank': {
        const list = (ctx.D.auto.artists || []).slice(0, 3);
        const m = Array(12).fill(0);
        (ctx.D.stats.monthly || []).forEach((r) => (m[r.m - 1] = r.n));
        const mx = Math.max(1, ...m);
        return `<div class="w w-rank" data-w="rank" ${area}><div class="rk-h">${esc(w.label || LABEL.rank)}</div>
          ${list.length ? list.map((a, i) => `<div class="rk"><i>${i + 1}</i><b>${esc(a.name)}</b>${a.n ? `<span>${a.n}</span>` : ''}</div>`).join('')
            : '<div class="rk"><i>1</i><b style="opacity:.4">음악을 연결해 보세요</b></div>'}
          <div class="bars">${m.map((n) => `<div class="${n === mx && n ? 'max' : ''}" style="height:${(n / mx) * 100}%"></div>`).join('')}</div>
          <div class="bars-l"><span>1월</span><span>12월</span></div></div>`;
      }
    }
    return '';
  }

  const icons = (idx, cls = '') => idx.map((i) => `<div class="app-ico ${cls}" style="background:${DOCK[i][1]}">${DOCK[i][0]}</div>`).join('');
  const SIG = '<span class="sig"><i style="height:4px"></i><i style="height:6px"></i><i style="height:8px"></i><i style="height:11px"></i></span>';

  function chromeFor(device, D, topOnly = false) {
    const n = new Date();
    const hm = `${n.getHours()}:${two(n.getMinutes())}`;
    const ampm = `${n.getHours() < 12 ? '오전' : '오후'} ${n.getHours() % 12 || 12}:${two(n.getMinutes())}`;
    const md = `${n.getMonth() + 1}월 ${n.getDate()}일`;
    const dow = '일월화수목금토'[n.getDay()];
    if (topOnly) {
      if (device === 'mac') return `<div class="menubar"><div class="l"><b>덕질로그</b></div><div class="r">${SIG}<span class="batt"><i></i></span><span>${md} (${dow}) ${ampm}</span></div></div>`;
      if (device === 'win') return '';
      const st = `<div class="status"><span>${hm}</span><span class="sb-r">${SIG}<span class="batt"><i></i></span></span></div>`;
      return device === 'iphone' ? `<div class="island"></div>${st}<div class="navbar"></div>` : `${st}<div class="navbar"></div>`;
    }
    switch (device) {
      case 'mac': return `<div class="menubar"><div class="l"><b>덕질로그</b><span>파일</span><span>편집</span><span>보기</span><span>최애</span><span>윈도우</span><span>도움말</span></div>
          <div class="r">${SIG}<span class="batt"><i></i></span><span>${md} (${dow}) ${ampm}</span></div></div>
          <div class="dock">${icons([0, 1, 2, 3, 4])}<div class="dock-sep"></div>${icons([5, 6, 7, 8])}</div>`;
      case 'win': return `<div class="taskbar"><div class="tb-c"><div class="app-ico start"><i></i><i></i><i></i><i></i></div>${icons([0, 1, 2, 3, 4, 5, 6])}</div>
          <div class="tb-r">${SIG}<span class="batt"><i></i></span><div class="tb-clock"><span>${ampm}</span><span>${n.getFullYear()}-${two(n.getMonth() + 1)}-${two(n.getDate())}</span></div></div></div>`;
      case 'tab': return `<div class="status"><span>${hm}  ${md} ${dow}요일</span><span class="sb-r">${SIG}<span class="batt"><i></i></span></span></div>
          <div class="dock">${icons([0, 1, 2, 3, 4, 5, 6], 'round')}</div><div class="navbar"></div>`;
      case 'ipad': return `<div class="status"><span>${hm}  ${md} (${dow})</span><span class="sb-r">${SIG}<span class="batt"><i></i></span></span></div>
          <div class="dots"><i class="on"></i><i></i></div><div class="dock">${icons([0, 1, 2, 3, 4])}<div class="dock-sep"></div>${icons([6, 7])}</div><div class="navbar"></div>`;
      case 'iphone': return `<div class="island"></div><div class="status"><span>${hm}</span><span class="sb-r">${SIG}<span style="font-size:12px">5G</span><span class="batt"><i></i></span></span></div>
          <div class="dots"><i class="on"></i><i></i><i></i></div><div class="dock">${icons([0, 1, 2, 4])}</div><div class="navbar"></div>`;
      default: return `<div class="status"><span>${hm}</span><span class="sb-r">${SIG}<span class="batt"><i></i></span></span></div>
          <div class="glance"><div class="clk">${two(n.getHours())}:${two(n.getMinutes())}</div><div class="dt">${md} ${dow}요일</div>
          <div class="gs">${D.year}년 덕질 ${D.stats.days}일 · 기록 ${D.stats.total.toLocaleString()}개</div></div>
          <div class="dock">${icons([0, 1, 2, 3, 4], 'round')}</div><div class="search"><span>⌕</span><span>덕질 검색</span></div><div class="navbar"></div>`;
    }
  }

  // 자동으로 채운 값 + 사용자가 바꾼 값
  function merged(D, S) {
    const W = {};
    for (const id of Object.keys(LABEL)) W[id] = { ...(D.auto[id] || {}), ...Object.fromEntries(Object.entries(S.w?.[id] || {}).filter(([, v]) => v !== '' && v != null)) };
    return W;
  }

  // theme: 자동 추천 배경 {wall, pen, dark, light} — 없으면 기본 배경 목록에서
  // live: 실제 배경화면 모드 — 진짜 기기의 상태바·독이 있으니 가짜 장식은 빼고 위젯만
  // 음악 플레이어 아이콘 (이모지 대신 깔끔한 선 아이콘)
  const svg = (d, vb = '0 0 16 16') => `<svg viewBox="${vb}" aria-hidden="true">${d}</svg>`;
  const ICON = {
    play: svg('<path d="M4.5 2.4v11.2a.6.6 0 0 0 .9.52l9.7-5.6a.6.6 0 0 0 0-1.04L5.4 1.88a.6.6 0 0 0-.9.52z" fill="currentColor"/>'),
    pause: svg('<rect x="3.5" y="2" width="3" height="12" rx=".7" fill="currentColor"/><rect x="9.5" y="2" width="3" height="12" rx=".7" fill="currentColor"/>'),
    prev: svg('<rect x="2.5" y="2.5" width="1.8" height="11" rx=".6" fill="currentColor"/><path d="M13.5 3.1v9.8a.6.6 0 0 1-.92.5L5.4 8.5a.6.6 0 0 1 0-1l7.18-4.9a.6.6 0 0 1 .92.5z" fill="currentColor"/>'),
    next: svg('<rect x="11.7" y="2.5" width="1.8" height="11" rx=".6" fill="currentColor"/><path d="M2.5 3.1v9.8a.6.6 0 0 0 .92.5l7.18-4.9a.6.6 0 0 0 0-1L3.42 2.6a.6.6 0 0 0-.92.5z" fill="currentColor"/>'),
    back10: svg('<path d="M7.2 3.3H10a5.2 5.2 0 1 1-5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M8.4 1.2 6.2 3.3l2.2 2.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><text x="10" y="11.4" font-size="5.2" text-anchor="middle" fill="currentColor" font-family="inherit" font-weight="600">10</text>', '0 0 20 16'),
    fwd10: svg('<path d="M12.8 3.3H10a5.2 5.2 0 1 0 5.2 5.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M11.6 1.2l2.2 2.1-2.2 2.1" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><text x="10" y="11.4" font-size="5.2" text-anchor="middle" fill="currentColor" font-family="inherit" font-weight="600">10</text>', '0 0 20 16'),
    plus: svg('<circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 5v6M5 8h6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>'),
    search: svg('<circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'),
    lib: svg('<path d="M2.5 2.5v11M6 2.5v11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="m9.2 2.9 3.9 10.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'),
    x: svg('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'),
  };

  function render(D, S, device, { theme, player, bare, live, noChrome, now, queueIndex = -1, folders, queue } = {}) {
    const [wall, pen, dark, light] = theme ? [theme.wall, theme.pen, theme.dark, theme.light] : WALLS[S.wall ?? 0] || WALLS[0];
    const el = document.createElement('div');
    el.className = `desk ${device} ${dark ? 'dark' : ''} ${light ? 'light-wall' : ''} ${live ? 'live' : ''}`;
    el.style.setProperty('--wall', wall);
    el.style.setProperty('--pen', pen);
    if (bare) return el; // 배경만
    const W = merged(D, S);
    const ctx = { D, S, device, player, now, queueIndex, folders, queue };
    el.innerHTML = `${live || noChrome ? '' : chromeFor(device, D)}<div class="grid">${Object.keys(LAYOUT[device]).map((id) => widget(id, W, ctx)).join('')}</div>`;
    return el;
  }

  // ═══════ '지금 재생 중' 화면 (잠금화면처럼: 큰 앨범 커버 + 재생 카드, 배경은 커버를 흐리게) ═══════
  // now: { title, artist, cover, playing, source, progress, duration, canControl }
  const fmt = (ms) => { const s = Math.max(0, Math.round((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${two(s % 60)}`; };
  const SOURCE = { spotify: 'Spotify에서 재생 중', lastfm: 'Last.fm · 지금 듣는 중', preview: '30초 미리듣기', pick: '올해의 노래', youtube: 'YouTube에서 재생 중' };
  function renderNowPlaying(D, S, device, { theme, now, live, noChrome } = {}) {
    const el = document.createElement('div');
    el.className = `desk ${device} np-mode ${live ? 'live' : ''}`;
    el.style.setProperty('--wall', theme?.wall || WALLS[0][0]);
    const n = new Date();
    const clock = `${n.getHours() % 12 || 12}:${two(n.getMinutes())}`;
    const date = `${n.getMonth() + 1}월 ${n.getDate()}일 (${'일월화수목금토'[n.getDay()]})`;
    const pct = now.duration ? Math.min(100, (now.progress / now.duration) * 100) : 0;
    const ctrl = now.canControl !== false;
    const cover = imgUrl({ cover: now.cover });
    el.innerHTML = `${live || noChrome ? '' : chromeFor(device, D, true)}
      <div class="np-shade"></div>
      <div class="np-wrap">
        <div class="np-clock"><b>${clock}</b><span>${date}</span></div>
        <div class="np-art" data-w="song">${cover ? `<div class="bgimg" style="background-image:url('${esc(cover)}')"></div>` : '<div class="plus">♪</div>'}</div>
        <div class="np-card">
          <div class="np-src">${esc(SOURCE[now.source] || '')}</div>
          <div class="np-title">${esc(now.title || '노래를 골라 주세요')}</div>
          <div class="np-artist">${esc(now.artist || '')}</div>
          <div class="np-time" style="${now.duration ? '' : 'visibility:hidden'}"><span data-np-el>${fmt(now.progress)}</span><div class="np-track"><i data-np-bar style="width:${pct}%"></i></div><span data-np-rem>-${fmt((now.duration || 0) - (now.progress || 0))}</span></div>
          ${ctrl ? `<div class="np-ctrl"><span data-act="prev">◀◀</span><span data-act="toggle" class="big">${now.playing ? '❚❚' : '▶'}</span><span data-act="next">▶▶</span></div>` : ''}
        </div>
      </div>`;
    return el;
  }

  window.Recap = { WALLS, LABEL, LAYOUT, DEVICES, render, renderNowPlaying, merged, imgUrl };
})();
