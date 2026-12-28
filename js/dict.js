// 用語辞典：一覧・用語のページ・用語を足す画面と、図書館の本文から辞典へのリンク。
// 本から作った項目は図書館データの dictionary（DB data 'dict'）、この端末で足した項目は DB state 'dict' に置く。
// 足した項目は取り込み直しても消えない。リンクは本文を表示するときに張るので、項目を足せばすべての本にすぐ反映される。
// 説明の中のリンクは {{用語}} または {{表示|用語}}。「→用語、用語。」もリンクにする。
'use strict';

const DICT = { src: '', book: [], mine: {}, by: new Map(), re: null, filter: '' };
const dnorm = s => String(s || '').normalize('NFKC').replace(/[ 　]/g, '').replace(/[―‐‑–—−-]/g, '-').toLowerCase();
const dhref = t => '#/dict/' + encodeURIComponent(t);

async function loadDict() {
  const d = await DB.get('data', 'dict');
  DICT.src = (d && d.source) || ''; DICT.book = (d && d.entries) || [];
  DICT.mine = (await DB.get('state', 'dict')) || {};
  indexDict();
}
const saveMine = () => DB.put('state', 'dict', DICT.mine);
function indexDict() {
  // by: 用語（正規化） → { t, y, book, mine }。al（別の訳語）は項目がないときだけ、その項目を指す
  const by = new Map();
  for (const e of DICT.book) by.set(dnorm(e.t), { t: e.t, y: e.y, book: e });
  for (const e of Object.values(DICT.mine)) {
    const k = dnorm(e.t), x = by.get(k);
    if (x) x.mine = e; else by.set(k, { t: e.t, y: e.y || e.t, mine: e });
  }
  const alias = new Map();
  for (const x of by.values()) for (const a of (x.mine && x.mine.al) || []) if (!by.has(dnorm(a)) && !alias.has(dnorm(a))) alias.set(dnorm(a), { t: a, x });
  DICT.by = by; DICT.alias = alias;
  DICT.re = null;
}
const dget = t => { const k = dnorm(t), a = DICT.alias && DICT.alias.get(k); return DICT.by.get(k) || (a && a.x) || null; };
// 送り先だけの項目（→）は、送り先に項目があればそこを直接開く
function dtarget(t) {
  let x = dget(t);
  for (let i = 0; i < 3 && x && !x.mine && x.book && x.book.to; i++) { const n = dget(x.book.to); if (!n || n === x) break; x = n; }
  return x;
}

// ---------- 五十音順 ----------
const VROW = {}; for (const [cs, v] of [['アカサタナハマヤラワ', 'ア'], ['イキシチニヒミリ', 'イ'], ['ウクスツヌフムユル', 'ウ'], ['エケセテネヘメレ', 'エ'], ['オコソトノホモヨロヲ', 'オ']]) for (const c of cs) VROW[c] = v;
const SMALL = { 'ァ': 'ア', 'ィ': 'イ', 'ゥ': 'ウ', 'ェ': 'エ', 'ォ': 'オ', 'ッ': 'ツ', 'ャ': 'ヤ', 'ュ': 'ユ', 'ョ': 'ヨ', 'ヮ': 'ワ' };
function dkey(y) {
  let r = '';
  for (let c of String(y || '').normalize('NFKC').replace(/ヴ/g, 'ウ')) {
    if (c >= 'ぁ' && c <= 'ゖ') c = String.fromCharCode(c.charCodeAt(0) + 0x60);
    c = c.normalize('NFD')[0]; c = SMALL[c] || c;
    if (c === 'ー') c = VROW[r[r.length - 1]] || '';
    if (c >= 'ア' && c <= 'ン') r += c;
  }
  return r;
}
const ROWS = [['あ', 'アイウエオ'], ['か', 'カキクケコ'], ['さ', 'サシスセソ'], ['た', 'タチツテト'], ['な', 'ナニヌネノ'], ['は', 'ハヒフヘホ'], ['ま', 'マミムメモ'], ['や', 'ヤユヨ'], ['ら', 'ラリルレロ'], ['わ', 'ワヲン']];
function dictList() {
  return [...DICT.by.values()].map(x => ({ x, k: dkey(x.y) || 'ン' })).sort((a, b) => a.k < b.k ? -1 : a.k > b.k ? 1 : a.x.t.localeCompare(b.x.t, 'ja'));
}

