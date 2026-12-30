// シュタイナー図書館：聞く（試作2）
// 読み上げ用の音声（m4a）と、文ごとの時刻（lrc）を端末に取り込み、読書画面で再生して文を光らせる。
// 音声は本文と同じく IndexedDB の 'audio' にだけ置く。
'use strict';

const AUDIO = new Audio();
AUDIO.preload = 'auto';
const SPEEDS = [0.8, 0.9, 1.0, 1.1, 1.2, 1.3, 1.5];
const player = { name: null, cues: [], ranges: [], cur: -1, url: null, holdFollow: 0, path: null, s: 0 };

// ---------- 取り込んだ音声の目録 ----------
const getAudioIndex = async () => (await DB.get('state', 'audioIndex')) || [];
const AUDIO_NAME = /^(GA\d+[a-z]?)_(.+?)_第(\d+)(講|章)(（[^）]*）)?$/;

function parseLrc(text) {
  const cues = [], meta = {};
  for (const line of text.replace(/\r/g, '').split('\n')) {
    let m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (m) { cues.push({ t: +m[1] * 60 + +m[2], text: m[3] }); continue; }
    m = line.match(/^\[(ti|ar|al):(.*)\]$/);
    if (m) meta[m[1]] = m[2];
  }
  return { cues, meta };
}

