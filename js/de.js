// ドイツ語原文を読む（試作）。注釈データ de/*.json は Claude が事前に作る。原文は公有（著作権切れ）なのでアプリと一緒に公開する。
'use strict';

const DE = {
  index: null,
  show: JSON.parse(localStorage.deShow || '{"chunks":true,"ja":true,"grammar":false,"words":true}'),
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
function setAnkiList(lines) {
  DE.anki = new Set(lines.map(normLemma).filter(Boolean));
  DE.ankiAt = new Date().toLocaleString('ja-JP');
  localStorage.deAnki = JSON.stringify([...DE.anki]); localStorage.deAnkiAt = DE.ankiAt;
}
// 読み上げ（iPhone の音声合成。ドイツ語の声を選ぶ）
DE.rate = +(localStorage.deRate || 0.8);
function deVoice() { const vs = speechSynthesis.getVoices().filter(v => /^de/i.test(v.lang)); return vs.find(v => /Anna|Helena|Markus|Petra|Yannick/.test(v.name) && v.localService) || vs.find(v => v.localService) || vs[0]; }
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};
let deUtter = null, deAudio = null;   // Safari は発話オブジェクトが消えると途中で止まるので持っておく
function speakDe(text, btn) {
  if (btn && btn.dataset.aid && DE.cur && DE.cur.audio) return playDeAudio(btn);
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
const DE_PARTS = [['chunks', '前から読む'], ['ja', '文の意訳'], ['grammar', '係り受け'], ['words', '単語']];
const saveDeWords = () => { localStorage.deWords = JSON.stringify(DE.words); updateWordBadge(); };

async function loadDeIndex() {
  if (DE.index) return DE.index;
  try { DE.index = await (await fetch('de/index.json')).json(); } catch { DE.index = { texts: [] }; }
  return DE.index;
}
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
    const unit = /Kapitel|Nachwort/.test(w.parts[0].de) ? '章' : '講';
    return `<a class="row" href="#/dework/${encodeURIComponent(w.id)}"><span class="t">${esc(w.title_ja)}${w.title_de ? `（${esc(w.title_de)}）` : ''}</span>
      <div class="sub">原文と注釈 ${n}${unit}・${tot}文${na ? `・音声 ${na === n ? 'すべて' : na + unit + '分'}` : ''}${done ? `・既読 ${done}文` : ''}　目次へ ›</div></a>`;
  }).join('')}`;
}
const workOf = id => ((DE.index && DE.index.works) || []).find(w => w.parts.some(p => p.id === id));

const deSub = p => { const t = String(p.de || '').replace(/^Kapitel \d+:?\s*/, ''); return t ? esc(t) + ' ・ ' : ''; };
// 著作・講演録ごとのページ：作品の情報と目次
async function renderDeWork(id) {
  await loadDeIndex();
  const w = (DE.index.works || []).find(x => x.id === id);
  if (!w) { view.innerHTML = '<p class="pad">この原文は見つかりませんでした。</p>'; return; }
  setTitle(`${w.ga} 原文`);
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

function wordRow(w) {
  const on = DE.words.includes(w.lemma);
  return `<div class="wrow"><button class="spk sm" data-aid="${w.aid || ''}" data-say="${esc(w.lemma.replace(/\s*\(.*\)$/, ''))}" aria-label="単語を読み上げ">▶</button><div class="wl"><b class="${inAnki(w.lemma) ? 'known' : 'unknown'}">${esc(w.lemma)}</b>${inAnki(w.lemma) ? ' <span class="muted small">Anki登録済み</span>' : ''} <span class="muted small">${esc(w.pos)}</span>${w.w !== w.lemma ? ` <span class="muted small">（${esc(w.w)}）</span>` : ''}<div>${esc(w.ja)}</div>${w.note ? `<div class="muted small">${esc(w.note)}</div>` : ''}</div>
    <button class="addw ${on ? 'on' : ''}" data-lemma="${esc(w.lemma)}" aria-label="単語帳へ">${on ? '✓' : '＋'}</button></div>`;
}

// Qwen3-TTS で作った音声ファイルを鳴らす（消音スイッチに関係なく鳴る。速さは playbackRate）
function playDeAudio(btn) {
  const was = btn.classList.contains('playing');
  if (deAudio) { deAudio.pause(); deAudio = null; }
  document.querySelectorAll('.spk.playing').forEach(b => b.classList.remove('playing'));
  if (was) return;
  const a = new Audio(`de/${DE.cur.audio}${btn.dataset.aid}.m4a`);
  a.preservesPitch = true; a.webkitPreservesPitch = true;
  a.playbackRate = DE.rate; deAudio = a;
  btn.classList.add('playing');
  const done = () => btn.classList.remove('playing');
  a.onended = done;
  a.onerror = () => { done(); deAudio = null; const t = btn.dataset.say; delete btn.dataset.aid; speakDe(t, btn); btn.dataset.aid = ''; };
  a.play().then(() => { a.playbackRate = DE.rate; }).catch(done);
}

function sentenceHtml(s, pi, si) {
  const id = `${pi}-${si}`;
  const lv = levelOf(DE.cur.id, id);
  return `<div class="sent${lv ? ' lv-' + lv : ''}" data-id="${id}">
    <div class="sline"><button class="spk" data-aid="s${pi}-${si}" data-say="${esc(s.de)}" aria-label="文を読み上げ">▶</button><p class="dex">${markWords(s.de, s.words || [])}</p></div>
    <div class="ann" hidden>
      <div class="lvbar">${DE_LEVELS.map(([k, l]) => `<button class="lvb lb-${k}${lv === k ? ' on' : ''}" data-lv="${k}">${l}</button>`).join('')}</div>
      <div class="part chunks"><table class="fw">${s.chunks.map((c, ci) => `<tr><td class="cspk"><button class="spk sm" data-aid="c${pi}-${si}-${ci}" data-say="${esc(c[0])}" aria-label="句を読み上げ">▶</button></td><td class="cde">${esc(c[0])}</td><td class="cja">${esc(c[1])}</td></tr>`).join('')}</table></div>
      <div class="part ja"><p class="sja">${esc(s.ja)}</p></div>
      <div class="part grammar"><ul>${(s.grammar || []).map(g => `<li>${esc(g)}</li>`).join('')}</ul></div>
      <div class="part words">${(s.words || []).map(wordRow).join('')}</div>
    </div></div>`;
}

function deNav(id, top) {
  const w = workOf(id); if (!w) return '';
  const i = w.parts.findIndex(p => p.id === id), pv = w.parts[i - 1], nx = w.parts[i + 1];
  const toc = `<a class="link" href="#/dework/${encodeURIComponent(w.id)}">目次へ</a>`;
  if (top) return `<p class="small">${toc}${w.parts.length > 1 ? `（${i + 1} / ${w.parts.length}）` : ''}</p>`;
  return `<p class="denav small">${pv ? `<a class="link" href="#/de/${encodeURIComponent(pv.id)}">‹ ${esc(pv.ja)}</a>` : ''}${pv || nx ? '<br>' : ''}${nx ? `<a class="link" href="#/de/${encodeURIComponent(nx.id)}">${esc(nx.ja)} ›</a>` : ''}<br>${toc}</p>`;
}
async function renderDe(id, startP) {
  await loadDeIndex();
  let d;
  try { d = await (await fetch(`de/${encodeURIComponent(id)}.json`)).json(); } catch { view.innerHTML = '<p class="pad">この原文データを読み込めませんでした。</p>'; return; }
  DE.cur = d;
  setTitle(`${d.ga} ${d.part_ja}`);
  $('#topright').innerHTML = `<a class="icon wbtn" href="#/dewords" aria-label="単語帳">単<span id="wcount"></span></a>`;
  updateWordBadge();
  const bar = `<div class="deshow">${DE_PARTS.map(([k, l]) => `<button data-k="${k}" class="${DE.show[k] ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  view.innerHTML = `<article class="dereader ${Object.entries(DE.show).filter(([, v]) => !v).map(([k]) => 'no-' + k).join(' ')}">
    <div class="pad-x"><h2>${esc(d.title_de)} <span class="muted">— ${esc(d.part_de)}</span></h2>
    <p class="muted small">${esc(d.title_ja)} ${esc(d.part_ja)}／${esc(d.date)} ${esc(d.place)}／注釈：${esc(d.annotator)}<br>原文：${esc(d.source)}</p>
    ${deNav(d.id, true)}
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
  if (startP != null && paras[+startP]) paras[+startP].scrollIntoView({ block: 'start' });
  let rtimer;
  const remember = () => {
    clearTimeout(rtimer);
    rtimer = setTimeout(async () => {
      let pi = paras.findIndex(el => el.getBoundingClientRect().bottom > 80);
      if (pi < 0) pi = paras.length - 1;
      const rec = (await getRecent()).filter(r => r.de !== d.id);
      rec.unshift({ de: d.id, title: `${d.ga} ${d.title_ja}`, part: d.part_ja, p: pi, n: d.paragraphs[pi] ? d.paragraphs[pi].n : '', at: Date.now() });
      await DB.put('state', 'recent', rec.slice(0, 30));
    }, 600);
  };
  remember();
  window.addEventListener('scroll', remember, { passive: true });
  state.cleanup = () => { window.removeEventListener('scroll', remember); if ('speechSynthesis' in window) speechSynthesis.cancel(); if (deAudio) { deAudio.pause(); deAudio = null; } };
  const showVoice = () => { const el = $('#devoice'); if (!el) return; if (d.audio) { el.textContent = '音声：Qwen3-TTS で作ったドイツ語の音声です。'; return; } if (!('speechSynthesis' in window)) { el.textContent = 'この端末では読み上げが使えません。'; return; } const v = deVoice(); el.textContent = v ? `読み上げの声：${v.name}（${v.lang}）。音が出ないときは、消音スイッチと音量を確かめてください。` : 'ドイツ語の声が見つかりません（設定→アクセシビリティ→読み上げコンテンツ→声→ドイツ語）。'; };
  showVoice(); if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = showVoice;
  art.onclick = e => {
    const spk = e.target.closest('.spk');
    if (spk) return speakDe(spk.dataset.say, spk);
    const lvb = e.target.closest('.lvb');
    if (lvb) {
      const sent = lvb.closest('.sent');
      const v = setLevel(d.id, sent.dataset.id, lvb.dataset.lv);
      DE_LEVELS.forEach(([k]) => sent.classList.toggle('lv-' + k, v === k));
      sent.querySelectorAll('.lvb').forEach(b => b.classList.toggle('on', b.dataset.lv === v));
      $('#lvcount').textContent = levelCount(d);
      return;
    }
    const add = e.target.closest('.addw');
    if (add) return toggleWord(add.dataset.lemma);
    const dw = e.target.closest('.dw');
    const sent = e.target.closest('.sent');
    if (dw && sent) {
      const [pi, si] = sent.dataset.id.split('-').map(Number);
      const w = d.paragraphs[pi].sentences[si].words[+dw.dataset.w];
      pop.innerHTML = wordRow(w) + '<button class="icon pclose" aria-label="閉じる">×</button>';
      pop.hidden = false;
      return;
    }
    if (e.target.closest('.dex') && sent) {
      const ann = sent.querySelector('.ann');
      ann.hidden = !ann.hidden; sent.classList.toggle('open', !ann.hidden);
    }
  };
  pop.onclick = e => {
    const spk = e.target.closest('.spk'); if (spk) return speakDe(spk.dataset.say, spk);
    const add = e.target.closest('.addw');
    if (add) { toggleWord(add.dataset.lemma); return; }
    if (e.target.closest('.pclose')) pop.hidden = true;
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
    <p>${DE.anki.size ? `${DE.anki.size}語（${esc(DE.ankiAt)} 取り込み）。原文の下線は、登録済みが灰色、未登録が赤です。` : 'まだ取り込んでいません。今は原文の下線がすべて赤です。'}</p>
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
  $('#ankifile').onchange = async e => { const t = await e.target.files[0].text(); setAnkiList(t.split(/\r?\n/).map(l => l.split('\t')[0])); renderDeWords(); };
  $('#scname').onchange = e => { DE.shortcut = e.target.value.trim() || 'ドイツ語単語に追加'; localStorage.deShortcut = DE.shortcut; renderDeWords(); };
  state.cleanup = () => { view.onclick = null; };
}