// ---------- 説明の文 ----------
const dplain = s => String(s || '').replace(/\{\{(?:([^|{}]*)\|)?([^{}]*)\}\}/g, (_, a, b) => a || b);
function dlinkHtml(show, t) {
  const x = dtarget(t);
  return `<a class="dl${x ? '' : ' miss'}" href="${dhref(x ? x.t : t)}">${esc(show)}</a>`;
}
function dbody(s) {
  // 「→用語、用語。」を {{}} にそろえてから HTML にする
  s = String(s).replace(/→([^。\n{}→]+)/g, (_, w) => '→' + w.split('、').map(v => v.trim() ? `{{${v.trim()}}}` : '').join('、'));
  let out = '', at = 0;
  for (const m of s.matchAll(/\{\{(?:([^|{}]*)\|)?([^{}]*)\}\}/g)) { out += fmt(s.slice(at, m.index)) + dlinkHtml(m[1] || m[2], m[2]); at = m.index + m[0].length; }
  return out + fmt(s.slice(at));
}

// ---------- 本文から辞典へのリンク ----------
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isK = c => /[一-鿿々〆ヶ]/.test(c || ''), isT = c => /[ァ-ヺー]/.test(c || ''), isH = c => /[ぁ-ん]/.test(c || ''), isA = c => /[A-Za-zＡ-Ｚａ-ｚÀ-ÿ0-9０-９]/.test(c || '');
const PLAIN1 = '人手目耳国数角指服影';  // 「この人」「耳にする」など、ふだんの言い回しで多く出る1字は、本文からはリンクしない（辞典の説明の中の＊は別）
function dictRe() {
  if (DICT.re) return DICT.re;
  const ts = new Set();
  for (const x of DICT.by.values()) ts.add(x.t);
  for (const a of DICT.alias.values()) if (a.t.length > 1) ts.add(a.t);  // 「私」のような1字の別訳は、ふつうの言葉を拾いすぎるので使わない
  const list = [...ts].filter(t => t.length > 1 || (isK(t) && !PLAIN1.includes(t))).sort((a, b) => b.length - a.length);
  DICT.re = list.length ? new RegExp(list.map(t => reEsc(t).replace(/[―‐‑–—−-]/g, '[―‐‑–—−ー-]').replace(/[0-9０-９]/g, d => { const n = d.normalize('NFKC'); return `[${n}${String.fromCharCode(n.charCodeAt(0) + 0xFEE0)}]`; })).join('|'), 'g') : /(?!)/g;
  return DICT.re;
}
// 語の切れ目か。「愛情」の愛、「満足」の足、「意識的」の意識などは拾わない
function dictEdge(w, p, n) {
  const a = w[0], z = w[w.length - 1];
  if ((isK(a) && isK(p)) || (isT(a) && isT(p)) || (isA(a) && isA(p))) return false;
  if (isT(z) && isT(n)) return false;
  if (isA(z) && isA(n)) return false;
  if (isK(z) && isK(n) && w.length <= 2) return false;
  if (isK(z) && w.length === 1 && isH(n) && !/[がはをのにへともでや]/.test(n)) return false;  // 「悪い」「愛する」「頭ごなし」など
  if (isH(z) && isH(n) && !/[がはをのにへともでや]/.test(n)) return false;                     // 「動きます」「恐れる」など
  return true;
}
// 段落の列 els にリンクを張る。同じ用語は、近く（8段落以内）に同じリンクがあれば省く。self はその用語自身のページ
function dictLink(els, self) {
  if (!DICT.by.size) return;
  const re = dictRe(), last = new Map();
  els.forEach((el, pi) => {
    for (const a of el.querySelectorAll('a.dl')) last.set(decodeURIComponent(a.getAttribute('href').slice(7)), pi);
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('a, rt, ruby, .ui') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
    for (const node of nodes) {
      const s = node.data; let at = 0, frag = null;
      const side = (sib, end) => { if (!sib) return ''; const t = sib.nodeName === 'RUBY' ? sib.firstChild.textContent : sib.textContent; return end ? t.slice(-1) : t[0]; };
      re.lastIndex = 0;
      for (let m; (m = re.exec(s));) {
        const i = m.index, j = i + m[0].length;
        if (!dictEdge(m[0], i ? s[i - 1] : side(node.previousSibling, true), j < s.length ? s[j] : side(node.nextSibling, false))) { re.lastIndex = i + 1; continue; }
        const x = dtarget(m[0]);
        if (!x || x === self || (last.has(x.t) && pi - last.get(x.t) < 8)) continue;
        last.set(x.t, pi);
        frag = frag || document.createDocumentFragment();
        frag.append(s.slice(at, i));
        const a = document.createElement('a'); a.className = 'dl'; a.href = dhref(x.t); a.textContent = m[0];
        frag.append(a); at = j;
      }
      if (frag) { frag.append(s.slice(at)); node.replaceWith(frag); }
    }
  });
}

