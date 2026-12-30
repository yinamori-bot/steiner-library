// 本の段落ごとの読み進め：5段階の評価（段落に色が付き、どこまで読んだかの印になる）と、
// 疑問・質問のメモ → Claude に送る → 回答を取り込んで読む。
// 保存先は IndexedDB の state 'paraNotes' = { 本文のパス: { 行番号: { snip, lv, qs: [{ id, q, a, sent, at }] } } }
'use strict';

const PLV = [['hard', '難しい'], ['shard', 'やや難しい'], ['mid', '普通'], ['seasy', 'やや簡単'], ['easy', '簡単']];
const getNotes = async () => (await DB.get('state', 'paraNotes')) || {};
const saveNotes = all => DB.put('state', 'paraNotes', all);
const paraSnip = line => String(line || '').replace(/^[\s　]+/, '').slice(0, 20);
const newQid = () => Math.random().toString(36).slice(2, 7);
const plainLine = line => String(line || '').replace(/^[\s　]+/, '').replace(/[｜|](?=[^《》｜|。]{1,20}《)/g, '').replace(/《[^》]*》/g, '').replace(/[【】]/g, '');

// 本文を取り込み直して行がずれたときは、段落の書き出しで探し直す
function relocateNotes(all, path, lines) {
  const m = all[path] || (all[path] = {});
  let moved = false;
  for (const [k, n] of Object.entries(m)) {
    if (!n.snip || paraSnip(lines[+k]) === n.snip) continue;
    const j = lines.findIndex(L => paraSnip(L) === n.snip);
    if (j >= 0 && !m[j]) { m[j] = n; delete m[k]; moved = true; }
  }
  return { m, moved };
}

// 書いた・貼り付けた文が全部見えるよう、欄の高さを中身に合わせる
function fitTA(ta) { ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + 2) + 'px'; }
const fitAll = el => el.querySelectorAll('textarea').forEach(fitTA);
// 文章と言えない行（章・講の題、日付、場所、署名、図の注記など）には評価もカードも付けない。
// 句点などで終わる文を含む行か、長い行だけを段落として扱う
function isProse(text) {
  const t = String(text || '').replace(/《[^》]*》/g, '').trim();
  if (/^[［\[〔].*[］\]〕]$/.test(t)) return false;
  return /[。！？!?]/.test(t) || t.length >= 60;
}
function plvRow(lv) {
  return `<div class="ui plv">${PLV.map(([k, l]) => `<button class="plb pl-${k}${lv === k ? ' on' : ''}" data-lv="${k}">${l}</button>`).join('')}</div>`;
}
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/></svg>';
function qInfo(n) {
  const qs = ((n && n.qs) || []).filter(q => q.q.trim());
  if (!qs.length) return '';
  const na = qs.filter(q => q.a).length;
  return `<span class="pqn" title="疑問・質問">？${qs.length}${na ? `<b>答${na}</b>` : ''}</span>`;
}
// 段落ひとつ：本文・評価ボタン・開くカード
function paraBlock(i, html, n, marked, cls = '') {
  const lv = (n && n.lv) || '';
  return `<div class="pj${lv ? ' lv-' + lv : ''}" data-l="${i}"><p data-l="${i}" class="${(marked ? 'marked' : '') + cls}">${html}</p>
    <div class="ui pfoot">${qInfo(n)}</div><div class="ui pcard" hidden></div></div>`;
}
function cardHtml(n) {
  const qs = n.qs && n.qs.length ? n.qs : [{ id: newQid(), q: '' }];
  n.qs = qs;
  return `${plvRow(n.lv || '')}<div class="pch">疑問・質問</div>
    ${qs.map(q => `<div class="pq" data-id="${q.id}">
      <div class="pqrow"><textarea class="pqt" rows="2" placeholder="疑問・質問をメモ">${esc(q.q)}</textarea><button class="pqdel" aria-label="この質問を消す">${TRASH}</button></div>
      ${q.a ? `<div class="pa"><div class="pal">Claude の回答</div>${ansHtml(q.a)}</div>` : q.sent ? '<div class="pwait">送りました。回答を取り込むとここに出ます。</div>' : ''}
    </div>`).join('')}
    <button class="pqadd" aria-label="質問を足す">＋</button>
    <div class="pcbtns"><button class="btn primary psend">Claude に送る</button><button class="btn pimp">回答を取り込む</button></div>
    <div class="pimpbox" hidden><textarea class="pimpt" rows="4" placeholder="Claude の回答をここに貼り付けて「取り込む」"></textarea><button class="btn pimpgo">取り込む</button></div>
    <div class="pmsg small muted"></div>`;
}

