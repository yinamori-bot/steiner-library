// シュタイナー図書館：探す・読む（試作1）
// データは Mac が作る「図書館データ.json.gz」を取り込み、この端末の IndexedDB にだけ置く。
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const state = { cat: null, books: [], byId: {}, ga: [], gaById: {}, sections: {}, textCache: new Map(),
  filters: { who: 'all', owned: 'all', text: 'all', sort: 'ga', reg: 'notion', cg: 'new', csort: 'year' }, gaFilter: 'books', q: '', cands: [], candById: {} };

// ---------- 起動 ----------
async function boot() {
  const cat = await DB.get('data', 'catalog');
  if (cat) { setCatalog(cat); await buildAudioMap().catch(() => {}); }
  await loadDict();
  await loadDeIndex();
  await loadCands();
  // 新しい版が届いていたら、次に画面を移るときにアプリを読み直す（読んでいる途中や音声の再生中には読み直さない）
  let stale = false;
  window.addEventListener('hashchange', () => { if (stale && AUDIO.paused) { location.reload(); return; } route(); });
  $('#back').onclick = () => history.back();
  route();
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) stale = true; });
    navigator.serviceWorker.register('sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
}
// GA番号は3桁にそろえる（GA10 → GA010、GA104a はそのまま）
const ga3 = g => String(g || '').replace(/^GA0*(\d+)/i, (_, n) => 'GA' + n.padStart(3, '0'));
function setCatalog(cat) {
  for (const b of cat.books) b.ga = (b.ga || []).map(ga3);
  for (const g of cat.ga) g.ga = ga3(g.ga);
  state.cat = cat;
  state.books = cat.books;
  state.byId = Object.fromEntries(cat.books.map(b => [b.id, b]));
  // 版違いを1冊にまとめた本は、まとめる前のIDでも開けるようにする
  for (const b of cat.books) for (const a of b.aliases || []) if (!state.byId[a]) state.byId[a] = b;
  state.ga = cat.ga;
  state.gaById = Object.fromEntries(cat.ga.map(g => [g.ga, g]));
  state.sections = cat.sections || {};
  state.covers = new Set(cat.covers || []);
}
// 本の表紙（Notionの各ページに貼られた画像。図書館データに入っている）。版ごとに1枚、版の順に並べる
function coverList(b) {
  const out = [];
  for (const e of b.editions || []) {
    const id = (e.notion || '').split('/').pop().split('?')[0].replace(/-/g, '');
    if (id && state.covers.has(id) && !out.some(c => c.id === id)) out.push({ id, label: [e.year, e.publisher].filter(Boolean).join(' ') });
  }
  return out;
}
// 本ごとに選んだ表紙 { 本のID: 表紙のID }。取り込み直しても消えない
const getCoverPick = async () => (await DB.get('state', 'coverPick')) || {};
async function bindCover(b, covers) {
  const box = $('#coverbox'), im = $('#cover');
  if (!box) return;
  const pick = await getCoverPick();
  // まとめる前のIDで選んでいた表紙も引き継ぐ
  const saved = [b.id, ...(b.aliases || [])].map(i => pick[i]).find(Boolean);
  let i = Math.max(0, covers.findIndex(c => c.id === saved)), seq = 0;
  const show = async () => {
    const n = ++seq, c = covers[i], u = await DB.get('data', 'cover:' + c.id);
    if (n !== seq || !im.isConnected) return;
    if (u) im.src = u; else if (covers.length === 1) return box.remove(); else im.removeAttribute('src');
    im.alt = `表紙 ${c.label}`;
    if (covers.length > 1) { $('#covn').textContent = `${i + 1} / ${covers.length}`; $('#covl').textContent = c.label; }
  };
  const move = async d => {
    i = (i + d + covers.length) % covers.length;
    const id = covers[i].id;
    show();
    const p = await getCoverPick();
    p[b.id] = id;
    await DB.put('state', 'coverPick', p);
  };
  await show();
  if (covers.length < 2 || !box.isConnected) return;  // 表示を待つ間に別の画面へ移っていたら何もしない
  $('#covp').onclick = () => move(-1);
  $('#covq').onclick = () => move(1);
  // 表紙を左右になでるか、タップしても替わる
  let x0 = null, swiped = false;
  im.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; swiped = false; }, { passive: true });
  im.addEventListener('touchend', e => {
    const dx = x0 == null ? 0 : e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 30) { swiped = true; move(dx < 0 ? 1 : -1); setTimeout(() => { swiped = false; }, 400); }
  });
  im.onclick = () => { if (!swiped) move(1); };
}

// ---------- 画面の切り替え ----------
function route() {
  if (state.cleanup) { state.cleanup(); state.cleanup = null; }
  const h = location.hash.slice(1) || '/';
  const [path, query] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = new URLSearchParams(query || '');
  const tab = { '': 'home', books: 'books', book: 'books', cand: 'books', ga: 'ga', search: 'search', read: 'books', de: 'books', dework: 'books', dewords: 'books', dict: 'dict', dictadd: 'dict' }[parts[0] || ''] || 'home';
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
  $('#back').hidden = parts.length < 2 && !['read', 'settings', 'dewords', 'dictadd'].includes(parts[0]);
  $('#topright').innerHTML = '';
  setUp(null);
  document.body.classList.toggle('reading', parts[0] === 'read');
  if (!state.cat && !['settings', 'de', 'dework', 'dewords', 'dict', 'dictadd'].includes(parts[0])) return renderImport();
  window.scrollTo(0, 0);
  switch (parts[0]) {
    case undefined: return renderHome();
    case 'books': return renderBooks();
    case 'book': return renderBook(parts[1]);
    case 'cand': return renderCand(parts[1]);
    case 'ga': return parts[1] ? renderGA(parts[1]) : renderGAList();
    case 'search': return renderSearch(params.get('q') || state.q);
    case 'read': return renderRead(params.get('f'), +params.get('s') || 0, params.get('p'), params.get('play') === '1', params.get('open') === '1');
    case 'settings': return renderSettings();
    case 'de': return renderDe(parts[1], params.get('p'));
    case 'dework': return renderDeWork(parts[1]);
    case 'dewords': return renderDeWords();
    case 'dict': case 'dictadd': return renderDictPage(parts, params);
  }
}
function setTitle(t) { $('#title').textContent = t; document.title = t === 'シュタイナー図書館' ? t : `${t}｜シュタイナー図書館`; }
function go(h) { location.hash = h; }
// 上のバーの ∧：ひとつ上の階層へ。null で隠す
function setUp(href) { const a = $('#up'); a.hidden = !href; if (href) a.href = href; else a.removeAttribute('href'); }