// ---------- 画面 ----------
function renderDictPage(parts, params) {
  if (parts[0] === 'dictadd') return renderDictAdd(params.get('t') || '');
  return parts[1] ? renderDictTerm(parts[1]) : renderDictList();
}
const NODICT = '<p class="pad muted">図書館データに辞典がまだ入っていません。<a class="link" href="#/settings">設定</a>の「新しいデータを取り込む」で、新しい図書館データ.json.gz を取り込んでください。</p>';
// 説明の中に出てくるのに、まだ項目がない用語（多く出てくる順）
function dictMissing() {
  const c = new Map();
  const add = t => { if (!dget(t)) c.set(t, (c.get(t) || 0) + 1); };
  for (const x of DICT.by.values()) {
    if (x.book && x.book.to) add(x.book.to);
    for (const e of [x.book, x.mine]) for (const p of (e && e.b) || []) {
      for (const m of p.matchAll(/\{\{(?:[^|{}]*\|)?([^{}]*)\}\}/g)) add(m[1]);
      if (e === x.mine) for (const m of p.matchAll(/→([^。\n{}→]+)/g)) m[1].split('、').forEach(v => v.trim() && add(v.trim()));
    }
  }
  return [...c].sort((a, b) => b[1] - a[1]);
}
function renderDictList() {
  setTitle('辞典');
  const all = dictList();
  const miss = dictMissing();
  view.innerHTML = `
    <div class="filters pad">
      <input class="txt" type="search" id="dq" placeholder="用語・読み・ドイツ語で絞り込む" value="${esc(DICT.filter)}">
      <div class="chips" id="drows">${ROWS.map(([l, cs]) => `<button class="chip" data-r="${l}" ${all.some(a => cs.includes(a.k[0])) ? '' : 'disabled'}>${l}</button>`).join('')}</div>
      <div class="dbar"><a class="btn" href="#/dictadd">＋ 用語を足す</a><span class="muted count" id="dcount"></span></div>
    </div>
    ${all.length ? '' : NODICT}
    <div id="list"></div>
    ${miss.length ? `<details class="dmiss"><summary class="group">まだ項目のない用語 <span class="muted">${miss.length}</span></summary><p class="pad-x muted small">説明の中に出てくるのに、まだ辞典にない用語です。開くと Claude に聞いて項目を作れます。</p><div class="chips pad">${miss.map(([t]) => `<a class="chip" href="${dhref(t)}">${esc(t)}</a>`).join('')}</div></details>` : ''}`;
  const draw = () => {
    const q = dnorm(DICT.filter), qk = dkey(DICT.filter);
    const hit = all.filter(({ x, k }) => !q || dnorm(x.t).includes(q) || (qk && k.startsWith(qk) && /^[ぁ-んァ-ヶー]+$/.test(DICT.filter.trim())) ||
      [x.book, x.mine].some(e => e && (dnorm(e.de).includes(q) || (e.al || []).some(a => dnorm(a).includes(q)))));
    let cur = '';
    $('#list').innerHTML = hit.map(({ x, k }) => {
      const r = (ROWS.find(([, cs]) => cs.includes(k[0])) || ['わ'])[0], e = x.book || x.mine;
      const head = r !== cur ? `<div class="drow" id="drow-${r}">${(cur = r)}行</div>` : '';
      const sub = x.mine && (!x.book || !x.book.b) ? x.mine.b[0] : e.to ? '→' + e.to : e.b[0];
      return head + `<a class="row" href="${dhref(x.t)}"><div class="t">${esc(x.t)}<span class="dde">${esc((x.book && x.book.de) || (x.mine && x.mine.de) || '')}</span>${x.mine ? '<span class="badge cand">足した項目</span>' : ''}</div><div class="sub dsn">${esc(dplain(sub).slice(0, 80))}</div></a>`;
    }).join('') || (all.length ? `<p class="pad muted">ありません。<a class="link" href="#/dictadd?t=${encodeURIComponent(DICT.filter.trim())}">「${esc(DICT.filter.trim())}」を足す</a></p>` : '');
    $('#dcount').textContent = `${hit.length} 項目`;
  };
  $('#dq').oninput = e => { DICT.filter = e.target.value; draw(); };
  $('#drows').onclick = e => { const r = e.target.dataset.r; if (!r) return; if (DICT.filter) { DICT.filter = ''; $('#dq').value = ''; draw(); } const t = $('#drow-' + r); if (t) window.scrollTo(0, t.offsetTop - $('#top').offsetHeight); };
  draw();
}
function searchBtns(t, words) {
  const b = (w, c) => `<a class="btn${c}" href="#/search?q=${encodeURIComponent(w)}">⌕ 「${esc(w)}」で検索</a>`;
  return `<p class="dsearch">${b(t, ' primary')}${(words || []).filter(w => w !== t).map(w => b(w, '')).join('')}</p>`;
}
function renderDictTerm(t) {
  const x = dget(t);
  setUp('#/dict');
  if (!x) {
    setTitle(t);
    view.innerHTML = `<article class="pad dict"><h2>${esc(t)}</h2><p class="muted">この用語の項目は、まだ辞典にありません。</p>${searchBtns(t)}<div id="addbox"></div></article>`;
    return bindDictAdd($('#addbox'), t);
  }
  setTitle(x.t);
  const { book, mine } = x;
  const y = x.y && x.y !== x.t ? `<span class="dy">${esc(x.y)}</span>` : '';
  const de = (book && book.de) || (mine && mine.de) || '';
  view.innerHTML = `<article class="pad dict">
      <h2>${esc(x.t)}${y}</h2>
      ${de ? `<p class="de" lang="de">${esc(de)}</p>` : ''}
      ${searchBtns(x.t, [...((book && book.s) || []), ...((mine && mine.al) || [])])}
      ${book ? `<div class="dtext">${book.to ? `<p>→${dlinkHtml(book.to, book.to)}</p>` : ''}${(book.b || []).map(p => `<p>　${dbody(p)}</p>`).join('')}</div>
        <p class="muted small">${esc(DICT.src)}</p>` : ''}
      ${mine ? `${book ? '<h3>足した説明</h3>' : ''}<div class="dtext">${mine.b.map(p => `<p>　${dbody(p)}</p>`).join('')}</div>
        ${mine.al && mine.al.length ? `<p class="small">別の訳語：${esc(mine.al.join('、'))}</p>` : ''}
        <p class="muted small">Claude の回答から作った項目（${new Date(mine.at).toLocaleDateString('ja-JP')}）</p>
        <button class="btn" id="dredo">聞き直す</button><button class="btn" id="ddel">この項目を消す</button><div id="addbox"></div>` : ''}
      ${book && !mine ? `<details class="free"><summary>Claude に聞いて説明を足す</summary><div id="addbox"></div></details>` : ''}
    </article>`;
  dictLink([...view.querySelectorAll('.dtext p')], x);
  const box = $('#addbox');
  if (!mine) return bindDictAdd(box, x.t);
  $('#dredo').onclick = () => { if (box.innerHTML) box.innerHTML = ''; else bindDictAdd(box, x.t); };
  let sure = 0;
  $('#ddel').onclick = async e => {
    if (!sure) { sure = 1; e.target.textContent = 'もう一度押すと消えます'; return; }
    delete DICT.mine[mine.t]; await saveMine(); indexDict();
    if (book) route(); else go('#/dict');
  };
}