// Claude に送る文。どのチャットに貼っても答えられるよう、頼み方と答えの形も入れる
function askText(ctx, line, qs) {
  return `シュタイナー図書館から、読書中の疑問です。
本：『${ctx.book}』${ctx.tr ? `（${ctx.tr}訳）` : ''}
章：${ctx.sec}

段落：
「${plainLine(line)}」

${qs.map(q => `【質問 ${q.id}】${q.q.trim()}`).join('\n')}

お願い：シュタイナーの最高の専門家として答えてください。専門的になりすぎず、疑問に対して納得できることを大切にしてください。回答は次の二つに分けてください。
■この本の範囲で：この段落と、この本（講義・著作）の中で語られていることから答える。
■シュタイナーの見解（ほかの講演や著作も踏まえて）：この本の外も含め、シュタイナーがほかの講演・著作で述べていることを踏まえて答える（どの講演・著作かも分かれば添える）。
それぞれ長くても300字程度まで。シュタイナー独自の用語は高橋巖訳に合わせてください。
図書館アプリに取り込むので、質問ごとに次の形で書き、最後に【おわり】の行を付けてください（【回答 番号】の行のあとに回答の本文）：
${qs.map(q => `【回答 ${q.id}】\n■この本の範囲で\n（回答）\n■シュタイナーの見解（ほかの講演や著作も踏まえて）\n（回答）`).join('\n')}
【おわり】`;
}
// 回答の「■見出し」の行は見出しとして太く出す
const ansHtml = a => String(a).split('\n').map(l => /^\s*■/.test(l) ? `<div class="pah">${esc(l.trim().replace(/^■\s*/, ''))}</div>` : esc(l)).join('<br>').replace(/<\/div><br>/g, '</div>');
function parseAnswers(text) {
  const out = {}, re = /【回答\s*([a-z0-9]{3,8})】/gi;
  const hits = [...String(text || '').matchAll(re)];
  hits.forEach((h, k) => {
    let end = k + 1 < hits.length ? hits[k + 1].index : text.length;
    const stop = text.indexOf('【おわり】', h.index); if (stop >= 0 && stop < end) end = stop;
    const a = text.slice(h.index + h[0].length, end).replace(/```/g, '').trim();
    // 頼んだ文の「（回答）」の雛形をそのまま貼ったときは取り込まない
    const body = a.replace(/^\s*■.*$/gm, '').replace(/（回答）/g, '').trim();
    if (body) out[h[1].toLowerCase()] = a.replace(/\*\*/g, '');
  });
  return out;
}
async function importAnswers(text, all) {
  const ans = parseAnswers(text), ids = Object.keys(ans);
  if (!ids.length) return { n: 0, found: 0 };
  let n = 0;
  for (const m of Object.values(all)) for (const p of Object.values(m)) for (const q of p.qs || [])
    if (ans[q.id]) { q.a = ans[q.id]; q.aat = Date.now(); n++; }
  if (n) await saveNotes(all);
  return { n, found: ids.length };
}

// 読む画面に組み込む（renderRead から呼ぶ）。ctx = { path, s, lines, book, tr, sec, onRated(line) }
function bindParaNotes(textEl, all, ctx) {
  const m = all[ctx.path] || (all[ctx.path] = {});
  let t;
  const save = (now) => { clearTimeout(t); const go = () => saveNotes(all); if (now) return go(); t = setTimeout(go, 400); };
  const entry = line => m[line] || (m[line] = { snip: paraSnip(ctx.lines[line]), qs: [] });
  const tidy = line => { const n = m[line]; if (!n) return; n.qs = (n.qs || []).filter(q => q.q.trim() || q.a); if (!n.lv && !n.qs.length) delete m[line]; };
  const refreshFoot = pj => { const line = +pj.dataset.l; const f = pj.querySelector('.pfoot'); f.innerHTML = qInfo(m[line]); };
  const close = pj => { const c = pj.querySelector('.pcard'); if (c.hidden) return; c.hidden = true; c.innerHTML = ''; pj.classList.remove('open'); tidy(+pj.dataset.l); save(true); refreshFoot(pj); };
  const open = pj => {
    const line = +pj.dataset.l, c = pj.querySelector('.pcard');
    c.innerHTML = cardHtml(entry(line)); c.hidden = false; pj.classList.add('open'); fitAll(c);
  };
  const rerender = pj => { const c = pj.querySelector('.pcard'); if (!c.hidden) { c.innerHTML = cardHtml(entry(+pj.dataset.l)); fitAll(c); } };
  ctx.toggle = pj => { if (pj.querySelector('.pcard').hidden) open(pj); else close(pj); };
  ctx.update = () => textEl.querySelectorAll('.pj').forEach(pj => { if (pj.classList.contains('open')) rerender(pj); else refreshFoot(pj); });
  ctx.count = () => {
    const ps = [...textEl.querySelectorAll('.pj')];
    return { done: ps.filter(pj => m[pj.dataset.l] && m[pj.dataset.l].lv).length, all: ps.length };
  };
  textEl.addEventListener('input', e => {
    if (e.target.matches('.pcard textarea')) fitTA(e.target);
    const ta = e.target.closest('.pqt'); if (!ta) return;
    const pj = ta.closest('.pj'), n = entry(+pj.dataset.l), q = n.qs.find(x => x.id === ta.closest('.pq').dataset.id);
    if (q) { q.q = ta.value; q.at = Date.now(); save(); }
  });
  textEl.addEventListener('click', async e => {
    const pj = e.target.closest('.pj'); if (!pj || !e.target.closest('.ui')) return;
    const line = +pj.dataset.l, n = entry(line), msg = pj.querySelector('.pmsg');
    const plb = e.target.closest('.plb');
    if (plb) {
      n.lv = n.lv === plb.dataset.lv ? '' : plb.dataset.lv;
      PLV.forEach(([k]) => pj.classList.toggle('lv-' + k, n.lv === k));
      close(pj); tidy(line); save(true); refreshFoot(pj);
      if (ctx.onRated) ctx.onRated(line, !!n.lv);
      return;
    }
    if (e.target.closest('.pqadd')) {
      const q = { id: newQid(), q: '' }; n.qs.push(q); rerender(pj);
      const ta = pj.querySelector(`.pq[data-id="${q.id}"] .pqt`); if (ta) ta.focus();
      return;
    }
    const del = e.target.closest('.pqdel');
    if (del) {
      n.qs = n.qs.filter(x => x.id !== del.closest('.pq').dataset.id);
      save(true); rerender(pj); return;
    }
    if (e.target.closest('.psend')) {
      const qs = n.qs.filter(q => q.q.trim() && !q.a);
      if (!qs.length) { msg.textContent = n.qs.some(q => q.a) ? 'まだ回答のない質問がありません。' : '先に疑問・質問を書いてください。'; return; }
      const text = askText(ctx, ctx.lines[line], qs);
      let how = '';
      try {
        if (navigator.share) { await navigator.share({ text }); how = 'share'; }
      } catch (err) { if (err && err.name === 'AbortError') return; }
      if (!how) {
        try { await navigator.clipboard.writeText(text); how = 'copy'; } catch { how = ''; }
      }
      if (!how) { msg.textContent = '送れませんでした。'; return; }
      qs.forEach(q => { q.sent = Date.now(); }); save(true); rerender(pj);
      pj.querySelector('.pmsg').textContent = how === 'copy' ? '質問をコピーしました。Claude のチャットに貼って送り、返ってきた回答をコピーして「回答を取り込む」を押してください。' : 'Claude の回答が返ってきたら、回答をコピーして「回答を取り込む」を押してください。';
      return;
    }
    if (e.target.closest('.pimp')) {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { text = ''; }
      const r = text ? await importAnswers(text, all) : { n: 0, found: 0 };
      if (r.n) { ctx.update(); const p2 = textEl.querySelector(`.pj[data-l="${line}"] .pmsg`); if (p2) p2.textContent = `${r.n} 件の回答を取り込みました。`; return; }
      const box = pj.querySelector('.pimpbox'); box.hidden = false; fitAll(box);
      msg.textContent = r.found ? 'コピーした回答に合う質問が見つかりませんでした。' : 'コピーした中に回答が見つかりませんでした。Claude の回答を下に貼り付けてください。';
      return;
    }
    if (e.target.closest('.pimpgo')) {
      const r = await importAnswers(pj.querySelector('.pimpt').value, all);
      if (r.n) { ctx.update(); const p2 = textEl.querySelector(`.pj[data-l="${line}"] .pmsg`); if (p2) p2.textContent = `${r.n} 件の回答を取り込みました。`; }
      else msg.textContent = r.found ? '貼り付けた回答に合う質問が見つかりませんでした。' : '「【回答 番号】」の形の回答が見つかりませんでした。';
    }
  });
}
