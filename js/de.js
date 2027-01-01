// ドイツ語原文を読む（試作）。注釈データ de/*.json は Claude が事前に作る。原文は公有（著作権切れ）なのでアプリと一緒に公開する。
'use strict';

const DE = {
  index: null,
  show: JSON.parse(localStorage.deShow || '{"chunks":true,"ja":true,"grammar":true,"words":true}'),
  words: JSON.parse(localStorage.deWords || '[]'),          // 送る前の単語（原形）
  shortcut: localStorage.deShortcut || 'ドイツ語単語に追加',
  anki: new Set(JSON.parse(localStorage.deAnki || '[]')),   // Ankiに登録済みの単語（正規化した原形）
  ankiAt: localStorage.deAnkiAt || '',
};
// 原形の比べ方：冠詞・sich を外し、コンマや括弧の後ろ（複数形など）を落とし、小文字にする
function normLemma(x) {
  return String(x).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').split(/[,;(（/]/)[0]
    .replace(/^\s*(der|die|das|sich)\s+/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
}
const inAnki = lemma => DE.anki.has(normLemma(lemma));
function setAnkiList(lines, file) {
  DE.anki = new Set(lines.map(normLemma).filter(Boolean));
  DE.ankiAt = new Date().toLocaleString('ja-JP');
  if (file) DE.ankiAt += `、ファイルの更新 ${new Date(file.lastModified).toLocaleString('ja-JP')}・${lines.filter(l => l.trim()).length}行`;
  localStorage.deAnki = JSON.stringify([...DE.anki]); localStorage.deAnkiAt = DE.ankiAt;
}
// 読み上げ（iPhone の音声合成。ドイツ語の声を選ぶ）
DE.rate = +(localStorage.deRate || 0.8);
// 係り受けの解説を充実させたので、一度だけ表示をオンにする
if (!localStorage.deShowV2) { DE.show.grammar = true; localStorage.deShow = JSON.stringify(DE.show); localStorage.deShowV2 = '1'; }
function deVoice() { const vs = speechSynthesis.getVoices().filter(v => /^de/i.test(v.lang)); return vs.find(v => /Anna|Helena|Markus|Petra|Yannick/.test(v.name) && v.localService) || vs.find(v => v.localService) || vs[0]; }
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};
let deUtter = null, deAudio = null;   // Safari は発話オブジェクトが消えると途中で止まるので持っておく
function speakDe(text, btn) {
  if (btn && (btn.dataset.src || (btn.dataset.aid && DE.cur && DE.cur.audio))) return playDeAudio(btn);
  if (!('speechSynthesis' in window)) { alert('この端末では読み上げが使えません'); return; }
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  const ss = speechSynthesis;
  const was = btn && btn.classList.contains('playing');
  document.querySelectorAll('.spk.playing').forEach(b => b.classList.remove('playing'));
  if (ss.speaking || ss.pending) ss.cancel();   // iPhone は話していないときに cancel→speak すると音が出ないことがある
  if (was) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'de-DE'; const v = deVoice(); if (v) u.voice = v;
  u.rate = DE.rate; u.volume = 1;
  deUtter = u;
  if (btn) { btn.classList.add('playing'); u.onend = u.onerror = () => btn.classList.remove('playing'); }
  ss.speak(u);
  if (ss.paused) ss.resume();
}
// 理解度（既読の印）。文ごとに選ぶ。最初は印なし
const DE_LEVELS = [['hard', '難しい'], ['chunk', '短い区切り'], ['whole', '区切り全体'], ['text', 'ドイツ語文章'], ['audio', 'ドイツ語音声']];
DE.levels = JSON.parse(localStorage.deLevels || '{}');   // {テキストid: {'段落-文': 'hard'|…}}
const levelOf = (tid, sid) => (DE.levels[tid] || {})[sid] || '';
function setLevel(tid, sid, lv) {
  const m = DE.levels[tid] || (DE.levels[tid] = {});
  if (!lv || m[sid] === lv) delete m[sid]; else m[sid] = lv;
  localStorage.deLevels = JSON.stringify(DE.levels);
  return m[sid] || '';
}
function levelCount(d) { const m = DE.levels[d.id] || {}; const n = d.paragraphs.reduce((a, p) => a + p.sentences.length, 0); return `既読 ${Object.keys(m).length} / ${n} 文`; }
// 解説を「。」ごとの項目に分ける（「」や（）の中の「。」では切らない）
function splitNotes(t) {
  const out = []; let cur = '', depth = 0;
  for (const ch of String(t)) {
    cur += ch;
    if ('「（('.includes(ch)) depth++; else if ('」）)'.includes(ch)) depth = Math.max(0, depth - 1);
    else if (ch === '。' && depth === 0) { if (cur.trim()) out.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const DE_PARTS = [['ja', '文の意訳'], ['chunks', '前から読む'], ['grammar', '係り受け'], ['words', '単語']];
const saveDeWords = () => { localStorage.deWords = JSON.stringify(DE.words); updateWordBadge(); };

async function loadDeIndex(fresh) {
  if (DE.index && !fresh) return DE.index;
  try { const r = await fetch('de/index.json'); if (!r.ok) throw 0; DE.index = await r.json(); } catch { DE.index = DE.index || { texts: [] }; }
  return DE.index;
}
// アプリを開いたままでも新しい目次が出るよう、前に戻ってきたら目次を読み直す。変わっていれば目次の画面だけ描き直す
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  const old = JSON.stringify(DE.index); await loadDeIndex(true);
  if (location.hash.startsWith('#/dework/') && JSON.stringify(DE.index) !== old) route();
});
const gaKey = g => String(g || '').toUpperCase().replace(/^GA0*/, 'GA');
function deTextsFor(gas) { const ks = (gas || []).map(gaKey); return (DE.index ? DE.index.texts : []).filter(t => ks.includes(gaKey(t.ga))); }
function deWorksFor(gas) {
  const ks = (gas || []).map(gaKey);
  const ws = (DE.index && DE.index.works) || deTextsFor(gas).map(t => ({ id: t.id, ga: t.ga, title_ja: t.title, title_de: '', parts: [{ id: t.id, ja: t.title, de: '', sentences: 0, note: t.note }] }));
  return ws.filter(w => ks.includes(gaKey(w.ga)));
}
const deDone = id => Object.keys(DE.levels[id] || {}).length;
function deLinks(gas) {
  const ws = deWorksFor(gas);
  if (!ws.length) return '';
  return `<h3>ドイツ語原文で読む</h3>${ws.map(w => {
    const n = w.parts.length, na = w.parts.filter(p => p.audio).length;
    const tot = w.parts.reduce((a, p) => a + (p.sentences || 0), 0), done = w.parts.reduce((a, p) => a + deDone(p.id), 0);
    const vor = w.parts.filter(p => /^Vorrede/.test(p.de)).length, nach = w.parts.filter(p => /^Nachwort/.test(p.de)).length;   // まえがき・あとがきは章の数に入れない
    const unit = /Kapitel|Nachwort/.test(w.parts[w.parts.length - 1].de) ? '章' : '講';
    return `<a class="row" href="#/dework/${encodeURIComponent(w.id)}"><span class="t">${esc(w.title_ja)}${w.title_de ? `（${esc(w.title_de)}）` : ''}</span>
      <div class="sub">原文と注釈 ${vor ? `まえがき${vor}・` : ''}${n - vor - nach}${unit}・${nach ? 'あとがき・' : ''}${tot}文${na ? `・音声 ${na === n ? 'すべて' : na + (vor || nach ? '区分' : unit + '分')}` : ''}${done ? `・既読 ${done}文` : ''}　目次へ ›</div></a>`;
  }).join('')}`;
}
const workOf = id => ((DE.index && DE.index.works) || []).find(w => w.parts.some(p => p.id === id));

const deSub = p => { const t = String(p.de || '').replace(/^Kapitel \d+:?\s*/, ''); return t ? esc(t) + ' ・ ' : ''; };
// 著作・講演録ごとのページ：作品の情報と目次
async function renderDeWork(id) {
  const at = location.hash;
  await loadDeIndex(true);
  if (location.hash !== at) return;   // 読み込みを待つ間に別の画面へ移った
  const w = (DE.index.works || []).find(x => x.id === id);
  if (!w) { view.innerHTML = '<p class="pad">この原文は見つかりませんでした。</p>'; return; }
  setTitle(`${w.ga} 原文`);
  setUp(`#/ga/${encodeURIComponent(ga3(w.ga))}`);
  const g = state.gaById && state.gaById[ga3(w.ga)];
  const num = +String(w.ga).replace(/\D/g, '');
  const kind = num <= 50 ? '著作' : '講演録';
  const lect = w.parts.some(p => p.place);
  const jb = w.ja_book && state.byId && state.byId[w.ja_book];
  const tot = w.parts.reduce((a, p) => a + (p.sentences || 0), 0), done = w.parts.reduce((a, p) => a + deDone(p.id), 0);
  view.innerHTML = `<article class="pad">
    <h2><span class="ga">${esc(w.ga)}</span>${esc(w.title_ja)}</h2>
    <p class="de">${esc(w.title_de)}</p>
    <p>${kind}${!lect && w.date ? ` ・ ${esc(w.date)}` : ''}${g && lect ? ` ・ ${esc(g.year)}${g.place ? ' ・ ' + esc(g.place) : ''}` : ''}</p>
    ${g && g.ja && g.ja !== w.title_ja ? `<p class="small">GA一覧の題：${esc(g.ja)}（${esc(g.de)}）</p>` : ''}
    <p class="muted small">原文：${esc(w.source)}<br>注釈（意訳・前から読む訳・係り受け・単語）：${esc(w.annotator)}</p>
    <p class="small">${g ? `<a class="link" href="#/ga/${g.ga}">${g.ga} のページ</a>` : ''}${jb ? `${g ? '　' : ''}<a class="link" href="#/book/${w.ja_book}">日本語訳の本（${esc(jb.title)}）</a>` : ''}</p>
    <p class="small muted">既読 ${done} / ${tot} 文</p>
    <h3>目次</h3>
  </article>
  ${w.parts.map(p => `<a class="row" href="#/de/${encodeURIComponent(p.id)}"><span class="t">${esc(p.ja)}</span>
    <div class="sub">${deSub(p)}${lect ? esc([p.date, p.place].filter(Boolean).join(' ')) + ' ・ ' : ''}${p.sentences}文${p.audio ? ' <span class="badge audio">音声</span>' : ''}${deDone(p.id) ? ` ・ 既読 ${deDone(p.id)}文` : ''}</div></a>`).join('')}`;
}

// 原文の中の単語に印をつける（長い語句から順に）
function markWords(de, words) {
  const list = words.map((w, i) => ({ w: w.w, i })).sort((a, b) => b.w.length - a.w.length);
  const taken = [];
  for (const { w, i } of list) {
    const re = new RegExp(`(^|[^\\p{L}])(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`, 'u');
    let from = 0;
    while (from < de.length) {
      const m = re.exec(de.slice(from));
      if (!m) break;
      const s = from + m.index + m[1].length, e = s + m[2].length;
      if (!taken.some(t => s < t.e && e > t.s)) { taken.push({ s, e, i }); break; }
      from = e;
    }
  }
  taken.sort((a, b) => a.s - b.s);
  let out = '', pos = 0;
  for (const t of taken) { out += esc(de.slice(pos, t.s)) + `<span class="dw${inAnki(words[t.i].lemma) ? ' known' : ''}" data-w="${t.i}">${esc(de.slice(t.s, t.e))}</span>`; pos = t.e; }
  return out + esc(de.slice(pos));
}

// 覚え方（de/memo.json）。原形ごとに {l:見出し, p:品詞, j:意味, n:熟語, s:音声, m:覚え方の行, i:{熟語:覚え方}}
async function loadMemo() {
  if (DE.memo) return;
  try { const r = await fetch('de/memo.json'); if (!r.ok) throw 0; DE.memo = await r.json(); } catch {}
}
// 見出しの原形から冠詞・括弧などを外す（mnemonic/lemmas.py の bare と同じ規則）
function bareLemma(l) {
  l = l.replace(/\s*[（(].*?[)）]/g, '').trim();
  const m = l.match(/^(.+?),\s*(?:der|die|das)(?![\p{L}\d_]).*$/u); if (m) l = m[1];
  return l.replace(/^(?:der|die|das|sich|ein|eine)\s+(?=\S)/, '').trim();
}
// [[原形]] を、その語の説明を開くリンクにする（色は Anki 登録済み=灰、未登録=赤）
const memoText = t => esc(t).replace(/\[\[(.+?)\]\]/g, (_, k) => { const e = DE.memo[k]; return e ? `<span class="mlk${inAnki(e.l) ? ' known' : ''}" role="button" data-k="${k}">${k}</span>` : k; });
function memoHtml(w) {
  const e = DE.memo && DE.memo[bareLemma(w.lemma)]; if (!e) return '';
  const id = (w.note ? w.note.split(' ／ ') : []).filter(x => e.i && e.i[x]);
  if (!e.m && !id.length) return '';
  const de = x => { const m = x.match(/^[^\u3040-\u30ff\u4e00-\u9fff〜（]+/); return m ? m[0].trim() : x; };   // 熟語のドイツ語の部分だけ
  return `<details class="memo"><summary>覚え方</summary>${(e.m || []).map(x => `<div${x.startsWith('[[') && x.includes(']]＝') ? ' class="mroot"' : ''}>${memoText(x)}</div>`).join('')}${[...new Set(id.map(x => `<div class="midi"><b>${esc(de(x))}</b><div>${memoText(e.i[x])}</div></div>`))].join('')}</details>`;
}
// リンクから開く語の説明。原文の単語と同じ形にする
function memoWord(k) { const e = DE.memo[k]; return { w: e.l, lemma: e.l, pos: e.p, ja: e.j, note: (e.n || []).join(' ／ '), src: e.s || '' }; }

function wordRow(w) {
  const on = DE.words.includes(w.lemma);
  return `<div class="wrow"><button class="spk sm" data-aid="${w.aid || ''}"${w.src ? ` data-src="de/${esc(w.src)}.m4a"` : ''} data-say="${esc(w.lemma.replace(/\s*\(.*\)$/, ''))}" aria-label="単語を読み上げ">▶</button><div class="wl"><b class="${inAnki(w.lemma) ? 'known' : 'unknown'}">${esc(w.lemma)}</b>${inAnki(w.lemma) ? ' <span class="muted small">Anki登録済み</span>' : ''} <span class="muted small">${esc(w.pos)}</span>${w.w !== w.lemma ? ` <span class="muted small">（${esc(w.w)}）</span>` : ''}<div>${esc(w.ja)}</div>${w.note ? `<div class="widi"><span class="widl">熟語・用法</span>${w.note.split(' ／ ').map(x => `<div>${esc(x)}</div>`).join('')}</div>` : ''}${memoHtml(w)}</div>
    <button class="addw ${on ? 'on' : ''}" data-lemma="${esc(w.lemma)}" aria-label="単語帳へ">${on ? '✓' : '＋'}</button></div>`;
}

// Qwen3-TTS で作った音声ファイルを鳴らす（消音スイッチに関係なく鳴る。速さは playbackRate）
function playDeAudio(btn) {
  const was = btn.classList.contains('playing');
  if (deAudio) { deAudio.pause(); deAudio = null; }
  document.querySelectorAll('.spk.playing').forEach(b => b.classList.remove('playing'));
  if (was) return;
  const a = new Audio(btn.dataset.src || `de/${DE.cur.audio}${btn.dataset.aid}.m4a`);
  a.preservesPitch = true; a.webkitPreservesPitch = true;
  a.playbackRate = DE.rate; deAudio = a;
  btn.classList.add('playing');
  const done = () => btn.classList.remove('playing');
  a.onended = done;
  a.onerror = () => { done(); deAudio = null; const t = btn.dataset.say; delete btn.dataset.aid; delete btn.dataset.src; speakDe(t, btn); btn.dataset.aid = ''; };
  a.play().then(() => { a.playbackRate = DE.rate; }).catch(done);
}

// ---------- 文の組み立て（係り受け） ----------
// struct の1行: "主文 | 定 kann | 主 nur derjenige | 末 verstehen"、"関係文 → derjenige | 接 der#2 | …"、": 説明"
const ST_ROLE = { '定': ['fin', '定動詞'], '末': ['end', '文末の動詞'], '接': ['cp', '接続詞・関係詞'], '主': ['sb', '主語'], '4': ['obj', '4格目的語'], '3': ['obj', '3格目的語'], '2': ['obj', '2格目的語'], '前': ['obj', '前置詞つき目的語'], '述': ['pd', '述語'], '動作主': ['sb', '動作主'] };
const ST_ORDER = ['定', '末', '接', '主', '動作主', '4', '3', '2', '前', '述'];
function parseStruct(line) {
  const f = line.split(' | ').map(x => x.trim());
  const [kind, to] = f[0].split(' → ');
  const c = { kind, to: to || '', roles: [], more: [], note: '' };
  for (const x of f.slice(1)) {
    if (x.startsWith(':')) { c.note = x.slice(1).trim(); continue; }
    const k = x.split(' ')[0];
    if (k === '続') { c.more.push(x.slice(1).trim()); continue; } // 印のない語句がどの節のものかの指定（表示はしない）
    if (ST_ROLE[k]) c.roles.push([k, x.slice(k.length).trim()]); else c.note = (c.note ? c.note + ' ' : '') + x;
  }
  return c;
}
const stShow = v => v.replace(/#\d+/g, '');
// 原文の中で語句の位置を探す。"der#2" は2番目の der。見つからなければ語ごとに探す。
const stRe = t => new RegExp('(?<![\\p{L}\\p{N}])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'giu');
function stFind(de, v) {
  const m = v.match(/^(.*?)(?:#(\d+))?$/), txt = m[1], n = +(m[2] || 1), out = [];
  const re = stRe(txt);
  let k = 0, r;
  while ((r = re.exec(de))) { if (++k === n) return [[r.index, r.index + txt.length]]; }
  // つながっていない語句は、最初の語から順に後ろへ探す
  let pos = 0;
  for (const w of txt.split(' ')) { const q = stRe(w); q.lastIndex = pos; const x = q.exec(de); if (x) { out.push([x.index, x.index + w.length]); pos = x.index + w.length; } }
  return out;
}
// 文を節（struct の1行ずつ）に切り分ける。語順はそのまま。戻り値: { segs:[{a,b,c}], heads:[{c,a,b}], parent:[], roleMark:[] }
const ST_SUB = /^(関係文|副文|間接疑問文|zu不定詞句)/;
function stSplit(de, cl) {
  const n = de.length, own = new Array(n).fill(-1), len = new Array(n).fill(1e9);
  cl.forEach((c, ci) => c.roles.forEach(([k, v]) => stFind(de, v).forEach(([a, b]) => {
    for (let i = a; i < b; i++) if (b - a < len[i]) { own[i] = ci; len[i] = b - a; }
  })));
  // 語句の中に別の節がまるごと入っているとき（例: 4格 wovon dieser spricht）は、内側の節のものにする
  cl.forEach((c, ci) => c.roles.forEach(([k, v]) => stFind(de, v).forEach(([a, b]) => cl.forEach((d, di) => {
    if (di === ci || !ST_SUB.test(d.kind)) return;
    const cp = d.roles.find(([k]) => k === '接'); if (!cp) return;
    const f = stFind(de, cp[1])[0]; if (!f || f[0] < a || f[1] > b || (f[0] === a && f[1] === b)) return;
    let e = f[1]; for (let i = f[0]; i < b; i++) if (own[i] === di) e = i + 1;
    for (let i = f[0]; i < e; i++) if (own[i] === ci) own[i] = di;
  }))));
  cl.forEach((c, ci) => (c.more || []).forEach(v => stFind(de, v).forEach(([a, b]) => own.fill(ci, a, b))));
  const first = cl.map((_, i) => own.indexOf(i)), last = cl.map((_, i) => own.lastIndexOf(i));
  // 句読点で区切る
  const cuts = new Set([0, n]);
  for (const m of de.matchAll(/[,;:.!?][“"»]?\s+|\s+(?=[(„–—-]\s?)/gu)) cuts.add(m.index + m[0].length);
  const cs = [...cuts].sort((a, b) => a - b), segs = [];
  const put = (a, b, c, sure) => { if (b > a) segs.push({ a, b, c, sure }); };
  for (let x = 0; x + 1 < cs.length; x++) {
    const a = cs[x], b = cs[x + 1], runs = [];
    for (let i = a; i < b; i++) if (own[i] >= 0) { const r = runs[runs.length - 1]; if (r && r.c === own[i]) r.e = i + 1; else runs.push({ c: own[i], s: i, e: i + 1 }); }
    if (!runs.length) { put(a, b, -1); continue; }
    let from = a;
    // 「A, B und C und sucht …」: 並列の動詞句の前に残った語句は前の節のもの
    if (segs.length && /^並列|^主文（並列/.test(cl[runs[0].c].kind) && first[runs[0].c] === runs[0].s) {
      const pre = de.slice(a, runs[0].s), cj = [...pre.matchAll(/(?<![\p{L}])(und|oder)(?![\p{L}])/gu)];
      if (cj.length > 1 || (cj.length && cj[0].index > 0 && !/^(und|oder|sondern|aber|denn) /.test(pre))) { from = a + cj[cj.length - 1].index; put(a, from, -1); }
    }
    for (let r = 0; r + 1 < runs.length; r++) {
      const p = runs[r], q = runs[r + 1], gap = de.slice(p.e, q.s);
      const byCp = cl[q.c].roles.some(([k, v]) => k === '接' && stFind(de, v).some(([s]) => s === q.s));
      let at;
      const cj = [...gap.matchAll(/(?<![\p{L}])(und|oder|aber|sondern|denn|sowie)(?![\p{L}])/gu)].pop();
      if (byCp) at = cj && !gap.slice(cj.index + cj[0].length).trim() ? p.e + cj.index : q.s;
      else at = cj ? p.e + cj.index : p.e + (gap.match(/^\s*/)[0].length);
      put(from, at, p.c, true); from = at;
    }
    put(from, b, runs[runs.length - 1].c, true);
  }
  // 印のない区切りは、前後にまたがっている節（内側優先）、次の主文の頭、直前の節の続き、の順に決める
  const bare = cl.map((_, c) => c).filter(c => first[c] < 0);
  segs.forEach((s, i) => {
    if (s.c >= 0) return;
    const prev = i ? segs[i - 1].c : -1, t = de.slice(s.a, s.b);
    const open = cl.map((_, c) => c).filter(c => first[c] >= 0 && first[c] < s.a && last[c] >= s.b).sort((p, q) => first[q] - first[p]);
    if (open.includes(prev)) { s.c = prev; return; }
    if (open.length) { s.c = open[0]; return; }
    const nx = segs.slice(i + 1).find(q => q.c >= 0), head = !i || /[;:]\s*$/.test(de.slice(0, s.a));
    const b = bare.find(c => c > prev && (!nx || c < nx.c)); if (b !== undefined && (head || /^so\b/.test(t))) { s.c = b; return; }
    if (head && nx) {
      const d = cl[nx.c], sub = ST_SUB.test(d.kind) && d.to && nx.sure && (stFind(t, d.to.replace(/#\d+/, '')).length || (!/[;:]\s*$/.test(t) && d.roles.some(([k, v]) => k === '接' && stFind(de, v).some(([x]) => x === nx.a))));
      if (!sub) { s.c = nx.c; return; }
      const m = segs.slice(i + 1).find(q => q.c >= 0 && q.c !== nx.c && !/^挿入/.test(cl[q.c].kind) && !ST_SUB.test(cl[q.c].kind));
      s.c = m ? m.c : -1; if (m || prev < 0) return;
    }
    if (prev >= 0) { s.c = prev; s.guess = 1; }
  });
  const out = [];
  for (const s of segs) { const p = out[out.length - 1]; if (p && (p.c === s.c || !de.slice(s.a, s.b).trim())) { p.b = s.b; p.guess = p.guess || s.guess; } else out.push({ ...s }); }
  // かかり先の語
  const at = i => { const s = out.find(s => i >= s.a && i < s.b); return s ? s.c : -1; };
  const heads = [], parent = cl.map(() => -1);
  cl.forEach((c, ci) => {
    if (!c.to) return;
    const st = (out.find(s => s.c === ci) || {}).a ?? 0;
    const pick = t => {
      if (/#\d+$/.test(t)) return stFind(de, t).filter(([a]) => at(a) !== ci);
      const re = stRe(t), all = []; let r;
      while ((r = re.exec(de))) if (at(r.index) !== ci) all.push([r.index, r.index + t.length]);
      const bef = all.filter(([a]) => a < st); return bef.length ? [bef[bef.length - 1]] : all.slice(0, 1);
    };
    let f = pick(c.to);
    if (!f.length) f = c.to.split(/\s+/).filter(w => /\p{L}/u.test(w)).flatMap(pick).sort((a, b) => a[0] - b[0]);
    if (!f.length) return;
    // 離れた語句は、節の近くの語に番号を付ける
    const h = f[f.length - 1]; parent[ci] = at(h[0]); heads.push({ c: ci, a: h[0], b: h[1], p: parent[ci] });
  });
  return { segs: out, heads, parent };
}
const stNo = c => `<b class="stno n${c % 6}">${c + 1}</b>`;
// 文を節ごとの段に分け、番号・字下げ・かかり先の印で係り受けを見せる
function structTree(de, cl, mark, sp) {
  const depth = c => { let d = 0; for (let g = 0; c >= 0 && g < 12; g++) { const p = sp.parent[c]; if (!/^並列/.test(cl[c].kind) && (p >= 0 || ST_SUB.test(cl[c].kind))) d++; c = p; } return Math.min(d, 4); };
  const line = (a, b) => {
    let html = '', i = a;
    const hs = sp.heads.filter(h => h.a >= a && h.a < b), hd = j => hs.filter(h => j >= h.a && j < h.b).pop();
    while (i < b) {
      let j = i; const h = hd(i);
      while (j < b && mark[j] === mark[i] && hd(j) === h && !(j > i && hs.some(x => x.b === j))) j++;
      let t = esc(de.slice(i, j)); if (mark[i]) t = `<span class="st-${mark[i]}">${t}</span>`;
      html += h ? `<span class="sthd n${h.c % 6}">${t}</span>` : t;
      html += hs.filter(x => x.b === j).map(x => stNo(x.c)).join(''); i = j;
    }
    return html;
  };
  const seen = new Set();
  return `<div class="sttree">${sp.segs.map(({ a, b, c }) => {
    if (c < 0) return `<div class="stln"><p class="stde">${line(a, b)}</p></div>`;
    const again = seen.has(c); seen.add(c);
    const h = sp.heads.find(x => x.c === c), to = h ? de.slice(h.a, h.b) : stShow(cl[c].to);
    const cap = again ? 'の続き' : `${esc(cl[c].kind)}${to ? ` <span class="stto">→ ${h && h.p >= 0 ? stNo(h.p) : ''}${esc(to)}</span>` : ''}`;
    return `<div class="stln n${c % 6}" style="--d:${depth(c)}"><div class="stcap">${stNo(c)}${cap}</div><p class="stde">${line(a, b)}</p></div>`;
  }).join('')}</div>`;
}
function structHtml(s) {
  if (!s.struct || !s.struct.length) return '';
  const cl = s.struct.map(parseStruct), de = s.de, mark = new Array(de.length).fill('');
  for (const k of ST_ORDER) for (const c of cl) for (const [rk, v] of c.roles) if (rk === k)
    for (const [a, b] of stFind(de, v)) for (let i = a; i < b; i++) if (!mark[i]) mark[i] = ST_ROLE[k][0];
  // 節が一つだけの文は、分けずにそのまま出す
  const sp = cl.length > 1 ? stSplit(de, cl) : { segs: [{ a: 0, b: de.length, c: -1 }], heads: [], parent: [-1] };
  const rows = cl.map((c, ci) => `<li>${cl.length > 1 ? stNo(ci) : ''}<span class="stk${c.kind.startsWith('主文') ? ' main' : ''}">${esc(c.kind)}</span>${c.to ? `<span class="stto">→「${esc(stShow(c.to))}」にかかる</span>` : ''}
    <div class="stroles">${c.roles.map(([k, v]) => `<span class="str st-${ST_ROLE[k][0]}"><small>${ST_ROLE[k][1]}</small> ${esc(stShow(v))}</span>`).join('')}</div>${c.note ? `<ul class="stnote">${splitNotes(c.note).map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</li>`).join('');
  return `<div class="struct"><div class="sthead">文の組み立て</div>${structTree(de, cl, mark, sp)}${cl.length > 1 ? '<p class="sthint">同じ番号・同じ色どうしがつながっています。語の後ろの番号は、その番号の節がその語にかかる印です。</p>' : ''}<ol class="stcl">${rows}</ol>
    <div class="stleg"><span class="st-fin">定動詞</span><span class="st-end">文末の動詞</span><span class="st-sb">主語</span><span class="st-obj">目的語</span><span class="st-pd">述語</span><span class="st-cp">接続詞・関係詞</span></div></div>`;
}

function sentenceHtml(s, pi, si) {
  const id = `${pi}-${si}`;
  const lv = levelOf(DE.cur.id, id);
  return `<div class="sent${lv ? ' lv-' + lv : ''}" data-id="${id}">
    <div class="sline"><button class="spk" data-aid="s${pi}-${si}" data-say="${esc(s.de)}" aria-label="文を読み上げ">▶</button><p class="dex">${markWords(s.de, s.words || [])}</p></div>
    <div class="ann" hidden>
      <div class="lvbar">${DE_LEVELS.map(([k, l]) => `<button class="lvb lb-${k}${lv === k ? ' on' : ''}" data-lv="${k}">${l}</button>`).join('')}</div>
      <div class="part ja"><p class="sja">${esc(s.ja)}</p></div>
      <div class="part chunks"><table class="fw">${s.chunks.map((c, ci) => `<tr><td class="cspk"><button class="spk sm" data-aid="c${pi}-${si}-${ci}" data-say="${esc(c[0])}" aria-label="句を読み上げ">▶</button></td><td class="cde">${markWords(c[0], s.words || [])}</td><td class="cja">${esc(c[1])}</td></tr>`).join('')}</table></div>
      <div class="part grammar">${structHtml(s)}<ul>${(s.grammar || []).flatMap(splitNotes).map(g => `<li>${esc(g)}</li>`).join('')}</ul></div>
      <div class="part words">${(s.words || []).map(wordRow).join('')}</div>
    </div></div>`;
}

function deNav(id, top) {
  const w = workOf(id); if (!w) return '';
  const i = w.parts.findIndex(p => p.id === id), pv = w.parts[i - 1], nx = w.parts[i + 1];
  // 目次へは上のバーの ∧ で戻る（「目次へ」のリンクは本人の指示で12-20に外した）
  if (top) return w.parts.length > 1 ? `<p class="small muted">${i + 1} / ${w.parts.length}</p>` : '';
  const links = [pv && `<a class="link" href="#/de/${encodeURIComponent(pv.id)}">‹ ${esc(pv.ja)}</a>`, nx && `<a class="link" href="#/de/${encodeURIComponent(nx.id)}">${esc(nx.ja)} ›</a>`].filter(Boolean);
  return links.length ? `<p class="denav small">${links.join('<br>')}</p>` : '';
}
async function renderDe(id, startP) {
  const memo = loadMemo();
  await loadDeIndex();
  let d;
  try { d = await (await fetch(`de/${encodeURIComponent(id)}.json`)).json(); } catch { view.innerHTML = '<p class="pad">この原文データを読み込めませんでした。</p>'; return; }
  await memo;
  DE.cur = d;
  setTitle(`${d.ga} ${d.part_ja}`);
  { const w = workOf(d.id); if (w) setUp(`#/dework/${encodeURIComponent(w.id)}`); }
  $('#topright').innerHTML = `<a class="icon wbtn" href="#/dewords" aria-label="単語帳">単<span id="wcount"></span></a>`;
  updateWordBadge();
  const bar = `<div class="deshow">${DE_PARTS.map(([k, l]) => `<button data-k="${k}" class="${DE.show[k] ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  view.innerHTML = `<article class="dereader ${Object.entries(DE.show).filter(([, v]) => !v).map(([k]) => 'no-' + k).join(' ')}">
    <div class="pad-x"><h2>${esc(d.title_de)} <span class="muted">— ${esc(d.part_de)}</span></h2>
    <p class="muted small">${esc(d.title_ja)} ${esc(d.part_ja)}／${esc(d.date)} ${esc(d.place)}／注釈：${esc(d.annotator)}<br>原文：${esc(d.source)}</p>
    ${deNav(d.id, true)}
    <p id="paracount">全${d.paragraphs.length}段落</p>
    ${d.ja_book && state.byId[d.ja_book] ? `<p class="small"><a class="link" href="#/book/${d.ja_book}">日本語訳の本（${esc(state.byId[d.ja_book].title)}）を開く</a></p>` : ''}
    ${bar}
    <p class="small muted" id="lvcount">${levelCount(d)}</p>
    <div class="rate">読み上げの速さ <input type="range" id="derate" min="0.4" max="1.3" step="0.05" value="${DE.rate}"><span id="derateval">${DE.rate.toFixed(2)}</span>倍</div>
    <p class="muted small" id="devoice"></p>
    <p class="muted small">文をタップすると訳と解説が開きます。下線の単語をタップすると意味が出ます。</p></div>
    ${d.paragraphs.map((p, pi) => `<section class="para">
      <div class="pno">[${p.n}]</div>
      ${p.sentences.map((s, si) => sentenceHtml(s, pi, si)).join('')}
      ${p.free ? `<details class="free"><summary>段落の意訳</summary><p>${esc(p.free)}</p></details>` : ''}
    </section>`).join('')}
    <div class="pad-x"><button class="btn" id="openall">すべての文を開く</button><button class="btn" id="closeall">すべて閉じる</button>${deNav(d.id, false)}</div>
  </article>
  <div id="wpop" class="wpop" hidden></div>`;
  const art = $('.dereader');
  $('.deshow').onclick = e => {
    const k = e.target.dataset.k; if (!k) return;
    DE.show[k] = !DE.show[k]; localStorage.deShow = JSON.stringify(DE.show);
    e.target.classList.toggle('on', DE.show[k]); art.classList.toggle('no-' + k, !DE.show[k]);
  };
  $('#openall').onclick = () => art.querySelectorAll('.sent').forEach(x => { x.classList.add('open'); x.querySelector('.ann').hidden = false; });
  $('#closeall').onclick = () => art.querySelectorAll('.sent').forEach(x => { x.classList.remove('open'); x.querySelector('.ann').hidden = true; });
  const pop = $('#wpop');
  $('#derate').oninput = e => { DE.rate = +e.target.value; if (deAudio) deAudio.playbackRate = DE.rate; localStorage.deRate = DE.rate; $('#derateval').textContent = DE.rate.toFixed(2); };
  // 読んでいる位置を覚えて「続きから」に出す
  const paras = [...art.querySelectorAll('section.para')];
  // 段落番号 [n] が上のバーに隠れないよう、バーの高さぶん下げて表示する
  const goPara = el => { const h = ($('header#top') || { offsetHeight: 0 }).offsetHeight; window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - h - 4); };
  if (startP != null && paras[+startP]) { goPara(paras[+startP]); requestAnimationFrame(() => goPara(paras[+startP])); }
  // 「続きから」の位置：進んだとみなすのは、理解度を選んだ文と、意訳を開いて閉じた段落だけ（スクロールでは動かさない）
  let progP = null;
  const save = async () => {
    const rec = await getRecent(); const old = rec.find(r => r.de === d.id);
    if (progP == null) progP = old && old.p != null ? +old.p : (startP != null ? +startP : 0);
    const pi = Math.min(progP, paras.length - 1);
    await DB.put('state', 'recent', [{ de: d.id, title: `${d.ga} ${d.title_ja}`, part: d.part_ja, p: pi, n: d.paragraphs[pi] ? d.paragraphs[pi].n : '', at: Date.now() }, ...rec.filter(r => r.de !== d.id)].slice(0, 30));
  };
  const advance = pi => { if (progP == null || pi > progP) progP = pi; save(); };
  art.addEventListener('toggle', e => {
    const det = e.target; if (!det.matches || !det.matches('details.free')) return;
    const pi = paras.indexOf(det.closest('section.para'));
    if (det.open) det.dataset.seen = '1'; else if (det.dataset.seen && pi >= 0) advance(pi + 1);
  }, true);
  // 理解度を選んだ文：その次の文がある段落まで進んだとみなす
  DE.onLevel = sid => { const [pi, si] = sid.split('-').map(Number); advance(si + 1 >= d.paragraphs[pi].sentences.length ? pi + 1 : pi); };
  save();
  state.cleanup = () => { DE.onLevel = null; if ('speechSynthesis' in window) speechSynthesis.cancel(); if (deAudio) { deAudio.pause(); deAudio = null; } };
  const showVoice = () => { const el = $('#devoice'); if (!el) return; if (d.audio) { el.textContent = '音声：Qwen3-TTS で作ったドイツ語の音声です。'; return; } if (!('speechSynthesis' in window)) { el.textContent = 'この端末では読み上げが使えません。'; return; } const v = deVoice(); el.textContent = v ? `読み上げの声：${v.name}（${v.lang}）。音が出ないときは、消音スイッチと音量を確かめてください。` : 'ドイツ語の声が見つかりません（設定→アクセシビリティ→読み上げコンテンツ→声→ドイツ語）。'; };
  showVoice(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = showVoice;
  // 単語の説明を下の枠に出す。覚え方のリンクから開いたときは「‹」で前の語に戻れる
  let trail = [];
  const showPop = w => {
    pop.innerHTML = `<div class="pscroll">${wordRow(w)}</div>${trail.length > 1 ? '<button class="icon pback" aria-label="前の単語に戻る">‹</button>' : ''}<button class="icon pclose" aria-label="閉じる">×</button>`;
    pop.hidden = false;
  };
  const openLink = k => { trail.push(memoWord(k)); pop.dataset.key = ''; showPop(trail[trail.length - 1]); };
  art.onclick = e => {
    const ml = e.target.closest('.mlk');
    if (ml) { trail = []; return openLink(ml.dataset.k); }
    const spk = e.target.closest('.spk');
    if (spk) return speakDe(spk.dataset.say, spk);
    const lvb = e.target.closest('.lvb');
    if (lvb) {
      const sent = lvb.closest('.sent');
      const v = setLevel(d.id, sent.dataset.id, lvb.dataset.lv);
      if (v && DE.onLevel) DE.onLevel(sent.dataset.id);
      DE_LEVELS.forEach(([k]) => sent.classList.toggle('lv-' + k, v === k));
      sent.querySelectorAll('.lvb').forEach(b => b.classList.toggle('on', b.dataset.lv === v));
      $('#lvcount').textContent = levelCount(d);
      // 理解度を選んだら、その文の開いていた部分を閉じる
      sent.classList.remove('open'); sent.querySelector('.ann').hidden = true;
      return;
    }
    const add = e.target.closest('.addw');
    if (add) return toggleWord(add.dataset.lemma);
    const dw = e.target.closest('.dw');
    const sent = e.target.closest('.sent');
    if (dw && sent) {
      const [pi, si] = sent.dataset.id.split('-').map(Number);
      const key = sent.dataset.id + ':' + dw.dataset.w;
      // 同じ単語をもう一度タップしたら閉じる
      if (!pop.hidden && pop.dataset.key === key) { pop.hidden = true; pop.dataset.key = ''; return; }
      pop.dataset.key = key;
      const w = d.paragraphs[pi].sentences[si].words[+dw.dataset.w];
      trail = [w]; showPop(w);
      return;
    }
    if (e.target.closest('.dex') && sent) {
      const ann = sent.querySelector('.ann');
      ann.hidden = !ann.hidden; sent.classList.toggle('open', !ann.hidden);
    }
  };
  pop.onclick = e => {
    const ml = e.target.closest('.mlk'); if (ml) return openLink(ml.dataset.k);
    if (e.target.closest('.pback')) { trail.pop(); showPop(trail[trail.length - 1]); return; }
    const spk = e.target.closest('.spk'); if (spk) return speakDe(spk.dataset.say, spk);
    const add = e.target.closest('.addw');
    if (add) { toggleWord(add.dataset.lemma); return; }
    if (e.target.closest('.pclose')) { pop.hidden = true; pop.dataset.key = ''; }
  };
}

function toggleWord(lemma) {
  if (DE.words.includes(lemma)) DE.words = DE.words.filter(x => x !== lemma); else DE.words.push(lemma);
  saveDeWords();
  const on = DE.words.includes(lemma);
  document.querySelectorAll('.addw').forEach(b => { if (b.dataset.lemma === lemma) { b.classList.toggle('on', on); b.textContent = on ? '✓' : '＋'; } });
}
function updateWordBadge() { const c = $('#wcount'); if (c) c.textContent = DE.words.length ? DE.words.length : ''; }

// 単語帳：ためた原形をショートカット経由でリマインダー「ドイツ語単語」へ
function renderDeWords() {
  setTitle('単語帳');
  const url = () => `shortcuts://run-shortcut?name=${encodeURIComponent(DE.shortcut)}&input=text&text=${encodeURIComponent(DE.words.join('\n'))}`;
  view.innerHTML = `<section class="pad">
    <p>ためた単語（原形）を、iPhone のショートカットでリマインダーの「ドイツ語単語」リストに書き込みます。1行に1語ずつ送ります。</p>
    ${DE.words.length ? DE.words.map(w => `<div class="wrow"><div class="wl"><b>${esc(w)}</b></div><button class="addw on" data-lemma="${esc(w)}">×</button></div>`).join('') : '<p class="muted">まだありません。原文の単語の「＋」でためられます。</p>'}
    <p>
      <a class="btn primary" id="send" ${DE.words.length ? `href="${url()}"` : 'aria-disabled="true"'}>リマインダーへ送る（${DE.words.length}語）</a>
      <button class="btn" id="clear" ${DE.words.length ? '' : 'disabled'}>送れたので空にする</button>
    </p>
    <button class="btn" id="copy" ${DE.words.length ? '' : 'disabled'}>文字としてコピー</button>
    <h3>Ankiに登録済みの単語</h3>
    <p>${DE.anki.size ? `${DE.anki.size}語（${esc(DE.ankiAt).replace('、', ' 取り込み、')}${DE.ankiAt.includes('、') ? '' : ' 取り込み'}）。原文の下線は、登録済みが灰色、未登録が赤です。` : 'まだ取り込んでいません。今は原文の下線がすべて赤です。'}</p>
    <label class="btn file">Ankiの単語一覧を取り込む<input type="file" id="ankifile" accept=".txt,.tsv,.csv,text/plain"></label>
    <p class="muted small">Mac が書き出す「Anki単語.txt」（1行1語）を選びます。Anki に単語を足したら、書き出し直して取り込み直してください。</p>
    <h3>ショートカットの名前</h3>
    <input id="scname" class="txt" value="${esc(DE.shortcut)}">
    <p class="muted small">ショートカット App で、この名前のショートカットを作っておきます：アクションは「テキストを分割（改行で）」→「繰り返す（各項目）」→「リマインダーを追加（リスト：ドイツ語単語、タイトル：繰り返し項目）」。入力は「共有シート／テキスト」を受け取る設定にします。</p>
  </section>`;
  view.onclick = e => {
    const b = e.target.closest('.addw');
    if (b) { DE.words = DE.words.filter(x => x !== b.dataset.lemma); saveDeWords(); renderDeWords(); }
  };
  $('#clear').onclick = () => { DE.words = []; saveDeWords(); renderDeWords(); };
  $('#copy').onclick = () => navigator.clipboard.writeText(DE.words.join('\n')).then(() => { $('#copy').textContent = 'コピーしました'; });
  $('#ankifile').onchange = async e => { const f = e.target.files[0]; const t = await f.text(); setAnkiList(t.split(/\r?\n/).map(l => l.split('\t')[0]), f); renderDeWords(); };
  $('#scname').onchange = e => { DE.shortcut = e.target.value.trim() || 'ドイツ語単語に追加'; localStorage.deShortcut = DE.shortcut; renderDeWords(); };
  state.cleanup = () => { view.onclick = null; };
}