// ---------- 用語を足す ----------
function dictAsk(ts) {
  const many = ts.length > 1;
  return `シュタイナー図書館の用語辞典に項目を足します。次の用語を説明してください。
${ts.map(t => `・${t}`).join('\n')}

お願い：シュタイナーの最高の専門家として、著作・講演全体を踏まえ、シュタイナーがその用語で何を言おうとしたかが分かるように書いてください。1つの用語につき200〜500字、辞典らしい簡潔な「である」調で、段落は改行で分けてください。用語は高橋巖訳に合わせてください。確かでないことは書かないでください。全集番号や引用元の番号、リンク、箇条書き、太字は付けないでください。
「別の訳語」には、ほかの訳者（西川隆範など）の訳し方や別の表記で、本文に出てくれば同じ用語だと言い切れる語だけを「、」で区切って書き、なければ「なし」としてください。
説明の最後の行に、合わせて読むとよい用語を「→用語、用語。」の形で3つまで書いてください。

アプリに取り込むので、${many ? '用語ごとに' : ''}次の形のまま書き、最後に【おわり】の行を付けてください。
${ts.map(t => `【用語】${t}
【読み】（ひらがな。カタカナの部分はカタカナのまま）
【ドイツ語】（原語）
【別の訳語】（なければ なし）
【説明】
（説明の文）
→（用語、用語。）`).join('\n\n')}
【おわり】`;
}
function parseDict(text) {
  const out = [];
  text = String(text || '').replace(/\r/g, '').replace(/```[a-z]*/g, '').replace(/\*\*/g, '').replace(/\u00a0/g, ' ');
  const stop = text.indexOf('【おわり】'); if (stop >= 0) text = text.slice(0, stop);
  for (const part of text.split(/【用語】/).slice(1)) {
    const f = { 用語: '' }; let cur = '用語', at = 0;
    for (const m of part.matchAll(/【(読み|ドイツ語|別の訳語|説明)】/g)) { f[cur] = part.slice(at, m.index); cur = m[1]; at = m.index + m[0].length; }
    f[cur] = part.slice(at);
    const one = s => String(s || '').replace(/^[\s：:]+|\s+$/g, '');
    const t = one(f.用語).split('\n')[0].trim(), b = one(f.説明).split('\n').map(l => l.trim()).filter(l => l && !/^→?（.*）$/.test(l));
    if (!t || !b.length || b[0] === '（説明の文）') continue;
    const opt = s => { const v = one(s).split('\n')[0].trim(); return /^（.*）$|^なし/.test(v) ? '' : v; };
    out.push({ t, y: opt(f.読み) || t, de: opt(f.ドイツ語), al: opt(f.別の訳語).split(/[、,，]/).map(s => s.trim()).filter(s => s && s !== t), b, at: Date.now() });
  }
  return out;
}
function renderDictAdd(t) {
  setTitle('用語を足す'); setUp('#/dict');
  view.innerHTML = `<article class="pad dict"><h2>用語を足す</h2><div id="addbox"></div></article>`;
  bindDictAdd($('#addbox'), t, true);
}
// 用語の欄・Claude に聞く文・回答の貼り付け欄。fix が false なら用語は t に決まっている
function bindDictAdd(box, t, edit = false) {
  box.innerHTML = `
    <div class="dstep"><b>1</b> ${edit ? '用語を入れる（「、」で区切って何語でも）' : 'Claude に聞く文をコピーする'}</div>
    ${edit ? `<input class="txt" id="dt" value="${esc(t)}" placeholder="例：自我、輪廻" autocapitalize="off">
    <div class="dstep"><b>2</b> Claude に聞く文をコピーして、Claude に送る</div>` : ''}
    <p class="ask dask" id="dask"></p>
    <button class="btn primary" id="dcopy">文をコピー</button>${navigator.share ? '<button class="btn" id="dshare">Claude に送る</button>' : ''}
    <div class="dstep"><b>${edit ? 3 : 2}</b> Claude の回答をコピーして、貼り付ける</div>
    <textarea class="txt" id="dans" rows="4" placeholder="Claude の回答をここに貼り付ける"></textarea>
    <button class="btn primary" id="dsave">辞典に登録する</button>
    <p class="small muted" id="dmsg" aria-live="polite"></p>`;
  const msg = $('#dmsg', box), dt = $('#dt', box), ask = $('#dask', box);
  const terms = () => dt ? [...new Set(dt.value.split(/[、,，\n]/).map(s => s.trim()).filter(Boolean))] : [t];
  const draw = () => { const ts = terms(); ask.textContent = ts.length ? dictAsk(ts) : '用語を入れると、ここに Claude に聞く文が出ます。'; $('#dcopy', box).disabled = !ts.length; if ($('#dshare', box)) $('#dshare', box).disabled = !ts.length; };
  if (dt) dt.oninput = draw;
  draw();
  $('#dcopy', box).onclick = async e => {
    try { await navigator.clipboard.writeText(ask.textContent); e.target.textContent = 'コピーしました'; setTimeout(() => { e.target.textContent = '文をコピー'; }, 2500); }
    catch { msg.textContent = 'コピーできませんでした。上の文を長押しでコピーしてください。'; }
  };
  if ($('#dshare', box)) $('#dshare', box).onclick = () => navigator.share({ text: ask.textContent }).catch(() => {});
  $('#dsave', box).onclick = async () => {
    let text = $('#dans', box).value;
    if (!text.trim()) { try { text = await navigator.clipboard.readText(); } catch { text = ''; } }
    if (text.trim() === ask.textContent.trim()) text = '';   // 聞く文そのものを貼ったとき
    const es = parseDict(text);
    if (!es.length) { msg.textContent = '回答の中に「【用語】…【説明】…」の形が見つかりませんでした。Claude の回答を全部コピーして貼り付けてください。'; return; }
    for (const e of es) {
      // 決まった用語のページから足すときは、その用語の名前で登録する
      if (!dt && es.length === 1 && dnorm(e.t) !== dnorm(t)) { e.al = [...new Set([e.t, ...e.al])].filter(a => dnorm(a) !== dnorm(t)); e.t = t; }
      const old = dget(e.t); if (old && dnorm(old.t) === dnorm(e.t)) e.t = old.t;
      DICT.mine[e.t] = e;
    }
    await saveMine(); indexDict();
    if (es.length === 1 && location.hash !== dhref(es[0].t)) return go(dhref(es[0].t));
    if (es.length === 1) return route();
    box.innerHTML = `<p>${es.length} 項目を登録しました。図書館のすべての本から、この用語へのリンクが張られます。</p>${es.map(e => `<a class="row" href="${dhref(e.t)}"><div class="t">${esc(e.t)}</div><div class="sub dsn">${esc(dplain(e.b[0]).slice(0, 80))}</div></a>`).join('')}`;
  };
}