// 見出しの比べ方：番号・「第N講」・記号・空白を除く
// 漢数字は「第四講」か、後ろに空白・コロンのある番号「一　題」だけを外す（「三つの…」などの題は残す）
const KNUM = '[〇零一二三四五六七八九十百]+';
const HEAD_NO = new RegExp(`^\\s*(?:第?\\s*\\d+\\s*[講章]?|第\\s*${KNUM}\\s*[講章]|${KNUM}(?=[\\s:]))`);
const CUE_HEAD = new RegExp(`^\\s*第\\s*(?:\\d+|${KNUM})\\s*[講章]`);
const headKey = s => nfKey(String(s || '').normalize('NFKC').replace(HEAD_NO, ''));
const DROP = /[\s　、。，．,.!?！？「」『』（）()〔〕［］\[\]【】〈〉《》<>・…‥―—–\-:：;；"'“”‘’｜│|*＊]/;
const nfKey = s => [...String(s || '').normalize('NFKC').toLowerCase()].filter(c => !DROP.test(c)).join('');

// 音声 → 本文ファイルと区分（講・章）
function resolveAudio(a) {
  const n = parseInt(a.ga.slice(2), 10);
  const pre = 'GA' + String(n).padStart(3, '0') + a.ga.slice(2).replace(/^\d+/, '');
  const cands = [];
  for (const b of state.books) for (const f of b.files) {
    const base = f.path.split('/').pop();
    if (base.startsWith(pre) && !/^\d/.test(base.slice(pre.length))) cands.push(f.path);
  }
  const hk = headKey(a.heading);
  for (const path of cands) {
    const secs = state.sections[path] || [];
    // 同じ題を先に、なければ頭の重なりが一番長い題（「七つの封印」と「七つの封印の時代と…」を取り違えない）
    let i = -1, best = 0;
    if (hk) secs.forEach((x, k) => {
      const t = headKey(x.title);
      if (!t || !(hk.startsWith(t) || t.startsWith(hk))) return;
      const score = t === hk ? Infinity : Math.min(t.length, hk.length);
      if (score > best) { best = score; i = k; }
    });
    if (i >= 0) return { path, s: i };
  }
  if (cands.length && a.kind === '講') {
    const secs = state.sections[cands[0]] || [];
    if (a.no >= 1 && a.no < secs.length) return { path: cands[0], s: a.no };
  }
  return null;
}
async function buildAudioMap() {
  state.audioMap = {};
  state.audioPaths = new Set();
  const list = await getAudioIndex();
  if (!state.cat) return list;
  for (const a of list) {
    const r = resolveAudio(a);
    a.at_ = r;
    if (r) { state.audioMap[r.path + '#' + r.s] = a.name; state.audioPaths.add(r.path); }
  }
  return list;
}
// 著者の文章でない章（訳者あとがき・解説など、na）は読み上げない
const audioFor = (path, s) => { const x = (state.sections[path] || [])[s]; return x && x.na === 1 ? undefined : (state.audioMap || {})[path + '#' + s]; };
const bookHasAudio = b => state.audioPaths && b.files.some(f => state.audioPaths.has(f.path));

// ---------- 取り込み ----------
async function importAudio(files, msg) {
  const groups = {};
  for (const f of files) {
    const m = f.name.normalize('NFC').match(/^(.*)\.(m4a|lrc|mp3|aac)$/i);
    if (!m) continue;
    (groups[m[1]] ||= {})[m[2].toLowerCase() === 'lrc' ? 'lrc' : 'snd'] = f;
  }
  const index = await getAudioIndex();
  const done = [], skipped = [];
  for (const [name, g] of Object.entries(groups)) {
    const m = name.match(AUDIO_NAME);
    if (!g.snd || !g.lrc || !m) { skipped.push(name + (!g.lrc ? '（lrcがない）' : !g.snd ? '（音声がない）' : '（名前の形が違う）')); continue; }
    msg.textContent = `取り込み中… ${name}`;
    const lrc = await g.lrc.text();
    const { cues, meta } = parseLrc(lrc);
    const buf = await g.snd.arrayBuffer();
    await DB.put('audio', name, { buf, type: g.snd.type || 'audio/mp4', lrc });
    const rec = { name, ga: m[1], work: m[2], no: +m[3], kind: m[4], heading: cues.length ? cues[0].text : '', title: meta.ti || name, album: meta.al || '', size: g.snd.size, cues: cues.length, at: Date.now() };
    const i = index.findIndex(x => x.name === name);
    if (i >= 0) index[i] = rec; else index.push(rec);
    done.push(name);
  }
  index.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  await DB.put('state', 'audioIndex', index);
  await buildAudioMap();
  const linked = new Set(Object.values(state.audioMap));
  const unmatched = done.filter(n => !linked.has(n));
  msg.textContent = `${done.length} 本取り込みました。` + (unmatched.length ? ` 本文と結びつかなかったもの：${unmatched.join('、')}。` : '') + (skipped.length ? ` 取り込まなかったもの：${skipped.join('、')}。` : '');
}
async function deleteAudio(name) {
  await DB.del('audio', name);
  await DB.put('state', 'audioIndex', (await getAudioIndex()).filter(x => x.name !== name));
  if (player.name === name) stopAudio();
  await buildAudioMap();
}
async function audioSettingsHtml() {
  const idx = await buildAudioMap();
  return `<h2>音声</h2>
    <p>iCloud Drive の「シュタイナー読み上げ」にある <b>m4a と lrc を組で</b>選んでください（例：GA104_黙示録の秘密_第01講.m4a と .lrc）。いくつでもまとめて選べます。</p>
    <label class="btn primary file">音声を取り込む<input type="file" id="apick" multiple></label>
    <p id="amsg" class="muted"></p>
    ${idx.map(a => {
      const r = a.at_; const b = r && bookOfPath(r.path);
      return `<div class="row"><div class="t">${esc(a.name)}</div><div class="sub">${(a.size / 1e6).toFixed(1)}MB・${a.cues}文 ・ ${r ? `<a href="#/read?f=${encodeURIComponent(r.path)}&s=${r.s}">${esc(b ? b.title : r.path)}／${esc(secTitle(r.path, r.s))}</a>` : '本文と結びついていません'} <button class="btn" data-adel="${esc(a.name)}">消す</button></div></div>`;
    }).join('')}`;
}
function bindAudioSettings() {
  const pick = $('#apick'); if (!pick) return;
  pick.onchange = async e => { const msg = $('#amsg'); try { await importAudio([...e.target.files], msg); const t = msg.textContent; await route(); const m2 = $('#amsg'); if (m2) m2.textContent = t; } catch (err) { msg.textContent = '取り込めませんでした：' + err.message; } };
  view.querySelectorAll('[data-adel]').forEach(b => b.onclick = async () => { await deleteAudio(b.dataset.adel); route(); });
}

// ---------- 本文と時刻の対応づけ ----------
// 画面に出した段落の文字（ふりがなを除く）を1本の列にし、lrc の各行を前から順に探す。
function alignCues(textEl, cues) {
  let stream = '';
  const pos = [];
  const walker = document.createTreeWalker(textEl, NodeFilter.SHOW_TEXT, {
    acceptNode: n => n.parentElement.closest('rt, .ui') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  let inRuby = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const d = n.data;
    for (let i = 0; i < d.length; i++) {
      const c = d[i];
      if (c === '《') { inRuby = true; continue; }
      if (c === '》') { inRuby = false; continue; }
      if (inRuby) continue;
      for (const k of c.normalize('NFKC').toLowerCase()) {
        if (DROP.test(k)) continue;
        stream += k; pos.push([n, i]);
      }
    }
  }
  const ranges = [];
  let ptr = 0;
  const WIN = 4000;
  for (const cue of cues) {
    let k = nfKey(cue.text);
    if (CUE_HEAD.test(cue.text.normalize('NFKC'))) k = headKey(cue.text);
    let at = -1, len = k.length;
    if (k) {
      at = stream.indexOf(k, ptr);
      if (at < 0 || at - ptr > WIN) {
        at = -1;
        for (const L of [12, 6]) {
          if (k.length < L) continue;
          const a2 = stream.indexOf(k.slice(0, L), ptr);
          if (a2 >= 0 && a2 - ptr <= WIN) { at = a2; break; }
        }
      }
    }
    if (at < 0) { ranges.push(null); continue; }
    const end = Math.min(at + len, pos.length) - 1;
    const r = document.createRange();
    r.setStart(pos[at][0], pos[at][1]);
    r.setEnd(pos[end][0], pos[end][1] + 1);
    ranges.push(r);
    ptr = at + len;
  }
  return ranges;
}

// ---------- 再生 ----------
function fmtTime(t) { t = Math.max(0, t || 0); return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; }
function stopAudio() {
  AUDIO.pause();
  if (player.url) { URL.revokeObjectURL(player.url); player.url = null; }
  AUDIO.removeAttribute('src'); AUDIO.load();
  player.name = null;
}
async function loadAudio(name) {
  if (player.name === name && AUDIO.src) return true;
  const rec = await DB.get('audio', name);
  if (!rec) return false;
  stopAudio();
  player.url = URL.createObjectURL(new Blob([rec.buf], { type: rec.type || 'audio/mp4' }));
  AUDIO.src = player.url;
  player.name = name;
  const saved = +localStorage['apos:' + name] || 0;
  if (saved > 0) AUDIO.addEventListener('loadedmetadata', () => { if (saved < AUDIO.duration - 3) AUDIO.currentTime = saved; }, { once: true });
  AUDIO.playbackRate = +(localStorage.rate || 1);
  return true;
}
// 光らせ方：文の範囲の各行の位置に、本文の下へ色の板を置く。
// （Safari の ::highlight は前の色が消えずに残ることがあるので使わない）
function drawHighlight(r) {
  const textEl = $('.text'); if (!textEl) return;
  let layer = textEl.querySelector('.hl-layer');
  if (!layer) { layer = document.createElement('div'); layer.className = 'hl-layer'; textEl.prepend(layer); }
  layer.textContent = '';
  if (!r) return;
  const base = textEl.getBoundingClientRect();
  for (const b of r.getClientRects()) {
    if (b.width < 1 || b.height < 1) continue;
    const d = document.createElement('div');
    d.style.cssText = `left:${b.left - base.left}px;top:${b.top - base.top}px;width:${b.width}px;height:${b.height}px`;
    layer.appendChild(d);
  }
}
function setHighlight(i, force) {
  if (i === player.cur && !force) return;
  player.cur = i;
  const r = i >= 0 ? player.ranges[i] : null;
  drawHighlight(r);
  if (!r) return;
  if (Date.now() < player.holdFollow) return;
  const rect = r.getBoundingClientRect();
  if (prefs.vert) {
    const reader = $('.reader');
    if (reader && (rect.left < 20 || rect.right > innerWidth - 20)) reader.scrollBy({ left: rect.left - innerWidth / 2, behavior: 'smooth' });
  } else if (rect.top < 70 || rect.bottom > innerHeight - 150) {
    window.scrollBy({ top: rect.top - innerHeight * 0.35, behavior: 'smooth' });
  }
}
function cueAt(t) {
  const c = player.cues; let lo = 0, hi = c.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (c[m].t <= t + 0.05) { ans = m; lo = m + 1; } else hi = m - 1; }
  // 本文で見つからなかった行は、その前の見つかった行を光らせたままにする
  while (ans >= 0 && !player.ranges[ans]) ans--;
  return ans;
}
function updateBar() {
  const bar = $('#pbar'); if (!bar) return;
  $('#pplay').textContent = AUDIO.paused ? '▶︎' : '❚❚';
  $('#ptime').textContent = `${fmtTime(AUDIO.currentTime)} / ${fmtTime(AUDIO.duration)}`;
  const seek = $('#pseek');
  if (!seek.matches(':active') && AUDIO.duration) seek.value = Math.round(AUDIO.currentTime / AUDIO.duration * 1000);
  $('#prate').textContent = `×${AUDIO.playbackRate.toFixed(1)}`;
}
let lastSave = 0;
// 段落ごとの再生：その段落の終わり（次の段落の最初の文）で止める。連続では再生しない
let paraTimer = null;
function checkParaStop() {
  if (player.stopAt != null && AUDIO.currentTime >= player.stopAt - 0.08) { AUDIO.pause(); endPara(); }
}
function endPara() { player.stopAt = null; player.para = null; clearInterval(paraTimer); paraTimer = null; markParaBtns(); }
function markParaBtns() {
  document.querySelectorAll('.pplay').forEach(b => { const on = b === player.para && !AUDIO.paused; b.classList.toggle('playing', on); b.textContent = on ? '❚❚' : '▶'; });
}
AUDIO.addEventListener('play', markParaBtns);
AUDIO.addEventListener('pause', markParaBtns);
AUDIO.addEventListener('timeupdate', () => {
  if (!player.name) return;
  checkParaStop();
  if ($('#pbar') && player.cues.length) setHighlight(cueAt(AUDIO.currentTime));
  updateBar();
  if (Date.now() - lastSave > 3000) { localStorage['apos:' + player.name] = AUDIO.currentTime; lastSave = Date.now(); }
});
['play', 'pause', 'ratechange', 'loadedmetadata'].forEach(ev => AUDIO.addEventListener(ev, updateBar));
AUDIO.addEventListener('ended', () => {
  if (!player.name) return;
  if (player.stopAt != null) { endPara(); return; }
  localStorage['apos:' + player.name] = 0;
  const next = audioFor(player.path, player.s + 1);
  if (next && $('#pbar')) go(`#/read?f=${encodeURIComponent(player.path)}&s=${player.s + 1}&play=1`);
});

// 読書画面に再生バーを付ける（renderRead から呼ぶ）
async function attachPlayer(path, s, autoplay) {
  const name = audioFor(path, s);
  if (!name) { if (player.name) AUDIO.pause(); return; }
  const rec = await DB.get('audio', name);
  if (!rec) return;
  const { cues, meta } = parseLrc(rec.lrc);
  player.cues = cues; player.cur = -1; player.path = path; player.s = s;
  player.ranges = alignCues($('.text'), cues);
  const found = player.ranges.filter(Boolean).length;
  const bar = document.createElement('div');
  bar.id = 'pbar'; bar.className = 'player';
  bar.innerHTML = `
    <input type="range" id="pseek" min="0" max="1000" value="0" aria-label="位置">
    <div class="pctl">
      <button class="icon" id="pback" aria-label="15秒戻る">↺15</button>
      <button class="icon pmain" id="pplay" aria-label="再生">▶︎</button>
      <button class="icon" id="pfwd" aria-label="15秒進む">15↻</button>
      <span id="ptime" class="ptime">0:00</span>
      <button class="icon" id="prate" aria-label="速さ">×1.0</button>
    </div>
    ${found < cues.length * 0.8 ? `<div class="small muted">本文と合わない行があります（${found}/${cues.length}）</div>` : ''}`;
  view.appendChild(bar);
  document.body.classList.add('playing');
  const ensure = async () => { await loadAudio(name); };
  // 全体の再生（段落の再生中に押したら、そこから続けて全体を流す）
  $('#pplay').onclick = async () => { await ensure(); const wasPara = player.stopAt != null && !AUDIO.paused; endPara(); if (AUDIO.paused || wasPara) AUDIO.play().catch(() => {}); else AUDIO.pause(); };
  $('#pback').onclick = async () => { await ensure(); AUDIO.currentTime = Math.max(0, AUDIO.currentTime - 15); };
  $('#pfwd').onclick = async () => { await ensure(); AUDIO.currentTime = Math.min(AUDIO.duration || 0, AUDIO.currentTime + 15); };
  $('#prate').onclick = async () => {
    await ensure();
    const i = SPEEDS.findIndex(v => Math.abs(v - AUDIO.playbackRate) < 0.01);
    AUDIO.playbackRate = SPEEDS[(i + 1) % SPEEDS.length]; localStorage.rate = AUDIO.playbackRate;
  };
  $('#pseek').oninput = async e => { await ensure(); if (AUDIO.duration) AUDIO.currentTime = e.target.value / 1000 * AUDIO.duration; };
  // 段落の左上に再生ボタン：その段落だけを聞く
  const pmap = new Map();
  player.ranges.forEach((r, i) => {
    if (!r) return;
    const node = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const p = node && node.closest('.text p');
    if (!p || !p.closest('.pj')) return;
    const m = pmap.get(p); if (m) m[1] = i; else pmap.set(p, [i, i]);
  });
  for (const [p, [a, b]] of pmap) {
    const btn = document.createElement('button');
    btn.className = 'ui pplay'; btn.dataset.a = a; btn.dataset.b = b; btn.textContent = '▶'; btn.setAttribute('aria-label', 'この段落を聞く');
    p.prepend(btn);
  }
  $('.text').addEventListener('click', async e => {
    const btn = e.target.closest('.pplay'); if (!btn) return;
    await ensure();
    if (player.para === btn && !AUDIO.paused) { AUDIO.pause(); endPara(); return; }
    const a = +btn.dataset.a, b = +btn.dataset.b;
    let next = b + 1; while (next < cues.length && !player.ranges[next]) next++;
    const go = () => {
      player.para = btn; player.stopAt = next < cues.length ? cues[next].t : Infinity;
      AUDIO.currentTime = cues[a].t; player.holdFollow = 0;
      clearInterval(paraTimer); paraTimer = setInterval(checkParaStop, 100);
      AUDIO.play().catch(() => {}); markParaBtns();
    };
    if (AUDIO.readyState >= 1) go(); else AUDIO.addEventListener('loadedmetadata', go, { once: true });
  });
  const redraw = () => { if (player.cur >= 0) drawHighlight(player.ranges[player.cur]); };
  window.addEventListener('resize', redraw);
  const ro = window.ResizeObserver ? new ResizeObserver(redraw) : null;
  if (ro) ro.observe($('.text'));
  const hold = () => { player.holdFollow = Date.now() + 5000; };
  window.addEventListener('touchmove', hold, { passive: true });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: meta.ti || name, artist: meta.ar || 'ルドルフ・シュタイナー', album: meta.al || '' });
    navigator.mediaSession.setActionHandler('seekbackward', () => { AUDIO.currentTime = Math.max(0, AUDIO.currentTime - 15); });
    navigator.mediaSession.setActionHandler('seekforward', () => { AUDIO.currentTime += 15; });
  }
  if (player.name === name) { updateBar(); setHighlight(cueAt(AUDIO.currentTime)); }
  if (autoplay) { await ensure(); AUDIO.play().catch(() => {}); }
  const prev = state.cleanup;
  state.cleanup = () => {
    if (prev) prev();
    window.removeEventListener('touchmove', hold);
    window.removeEventListener('resize', redraw);
    if (ro) ro.disconnect();
    document.body.classList.remove('playing');
    endPara();
  };
}
// 読書画面以外へ移ったら止める（次の講へ進むときは止めない）
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#/read')) AUDIO.pause();
});