// ---------- 取り込み ----------
function renderImport(msg) {
  setTitle('シュタイナー図書館');
  view.innerHTML = `
    <section class="pad">
      <h2>はじめに図書館データを取り込みます</h2>
      <p>iCloud Drive の「シュタイナー読み上げ／図書館」にある <b>図書館データ.json.gz</b> を選んでください。本文はこの端末の中にだけ保存され、どこにも送りません。</p>
      <label class="btn primary file">ファイルを選ぶ<input type="file" id="pick" accept=".gz,.json,application/gzip,application/json"></label>
      <p id="msg" class="muted">${esc(msg || '')}</p>
    </section>`;
  $('#pick').onchange = e => importFile(e.target.files[0]);
}
async function importFile(file) {
  if (!file) return;
  const msg = $('#msg') || {};
  try {
    msg.textContent = '読み込み中…';
    let stream = file.stream();
    if (/\.gz$/i.test(file.name)) {
      if (!('DecompressionStream' in window)) throw new Error('この端末のブラウザは .gz を開けません。.json 版を選んでください。');
      stream = stream.pipeThrough(new DecompressionStream('gzip'));
    }
    const text = await new Response(stream).text();
    msg.textContent = '整理中…';
    const data = JSON.parse(text);
    if (!data.books || !data.bodies) throw new Error('図書館データの形ではありません。');
    const sections = {};
    for (const [p, t] of Object.entries(data.texts || {})) sections[p] = t.sections;
    const covers = data.covers || {};
    const figures = data.figures || {};
    const cat = { version: data.version, built: data.built, books: data.books, ga: data.ga, sections, covers: Object.keys(covers), figures: Object.keys(figures) };
    await DB.clear('data');
    await DB.putMany('data', Object.entries(data.bodies).map(([p, t]) => ['text:' + p, t]));
    await DB.putMany('data', Object.entries(covers).map(([id, b64]) => ['cover:' + id, 'data:image/jpeg;base64,' + b64]));
    await DB.putMany('data', Object.entries(figures).map(([id, b64]) => ['fig:' + id, `data:image/${b64.startsWith('/9j') ? 'jpeg' : 'png'};base64,` + b64]));
    if (data.dictionary) await DB.put('data', 'dict', data.dictionary);
    await DB.put('data', 'catalog', cat);
    state.textCache.clear();
    setCatalog(cat);
    await loadDict();
    await buildAudioMap();
    go('#/');
    route();
  } catch (e) {
    msg.textContent = '取り込めませんでした：' + e.message;
  }
}
async function renderSettings() {
  setTitle('設定');
  const c = state.cat;
  view.innerHTML = `
    <section class="pad">
      <h2>図書館データ</h2>
      <p>${c ? `作成日時 ${esc(c.built)}／本 ${c.books.length} 冊（本文あり ${c.books.filter(b => b.files.length).length} 冊）／GA ${c.ga.length} 巻` : 'まだ取り込んでいません。'}</p>
      <label class="btn primary file">新しいデータを取り込む<input type="file" id="pick" accept=".gz,.json,application/gzip,application/json"></label>
      <p id="msg" class="muted">しおり・読んだ位置・段落の評価と疑問メモ・選んだ表紙・足した辞典の項目は、取り込み直しても消えません。</p>
      <h2>しおりの控え</h2>
      <p>しおり・読んだ位置・段落の評価と疑問メモ・選んだ表紙・足した辞典の項目をファイルに書き出して、iCloud に控えを置けます。</p>
      <button class="btn" id="exp">しおりを書き出す</button>
      <label class="btn file">しおりを読み込む<input type="file" id="imp" accept=".json"></label>
      ${c ? await audioSettingsHtml() : ''}
    </section>`;
  bindAudioSettings();
  $('#pick').onchange = e => importFile(e.target.files[0]);
  $('#exp').onclick = async () => {
    const st = { marks: await getMarks(), recent: await getRecent(), paraNotes: await getNotes(), coverPick: await getCoverPick(), dict: DICT.mine, deLevels: JSON.parse(localStorage.deLevels || '{}'), deWords: JSON.parse(localStorage.deWords || '[]') };
    const blob = new Blob([JSON.stringify(st, null, 1)], { type: 'application/json' });
    const f = new File([blob], `図書館しおり_${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) navigator.share({ files: [f] }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); }
  };
  $('#imp').onchange = async e => {
    const st = JSON.parse(await e.target.files[0].text());
    if (st.marks) await DB.put('state', 'marks', st.marks);
    if (st.recent) await DB.put('state', 'recent', st.recent);
    if (st.paraNotes) await saveNotes(st.paraNotes);
    if (st.coverPick) await DB.put('state', 'coverPick', st.coverPick);
    if (st.dict) { DICT.mine = { ...DICT.mine, ...st.dict }; await saveMine(); indexDict(); }
    if (st.deLevels) { localStorage.deLevels = JSON.stringify(st.deLevels); DE.levels = st.deLevels; }
    if (st.deWords) { localStorage.deWords = JSON.stringify(st.deWords); DE.words = st.deWords; }
    $('#msg').textContent = 'しおりを読み込みました。';
  };
}

// ---------- 続きから ----------
const getMarks = async () => (await DB.get('state', 'marks')) || [];
const getRecent = async () => (await DB.get('state', 'recent')) || [];
function bookOfPath(path) { return state.books.find(b => b.files.some(f => f.path === path)); }
function secTitle(path, s) { const ss = state.sections[path] || []; return ss[s] ? ss[s].title : ''; }
async function renderHome() {
  setTitle('シュタイナー図書館');
  $('#topright').innerHTML = `<a class="icon" href="#/settings" aria-label="設定">⚙︎</a>`;
  const ok = r => r.path && bookOfPath(r.path);
  const recent = (await getRecent()).filter(r => r.de || ok(r)), marks = (await getMarks()).filter(ok);
  if (!/^#?\/?$/.test(location.hash)) return;  // 読み込みを待つ間に別の画面へ移っていたら何もしない
  const item = (r, extra = '') => {
    if (r.de) return `<a class="row" href="#/de/${encodeURIComponent(r.de)}?p=${r.p || 0}">
      <div class="t">${esc(r.title || r.de)} <span class="badge text">原文</span></div>
      <div class="sub">${esc(r.part || '')}${r.n ? ` ［${esc(String(r.n))}］` : ''}${extra}</div></a>`;
    const b = bookOfPath(r.path);
    return `<a class="row" href="#/read?f=${encodeURIComponent(r.path)}&s=${r.s}&p=${r.p || 0}">
      <div class="t">${esc(b ? b.title : r.path)}</div>
      <div class="sub">${esc(secTitle(r.path, r.s))}${extra}</div></a>`;
  };
  view.innerHTML = `
    <section><h2 class="pad-x">最近読んだ本</h2>
      ${recent.length ? recent.slice(0, 15).map(r => `<div class="swipe" data-key="${esc(recKey(r))}"><div class="swdel">削除</div>${item(r, ` ・ ${ago(r.at)}`)}</div>`).join('') : '<p class="pad muted">まだありません。「本」か「GA一覧」から探して開いてください。</p>'}
    </section>
    <section><h2 class="pad-x">しおり</h2>
      ${marks.length ? marks.slice().reverse().map(m => item(m, `<br><span class="snip">${esc(m.snip)}</span>`)).join('') : '<p class="pad muted">読書中に段落の左端をタップすると、しおりが付きます。</p>'}
    </section>`;
  view.querySelectorAll('.swipe').forEach(swipeToDelete);
}
const recKey = r => r.de ? 'de:' + r.de : 'f:' + r.path;
// 最近読んだ本：左にスライドすると消す（確認なし）
function swipeToDelete(box) {
  const row = box.querySelector('.row');
  let x0 = null, y0 = 0, dx = 0, moved = false, horiz = null;
  const start = (x, y) => { x0 = x; y0 = y; dx = 0; moved = false; horiz = null; row.style.transition = 'none'; };
  const move = (x, y, ev) => {
    if (x0 == null) return;
    const ddx = x - x0, ddy = y - y0;
    if (horiz == null && (Math.abs(ddx) > 8 || Math.abs(ddy) > 8)) horiz = Math.abs(ddx) > Math.abs(ddy);
    if (!horiz) return;
    if (ev && ev.cancelable) ev.preventDefault();  // 横に動かしている間は画面のスクロールを止める
    dx = Math.min(0, ddx); if (dx < -8) moved = true;
    row.style.transform = `translateX(${dx}px)`;
  };
  const end = async () => {
    if (x0 == null) return; x0 = null;
    row.style.transition = 'transform .2s';
    if (dx < -Math.min(120, row.offsetWidth * 0.35)) {
      row.style.transform = 'translateX(-100%)';
      box.style.transition = 'height .2s'; box.style.height = box.offsetHeight + 'px';
      requestAnimationFrame(() => { box.style.height = '0px'; });
      const key = box.dataset.key;
      await DB.put('state', 'recent', (await getRecent()).filter(r => recKey(r) !== key));
      setTimeout(() => box.remove(), 220);
    } else row.style.transform = '';
  };
  // iPhone：タッチイベント
  row.addEventListener('touchstart', e => { const t = e.touches[0]; start(t.clientX, t.clientY); }, { passive: true });
  row.addEventListener('touchmove', e => { const t = e.touches[0]; move(t.clientX, t.clientY, e); }, { passive: false });
  row.addEventListener('touchend', end); row.addEventListener('touchcancel', end);
  // パソコン：マウス
  row.addEventListener('mousedown', e => { start(e.clientX, e.clientY); e.preventDefault(); });
  window.addEventListener('mousemove', e => move(e.clientX, e.clientY));
  window.addEventListener('mouseup', end);
  row.addEventListener('click', e => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
  row.addEventListener('dragstart', e => e.preventDefault());
  row.setAttribute('draggable', 'false');
}
function ago(t) {
  const d = (Date.now() - t) / 60000;
  if (d < 60) return `${Math.max(1, Math.round(d))}分前`;
  if (d < 1440) return `${Math.round(d / 60)}時間前`;
  return `${Math.round(d / 1440)}日前`;
}

// ---------- 本の一覧 ----------
const gaNum = g => parseInt(g.replace(/\D/g, ''), 10) || 9999;
function firstGA(b) { return b.ga.length ? Math.min(...b.ga.map(gaNum)) : 9999; }
function bookBadges(b) {
  const out = [];
  if (b.files.length) out.push('<span class="badge text">本文</span>');
  if (bookHasAudio(b)) out.push('<span class="badge audio">音声</span>');
  if (b.owned === '持っている') out.push('<span class="badge own">所蔵</span>');
  else if (b.owned === '欲しい') out.push('<span class="badge want">欲しい</span>');
  return out.join('');
}
function bookRow(b) {
  const ga = b.ga.length ? b.ga.slice(0, 3).join('・') + (b.ga.length > 3 ? '…' : '') : '';
  const who = b.steiner ? (b.translators.join('・') ? b.translators.join('・') + ' 訳' : '') : b.authors.join('・');
  const year = b.editions.length ? b.editions.map(e => e.year).filter(Boolean)[0] || '' : '';
  return `<a class="row" href="#/book/${b.id}">
    <div class="t">${esc(b.title)}</div>
    <div class="sub">${ga ? `<span class="ga">${esc(ga)}</span>` : ''}${esc(who)}${year ? ` ・ ${year}` : ''} ${bookBadges(b)}</div></a>`;
}
function filterBooks() {
  const f = state.filters;
  let list = state.books.filter(b =>
    (f.who === 'all' || (f.who === 'steiner') === b.steiner) &&
    (f.owned === 'all' || (f.owned === 'own' ? b.owned === '持っている' : b.owned !== '持っている')) &&
    (f.text === 'all' || (f.text === 'yes') === b.files.length > 0));
  const by = {
    ga: (a, b) => firstGA(a) - firstGA(b) || a.title.localeCompare(b.title, 'ja'),
    title: (a, b) => a.title.localeCompare(b.title, 'ja'),
    tr: (a, b) => (a.translators[0] || a.authors[0] || '～').localeCompare(b.translators[0] || b.authors[0] || '～', 'ja'),
    year: (a, b) => ((b.editions[0] || {}).year || 0) - ((a.editions[0] || {}).year || 0),
  }[f.sort];
  return list.sort(by);
}
function seg(name, cur, opts) {
  return `<div class="seg" data-name="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function renderBooks() {
  setTitle('本');
  const f = state.filters;
  if (f.reg === 'cand') return renderCands();
  const list = filterBooks();
  view.innerHTML = `
    <div class="filters pad">
      ${regSeg()}
      ${seg('who', f.who, [['all', 'すべての著者'], ['steiner', 'シュタイナー'], ['other', 'ほかの著者']])}
      ${seg('owned', f.owned, [['all', '所蔵すべて'], ['own', '持っている'], ['not', '持っていない']])}
      ${seg('text', f.text, [['all', '本文すべて'], ['yes', '本文あり'], ['no', '本文なし']])}
      ${seg('sort', f.sort, [['ga', 'GA順'], ['title', '題名順'], ['tr', '訳者・著者順'], ['year', '新しい順']])}
      <div class="muted count">${list.length} 冊</div>
    </div>
    <div id="list">${list.map(bookRow).join('')}</div>`;
  view.querySelectorAll('.seg').forEach(s => s.onclick = e => {
    const v = e.target.dataset.v; if (!v) return;
    state.filters[s.dataset.name] = v; renderBooks();
  });
}

// ---------- 未登録候補（Notion にまだ無い邦訳書） ----------
// candidates.json は書誌情報だけ（公開してよいもの）。登録はチャットで Claude に頼み、済んだものは一覧から外す。
async function loadCands() {
  try {
    const r = await fetch('candidates.json', { cache: 'no-cache' });
    const j = await r.json();
    state.cands = j.items || [];
    for (const c of state.cands) c.ga = (c.ga || []).map(ga3);
    state.candById = Object.fromEntries(state.cands.map(c => [c.id, c]));
    state.candBuilt = j.built;
  } catch (e) { state.cands = []; }
}
function regSeg() {
  return seg('reg', state.filters.reg, [['notion', '登録済みの本'], ['cand', `未登録候補 ${state.cands.length}`]]);
}
const CAND_GROUPS = [['new', '2020年以降'], ['kindle', 'Kindle'], ['old', '2019年以前'], ['all', 'すべて']];
function candRow(c) {
  const ga = c.ga.length ? c.ga.slice(0, 3).join('・') + (c.ga.length > 3 ? '…' : '') : '';
  const sub = [c.group === 'kindle' && c.note ? c.note.replace('シュタイナーを読もう', '読もう ') : '', c.translators && (c.translators === '訳者不詳' ? c.translators : c.translators + ' 訳'), c.group === 'kindle' ? '' : c.publisher, c.date].filter(Boolean).join(' ・ ');
  return `<a class="row" href="#/cand/${c.id}">
    <div class="t">${esc(c.title)}</div>
    <div class="sub">${ga ? `<span class="ga">${esc(ga)}</span>` : ''}${esc(sub)} <span class="badge cand">未登録</span>${c.ebook && c.ebook !== '電子版のみ' ? '<span class="badge text">電子版</span>' : ''}</div></a>`;
}
function renderCands() {
  const f = state.filters;
  let list = state.cands.filter(c => f.cg === 'all' || c.group === f.cg);
  if (f.cg === 'kindle') list.sort((a, b) => (a.no || 999) - (b.no || 999) || firstGA(a) - firstGA(b));
  else if (f.csort === 'ga') list.sort((a, b) => firstGA(a) - firstGA(b));
  else list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  view.innerHTML = `
    <div class="filters pad">
      ${regSeg()}
      ${seg('cg', f.cg, CAND_GROUPS)}
      ${f.cg === 'kindle' ? '' : seg('csort', f.csort, [['year', '新しい順'], ['ga', 'GA順']])}
      <p class="muted small">Notion「書籍 / Steiner」にまだ無いシュタイナーの邦訳書です（${esc(state.candBuilt || '')} 調べ）。登録したい本を開いて「登録を頼む」を押し、チャットに貼ってください。</p>
      <div class="muted count">${list.length} 件</div>
    </div>
    <div id="list">${list.map(candRow).join('') || '<p class="pad muted">ありません。</p>'}</div>`;
  view.querySelectorAll('.seg').forEach(s => s.onclick = e => {
    const v = e.target.dataset.v; if (!v) return;
    state.filters[s.dataset.name] = v; renderBooks();
  });
}
function candAsk(c) {
  return `「${c.title}」（${[c.translators && c.translators !== '訳者不詳' ? c.translators + '訳' : '', c.publisher, c.date, c.isbn ? 'ISBN ' + c.isbn : ''].filter(Boolean).join('、')}）をNotionに登録して`;
}
function renderCand(id) {
  const c = state.candById[id];
  if (!c) return go('#/books');
  setTitle(c.title);
  setUp('#/books');
  const gaChips = c.ga.map(g => `<a class="chip" href="#/ga/${g}">${g}${state.gaById[g] && state.gaById[g].ja ? ` ${esc(state.gaById[g].ja)}` : ''}</a>`).join('');
  const same = state.books.filter(b => b.title.replace(/[\s　【［].*$/, '') === c.title.replace(/[\s　【［（].*$/, ''));
  const ask = candAsk(c);
  view.innerHTML = `
    <article class="pad book">
      <h2>${esc(c.title)}</h2>
      <p class="who">ルドルフ・シュタイナー${c.translators ? ` ／ ${esc(c.translators)}${c.translators === '訳者不詳' ? '' : ' 訳'}` : ''}</p>
      <p><span class="badge cand">未登録</span></p>
      ${gaChips ? `<div class="chips">${gaChips}</div>` : ''}
      <div class="tablewrap"><table>
        <tr><th>出版社</th><td>${esc(c.publisher || '？')}</td></tr>
        <tr><th>刊行</th><td>${esc(c.date || '？')}</td></tr>
        ${c.isbn ? `<tr><th>ISBN</th><td>${esc(c.isbn)}</td></tr>` : ''}
        <tr><th>電子版</th><td>${esc(c.ebook || '未確認')}</td></tr>
        ${c.note ? `<tr><th>メモ</th><td>${esc(c.note)}</td></tr>` : ''}
      </table></div>
      ${c.isbn ? `<p><a class="btn" href="https://www.kinokuniya.co.jp/f/dsg-01-${esc(c.isbn)}" target="_blank" rel="noopener">紀伊國屋で見る</a></p>` : ''}
      ${same.length ? `<h3>Notion にある同じ題の本</h3>${same.map(bookRow).join('')}` : ''}
      <h3>Notion への登録</h3>
      <p class="muted small">下の文をコピーして、チャットで Claude に送ってください。内容説明・目次などを調べて登録し、分からないところは聞き返します。</p>
      <p class="ask">${esc(ask)}</p>
      <button class="btn primary" id="copyask">登録を頼む（文をコピー）</button>
    </article>`;
  $('#copyask').onclick = async () => {
    try { await navigator.clipboard.writeText(ask); $('#copyask').textContent = 'コピーしました'; }
    catch (e) { $('#copyask').textContent = 'コピーできませんでした。上の文を長押しでコピーしてください'; }
  };
}

// ---------- 本の詳しい情報 ----------
function renderBook(id) {
  const b = state.byId[id];
  if (!b) return go('#/books');
  setTitle(b.title);
  setUp('#/books');
  const gaChips = b.ga.map(g => `<a class="chip" href="#/ga/${g}">${g}${state.gaById[g] && state.gaById[g].ja ? ` ${esc(state.gaById[g].ja)}` : ''}</a>`).join('');
  const files = b.files.map(f => {
    const secs = state.sections[f.path] || [];
    const label = (f.translator ? `${f.translator} 訳` : '本文') + (f.bilingual ? '（独日対訳）' : '');
    return `<details class="file" ${b.files.length === 1 ? 'open' : ''}>
      <summary><span class="t">${esc(label)}</span><span class="muted"> ${(f.chars / 10000).toFixed(1)}万字・${secs.length || 1}区分</span></summary>
      ${(secs.length ? secs : [{ title: '本文' }]).map((s, i) => `<a class="row sec${s.na === 1 ? ' na' : ''}" href="#/read?f=${encodeURIComponent(f.path)}&s=${i}" data-f="${esc(f.path)}" data-s="${i}">${esc(s.title)}${s.na === 1 ? ' <span class="muted small">（著者以外）</span>' : ''}${audioFor(f.path, i) ? ' <span class="badge audio">♪ 音声</span>' : ''}<span class="rdn"></span></a>`).join('')}
    </details>`;
  }).join('');
  const eds = b.editions.map(e => `<tr><td>${esc(e.title)}</td><td>${esc(e.publisher || '')}</td><td>${e.year || ''}</td><td>${esc(e.owned || '')}</td><td>${e.notion ? `<a href="${esc(e.notion)}" target="_blank" rel="noopener">Notion</a>` : ''}${e.amazon ? ` <a href="${esc(e.amazon)}" target="_blank" rel="noopener">Amazon</a>` : ''}</td></tr>`).join('');
  const covers = coverList(b), multi = covers.length > 1;
  view.innerHTML = `
    <article class="pad book">
      ${covers.length ? `<div class="coverbox${multi ? ' multi' : ''}" id="coverbox"><img class="cover" id="cover" alt="表紙">${multi ? `
        <div class="covnav"><button id="covp" aria-label="前の版の表紙">‹</button><span id="covn"></span><button id="covq" aria-label="次の版の表紙">›</button></div>
        <div class="covl" id="covl" aria-live="polite"></div>` : ''}</div>` : ''}
      <h2>${esc(b.title)}</h2>
      <p class="who">${esc(b.authors.join('・'))}${b.translators.length ? ` ／ ${esc(b.translators.join('・'))} 訳` : ''}</p>
      <p>${bookBadges(b)} ${b.ga_from_file ? '<span class="muted">GAはファイル名から補いました</span>' : ''}</p>
      ${gaChips ? `<div class="chips">${gaChips}</div>` : ''}
      ${b.files.length ? `<h3>本文</h3>${files}` : '<p class="muted">この本の本文はまだ図書館にありません。</p>'}
      ${deLinks(b.ga)}
      ${b.summary ? `<h3>内容</h3><p class="summary">${esc(b.summary)}</p>` : ''}
      ${b.toc ? `<h3>目次（Notion）</h3><p class="toc">${esc(b.toc).replace(/\n/g, '<br>').replace(/；/g, '<br>')}</p>` : ''}
      ${eds ? `<h3>版</h3><div class="tablewrap"><table><tr><th>題</th><th>出版社</th><th>年</th><th>所蔵</th><th></th></tr>${eds}</table></div>` : ''}
      <div id="qlist"></div>
    </article>`;
  if (covers.length) bindCover(b, covers);
  // 区分ごとに、評価した（読んだ）段落の数を出す
  getNotes().then(all => view.querySelectorAll('.row.sec[data-f]').forEach(a => {
    const m = all[a.dataset.f]; if (!m) return;
    const secs = state.sections[a.dataset.f] || [], i = +a.dataset.s;
    const lo = i === 0 ? 0 : secs[i].line, hi = i + 1 < secs.length ? secs[i + 1].line : Infinity;
    const n = Object.entries(m).filter(([k, v]) => v.lv && +k >= lo && +k < hi).length;
    if (n) a.querySelector('.rdn').textContent = ` ・ 読んだ段落 ${n}`;
  }));
  // いちばん下に、この本の疑問・質問の一覧。押すとその段落のカードを開いて読む画面へ
  getNotes().then(all => {
    const rows = [];
    for (const f of b.files) {
      const m = all[f.path]; if (!m) continue;
      const secs = state.sections[f.path] || [];
      for (const k of Object.keys(m).map(Number).sort((x, y) => x - y)) {
        let si = 0; for (let j = 0; j < secs.length; j++) if (secs[j].line <= k) si = j;
        for (const q of m[k].qs || []) if (q.q && q.q.trim())
          rows.push(`<a class="row qrow" href="#/read?f=${encodeURIComponent(f.path)}&s=${si}&p=L${k}&open=1">
            <div class="qline">${esc(q.q.trim().replace(/\s+/g, ' '))}</div>
            <div class="sub">${esc(secs[si] ? secs[si].title : '')}${q.a ? ' <span class="badge text">回答あり</span>' : q.sent ? ' <span class="muted">回答待ち</span>' : ''}</div></a>`);
      }
    }
    const el = $('#qlist');
    if (el && rows.length) el.innerHTML = `<h3>疑問・質問 <span class="muted">${rows.length}</span></h3><div class="qlist">${rows.join('')}</div>`;
  });
}

// ---------- GA一覧 ----------
const GA_GROUPS = [[1, 50, '著作（GA001〜050）'], [51, 87, '公開講演（GA051〜087）'], [88, 270, '会員向け講演（GA088〜270）'], [271, 354, '専門分野の講演と講座（GA271〜354）']];
function renderGAList() {
  setTitle('GA一覧');
  const only = state.gaFilter;
  const rows = g => {
    const nb = g.books.length, nt = g.books.filter(id => state.byId[id] && state.byId[id].files.length).length;
    return `<a class="row ga-row" href="#/ga/${g.ga}">
      <div class="t"><span class="ga">${g.ga}</span>${esc(g.ja || g.de)}</div>
      <div class="sub">${esc(g.year)}${g.place ? ` ・ ${esc(g.place)}` : ''}${nb ? ` ・ 本 ${nb}冊` : ''}${nt ? ' <span class="badge text">本文</span>' : ''}</div></a>`;
  };
  const keep = g => only === 'all' || (only === 'books' ? g.books.length : g.books.some(id => state.byId[id] && state.byId[id].files.length));
  view.innerHTML = `
    <div class="filters pad">${seg('gaf', only, [['books', '本のあるGA'], ['text', '本文のあるGA'], ['all', 'すべてのGA']])}</div>
    ${GA_GROUPS.map(([lo, hi, name]) => {
      const gs = state.ga.filter(g => gaNum(g.ga) >= lo && gaNum(g.ga) <= hi && keep(g));
      return gs.length ? `<details open><summary class="group">${name}<span class="muted"> ${gs.length}</span></summary>${gs.map(rows).join('')}</details>` : '';
    }).join('')}`;
  $('.seg').onclick = e => { if (e.target.dataset.v) { state.gaFilter = e.target.dataset.v; renderGAList(); } };
}
function renderGA(id) {
  const g = state.gaById[ga3(id)];
  if (!g) return go('#/ga');
  setTitle(g.ga);
  setUp('#/ga');
  const books = g.books.map(i => state.byId[i]).filter(Boolean).sort((a, b) => b.files.length - a.files.length);
  view.innerHTML = `
    <article class="pad">
      <h2><span class="ga">${g.ga}</span>${esc(g.ja)}</h2>
      <p class="de">${esc(g.de)}</p>
      <p>${esc(g.year)}${g.place ? ` ・ ${esc(g.place)}` : ''}</p>
      <p class="muted small">題と年の出典：${esc(g.source)}。日本語題は Claude による仮の訳です。</p>
      ${deLinks([g.ga])}
      <h3>このGAを収めた本</h3>
    </article>
    ${books.length ? books.map(bookRow).join('') : '<p class="pad muted">Notion の書誌に、このGAを収めた本はありません。</p>'}
    ${(() => { const cs = state.cands.filter(c => c.ga.includes(g.ga)); return cs.length ? `<h3 class="pad-x">未登録候補 <span class="muted">${cs.length}</span></h3>${cs.map(candRow).join('')}` : ''; })()}`;
}

// ---------- 検索 ----------
let searchSeq = 0;
function renderSearch(q) {
  setTitle('検索');
  state.q = q;
  view.innerHTML = `
    <form class="pad search" id="sf"><input type="search" id="q" placeholder="題名・訳者・GA番号・本文の言葉" value="${esc(q)}" enterkeyhint="search"><button class="btn primary">探す</button></form>
    <div id="res"></div>`;
  $('#sf').onsubmit = e => { e.preventDefault(); const v = $('#q').value.trim(); state.q = v; history.replaceState(null, '', '#/search?q=' + encodeURIComponent(v)); doSearch(v); };
  if (q) doSearch(q); else $('#q').focus();
}
const nf = s => (s || '').normalize('NFKC').toLowerCase();
async function doSearch(q) {
  const seq = ++searchSeq;
  const res = $('#res');
  if (!q) { res.innerHTML = ''; return; }
  const nq = nf(q);
  const gaq = /^ga\s*0*(\d+[a-z]?)$/i.exec(nq.replace(/\s/g, ''));
  // 1) 目録
  const hits = state.books.filter(b => {
    if (gaq) return b.ga.includes(ga3('GA' + gaq[1]));
    const hay = nf([b.title, b.authors.join(' '), b.translators.join(' '), b.summary, b.toc, b.ga.join(' '),
      b.ga.map(g => state.gaById[g] ? state.gaById[g].ja + ' ' + state.gaById[g].de : '').join(' '),
      b.editions.map(e => e.title + ' ' + (e.publisher || '') + ' ' + (e.series || '')).join(' ')].join(' '));
    return hay.includes(nq);
  }).sort((a, b) => b.files.length - a.files.length || firstGA(a) - firstGA(b));
  const gaHits = gaq ? [] : state.ga.filter(g => nf(g.ja + ' ' + g.de).includes(nq)).slice(0, 20);
  const candHits = state.cands.filter(c => gaq ? c.ga.includes(ga3('GA' + gaq[1])) : nf([c.title, c.translators, c.publisher, c.ga.join(' '), c.note].join(' ')).includes(nq));
  const dHits = gaq ? [] : dictList().map(a => a.x).filter(x => dnorm(x.t).includes(dnorm(q)) || [x.book, x.mine].some(e => e && (nf(e.de) === nq || (e.al || []).some(a => dnorm(a).includes(dnorm(q)))))).slice(0, 10);
  res.innerHTML = `
    ${dHits.length ? `<h2 class="pad-x">辞典 <span class="muted">${dHits.length}</span></h2><div class="chips pad-x">${dHits.map(x => `<a class="chip" href="${dhref(x.t)}">${esc(x.t)}</a>`).join('')}</div>` : ''}
    <h2 class="pad-x">本 <span class="muted">${hits.length}</span></h2>${hits.slice(0, 50).map(bookRow).join('') || '<p class="pad muted">ありません。</p>'}
    ${candHits.length ? `<h2 class="pad-x">未登録候補 <span class="muted">${candHits.length}</span></h2>${candHits.slice(0, 30).map(candRow).join('')}` : ''}
    ${gaHits.length ? `<h2 class="pad-x">GA <span class="muted">${gaHits.length}</span></h2>${gaHits.map(g => `<a class="row" href="#/ga/${g.ga}"><div class="t"><span class="ga">${g.ga}</span>${esc(g.ja)}</div><div class="sub">${esc(g.de)}</div></a>`).join('')}` : ''}
    <h2 class="pad-x">本文 <span class="muted" id="tcount">探しています…</span></h2><div id="thits"></div>`;
  if (gaq) { $('#tcount').textContent = ''; return; }
  // 2) 本文（本ごとに最大5件、全体で300件まで）
  const out = $('#thits');
  let total = 0, shownBooks = 0;
  const textBooks = state.books.filter(b => b.files.length);
  for (const b of textBooks) {
    for (const f of b.files) {
      if (seq !== searchSeq) return;
      const lines = await getLines(f.path);
      const found = [];
      for (let i = 0; i < lines.length && found.length < 200; i++) {
        if (lines[i].length > 1 && (nf(lines[i]).includes(nq) || (lines[i].includes('《') && nf(noRuby(lines[i])).includes(nq)))) found.push(i);
      }
      if (!found.length) continue;
      total += found.length; shownBooks++;
      const secs = state.sections[f.path] || [];
      const secOf = i => { let s = 0; for (let k = 0; k < secs.length; k++) if (secs[k].line <= i) s = k; return s; };
      out.insertAdjacentHTML('beforeend', `<details class="hitbook"><summary><span class="t">${esc(b.title)}</span> <span class="muted">${f.translator ? esc(f.translator) + ' 訳 ・ ' : ''}${found.length}${found.length >= 200 ? '+' : ''} 件</span></summary>
        ${found.slice(0, 30).map(i => `<a class="row hit" href="#/read?f=${encodeURIComponent(f.path)}&s=${secOf(i)}&p=L${i}"><div class="sub">${esc(secs[secOf(i)] ? secs[secOf(i)].title : '')}</div><div class="snip">${snippet(lines[i], q)}</div></a>`).join('')}</details>`);
      $('#tcount').textContent = `${shownBooks} 冊・${total} 件…`;
      await new Promise(r => setTimeout(r));
    }
  }
  if (seq === searchSeq) $('#tcount').textContent = total ? `${shownBooks} 冊・${total} 件` : 'ありません';
}
// ふりがなと ｜ を除いた文（検索がふりがなで途切れないように）
const noRuby = s => s.replace(/[｜|](?=[^《》｜|。]{1,20}《)/g, '').replace(/《[^》]*》/g, '');
function snippet(line, q) {
  if (nf(noRuby(line)).includes(nf(q))) line = noRuby(line);
  const L = nf(line), i = Math.max(0, L.indexOf(nf(q)));
  const a = Math.max(0, i - 40), s = line.slice(a, i + q.length + 60);
  const k = nf(s).indexOf(nf(q));
  return (a ? '…' : '') + (k >= 0 ? esc(s.slice(0, k)) + '<mark>' + esc(s.slice(k, k + q.length)) + '</mark>' + esc(s.slice(k + q.length)) : esc(s)) + '…';
}

// ---------- 読む ----------
async function getLines(path) {
  if (state.textCache.has(path)) return state.textCache.get(path);
  const t = (await DB.get('data', 'text:' + path)) || '';
  const lines = t.replace(/\r\n/g, '\n').split('\n');
  if (state.textCache.size > 6) state.textCache.delete(state.textCache.keys().next().value);
  state.textCache.set(path, lines);
  return lines;
}
const SEP = /^[\s　]*│{2,}・│{2,}[\s　]*$/;
// 本文中の図（12-20）: 「［図：GA294-01 説明］」の行は、図書館データの figures の画像（黒板絵は黒地に白線）を出す
const FIG = /^[\s　]*［図：([A-Za-z0-9_-]+)[\s　]*([^］]*)］[\s　]*$/;
function fmt(line) {
  let h = esc(line);
  h = h.replace(/【([^【】]*)】/g, '<strong>$1</strong>');
  h = h.replace(/[À-ɏ]+/g, '<span class="up">$&</span>');  // 全角のない ä・ß などは縦書きで立てる（12-28）
  h = h.replace(/[｜|]([^《》｜|。]{1,20})《([^》]+)》/g, '<ruby>$1<rt>$2</rt></ruby>'); // ｜はふりがなの始まりの印
  h = h.replace(/([一-鿿々〆ヶ]+)《([^》]+)》/g, '<ruby>$1<rt>$2</rt></ruby>');
  return h;
}
const prefs = { size: +(localStorage.size || 18), vert: localStorage.vert === '1' };
async function renderRead(path, s, p, autoplay, openCard) {
  const b = bookOfPath(path);
  const lines = await getLines(path);
  const secs = state.sections[path] && state.sections[path].length ? state.sections[path] : [{ title: '本文', line: 0 }];
  s = Math.min(Math.max(0, s), secs.length - 1);
  const from = s === 0 ? 0 : secs[s].line, to = s + 1 < secs.length ? secs[s + 1].line : lines.length;
  setTitle(b ? b.title : '本文');
  if (b) setUp(`#/book/${encodeURIComponent(b.id)}`);
  $('#topright').innerHTML = `<button class="icon" id="aa" aria-label="表示">Aa</button>`;
  const marks = (await getMarks()).filter(m => m.path === path);
  const notesAll = await getNotes();
  const { m: notes, moved } = relocateNotes(notesAll, path, lines);
  if (moved) saveNotes(notesAll);
  const paras = [];
  // 著者の文章でない章（訳者あとがき・解説・参考文献など）は、段落の評価・疑問メモ・読み上げを出さない
  const na = !!secs[s].na;
  const flat = /^シュタイナー全集一覧/.test(secs[s].title);  // 番号の並ぶ一覧は、字下げも両端ぞろえもしない（行頭がそろわないため。本人の指示12-20）
  // 行頭に空白が2つ以上ある行が続くところ（字下げした引用・詩など）は、改行・空行があっても1段落にまとめる（ユーザー指定12-19）。
  // 段落は最初の行の番号で呼ぶ。中の行に付いていた評価・メモ・しおりは最初の行へ寄せる。
  // ふつうの段落の字下げが2字以上の本（戯曲・秘教講義など）もあるので、その本でいちばん多い字下げより深い行だけを数える。
  const IND = { test: L => indW(L) >= indTh };
  const indW = L => L.length - L.replace(/^[　 ]+/, '').length;
  const wc = {};
  for (const L of lines) if (L.trim() && !SEP.test(L)) wc[indW(L)] = (wc[indW(L)] || 0) + 1;
  const indMode = +Object.keys(wc).reduce((a, k) => wc[k] > (wc[a] || 0) ? k : a, 0);
  const indTh = Math.max(2, indMode + 1);
  let notesMoved = false;
  for (let i = from; i < to; i++) {
    const L = lines[i];
    if (!L.trim() || SEP.test(L)) continue;
    const fm = L.match(FIG);
    if (fm) { paras.push(`<figure class="fig" data-l="${i}"><img data-fig="${esc(fm[1])}" alt="${esc(fm[2] || '図')}"></figure>`); continue; }
    const isHead = i === secs[s].line && i > 0;  // 最初の区分でも見出しは見出しとして出す（目次を除いたため）
    let html, group = [i];
    if (!isHead && IND.test(L)) {
      for (let j = i + 1; j < to; j++) {
        if (!lines[j].trim()) continue;
        if (SEP.test(lines[j]) || !IND.test(lines[j])) break;
        group.push(j);
      }
      if (group.length > 1) {
        html = group.map(j => fmt(lines[j].replace(/^[　 ]+/, ''))).join('<br>');
        for (const j of group.slice(1)) if (notes[j]) { if (!notes[i]) notes[i] = notes[j]; delete notes[j]; notesMoved = true; }
        i = group[group.length - 1];
      }
    }
    const marked = marks.some(m => group.includes(m.line));
    const cls = group.length > 1 ? ' ind' : '';
    if (!html) html = fmt(L.replace(/^[　 ]+/, isHead || flat ? '' : '　'));
    if (isHead) paras.push(`<p data-l="${group[0]}" class="h${marked ? ' marked' : ''}">${html}</p>`);
    else if (na) paras.push(`<p data-l="${group[0]}" class="${(marked ? 'marked' : '') + cls}">${html}</p>`);
    else if (!isProse(group.map(j => lines[j]).join(''))) paras.push(`<p data-l="${group[0]}" class="np${(marked ? ' marked' : '') + cls}">${html}</p>`);  // 題・日付・場所・署名などは評価もカードも付けない（本人の指示12-26）
    else paras.push(paraBlock(group[0], html, notes[group[0]], marked, cls));
  }
  if (notesMoved) saveNotes(notesAll);
  const nav = `<div class="secnav">
      <button class="btn" ${s > 0 ? '' : 'disabled'} data-s="${s - 1}">‹ 前へ</button>
      <select id="secsel">${secs.map((x, i) => `<option value="${i}" ${i === s ? 'selected' : ''}>${esc(x.title.slice(0, 40))}</option>`).join('')}</select>
      <button class="btn" ${s + 1 < secs.length ? '' : 'disabled'} data-s="${s + 1}">次へ ›</button></div>`;
  // 上に「何番目の区分か」だけを出す。目次（本のページ）へは上のバーの ∧ で戻る（「目次へ」のリンクは本人の指示で12-20に外した）
  const secNo = secs.length > 1 ? `<p class="small muted rtoc">${s + 1} / ${secs.length}</p>` : '';
  view.innerHTML = `<div class="reader ${prefs.vert ? 'vert' : ''}" style="--fs:${prefs.size}px">${secNo}<p class="small muted rprog" id="rprog"></p>${nav}<div class="text${flat ? ' flat' : ''}">${paras.join('')}</div>${nav}</div>
    <div id="aapanel" hidden class="panel">
      <div>文字 <button class="btn" data-fs="-1">小</button><button class="btn" data-fs="1">大</button></div>
      <div><button class="btn" id="vt">${prefs.vert ? '横書きにする' : '縦書きにする'}</button></div>
    </div>`;
  const reader = $('.reader');
  dictLink([...view.querySelectorAll('.text p:not(.h)')]);  // 用語に辞典へのリンクを張る（音声の位置合わせより前に）
  view.querySelectorAll('img[data-fig]').forEach(im => DB.get('data', 'fig:' + im.dataset.fig).then(u => {
    if (u) im.src = u; else im.replaceWith(Object.assign(document.createElement('span'), { className: 'muted', textContent: '［図：' + im.alt + '］' }));
  }));
  view.querySelectorAll('.secnav').forEach(n => {
    n.onclick = e => { if (e.target.dataset.s) go(`#/read?f=${encodeURIComponent(path)}&s=${e.target.dataset.s}`); };
    n.querySelector('select').onchange = e => go(`#/read?f=${encodeURIComponent(path)}&s=${e.target.value}`);
  });
  $('#aa').onclick = () => { $('#aapanel').hidden = !$('#aapanel').hidden; };
  $('#aapanel').onclick = e => {
    if (e.target.dataset.fs) { prefs.size = Math.min(30, Math.max(13, prefs.size + 2 * e.target.dataset.fs)); localStorage.size = prefs.size; reader.style.setProperty('--fs', prefs.size + 'px'); }
    if (e.target.id === 'vt') { prefs.vert = !prefs.vert; localStorage.vert = prefs.vert ? '1' : '0'; route(); }
  };
  // 段落ごとの評価と疑問メモ
  const textEl = $('.text');
  const ctx = { path, s, lines, book: b ? b.title : '', tr: (b && (b.files.find(f => f.path === path) || {}).translator) || '', sec: secs[s].title };
  let markL = null, ratedL = null;   // 評価した段落と、その次の段落（続きから読む位置）
  ctx.onRated = (line, on) => {
    const pjs = [...textEl.querySelectorAll('.pj')], k = pjs.findIndex(x => +x.dataset.l === line);
    if (on && k >= 0) { markL = pjs[Math.min(k + 1, pjs.length - 1)].dataset.l; ratedL = line; }
    showProg(); remember();
  };
  const showProg = () => {
    if (secs[s].na === 2) { $('#rprog').textContent = ''; return; }  // はしがき・年譜など、読み進めの印が要らないと本人が決めた章
    if (na) { $('#rprog').textContent = 'この章は著者の文章ではないので、段落の評価・疑問メモ・読み上げはありません。'; return; }
    const c = ctx.count(); $('#rprog').textContent = c.all ? `読んだ段落 ${c.done} / ${c.all}（段落をタップすると疑問メモが開きます）` : '';
  };
  if (!na) bindParaNotes(textEl, notesAll, ctx);
  showProg();
  // 段落をタップ：左端（縦書きでは上端）ならしおり、それ以外は疑問メモのカードを開く・閉じる
  textEl.onclick = async e => {
    if (e.target.closest('.ui')) return;
    const el = e.target.closest('p'); if (!el) return;
    // 辞典へのリンク：戻ったときに今の段落へ帰れるよう、位置を書いておいてから移る
    if (e.target.closest('a.dl')) { history.replaceState(null, '', `#/read?f=${encodeURIComponent(path)}&s=${s}&p=L${el.dataset.l}`); return; }
    const r = el.getBoundingClientRect();
    const edge = prefs.vert ? e.clientY - r.top < 28 : e.clientX - r.left < 28;
    if (!edge) { const pj = el.closest('.pj'); if (pj && ctx.toggle && !(getSelection() || '').toString()) ctx.toggle(pj); return; }
    const line = +el.dataset.l;
    // まとめた段落なら、次の段落の手前までの行を同じ段落とみなす
    const nx = (el.closest('.pj') || el).nextElementSibling, end = nx && nx.dataset.l ? +nx.dataset.l : to;
    const inPara = m => m.path === path && m.line >= line && m.line < end;
    let all = await getMarks();
    if (all.some(inPara)) all = all.filter(m => !inPara(m));
    else all.push({ path, s, line, p: 'L' + line, snip: lines[line].trim().slice(0, 60), at: Date.now() });
    await DB.put('state', 'marks', all);
    el.classList.toggle('marked');
  };
  // 開いた位置へ
  // 1段落にまとめた行の途中を指していても、その段落を開く
  const target = p && p.startsWith('L') ? [...view.querySelectorAll('.text p[data-l]')].filter(x => +x.dataset.l <= +p.slice(1)).pop() || null : null;
  // 本のページの質問リストから来たときは、その段落のカードを開いて回答を見せる
  const tpj = openCard && target && target.closest('.pj');
  if (tpj && ctx.toggle) {
    if (tpj.querySelector('.pcard').hidden) ctx.toggle(tpj);
    const h = ($('header#top') || { offsetHeight: 0 }).offsetHeight;
    if (prefs.vert) tpj.scrollIntoView({ inline: 'center' });
    else window.scrollTo(0, tpj.getBoundingClientRect().top + window.scrollY - h - 8);
  } else if (target) { target.scrollIntoView({ block: 'center', inline: 'center' }); target.classList.add('flash'); }
  else if (prefs.vert) reader.scrollLeft = reader.scrollWidth;
  // 読んでいる位置を覚える
  let timer;
  const remember = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const ps = view.querySelectorAll('.text p');
      let cur = ps[0];
      for (const el of ps) { const r = el.getBoundingClientRect(); if (prefs.vert ? r.right <= innerWidth : r.top >= 60) { cur = el; break; } }
      let L = cur ? +cur.dataset.l : null;
      // 段落を評価したら、その次の段落を続きの位置にする（ずっと前へ戻って読んでいるときは今の位置）
      if (markL != null) {
        const re = textEl.querySelector(`.pj[data-l="${ratedL}"]`), rr = re && re.getBoundingClientRect();
        // 評価した段落が画面より後ろへ行った（前へ戻って読んでいる）ときは、今の位置を使う
        if (!rr || (prefs.vert ? rr.right < 0 : rr.top > innerHeight)) markL = null;
        else if (L == null || +markL > L) L = +markL;
      }
      const rec = (await getRecent()).filter(r => r.path !== path);
      rec.unshift({ path, s, p: L != null ? 'L' + L : 0, at: Date.now() });
      await DB.put('state', 'recent', rec.slice(0, 30));
    }, 600);
  };
  remember();
  const tgt = prefs.vert ? reader : window;
  tgt.addEventListener('scroll', remember, { passive: true });
  state.cleanup = () => tgt.removeEventListener('scroll', remember);
  await attachPlayer(path, s, autoplay);
}

boot();
