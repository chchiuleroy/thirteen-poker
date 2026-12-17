/* 十三支網頁 UI（17 張版）：你（座位 0）對 1–3 位電腦。
 * 每人發 17 張、擺 13 張（頭 3／中 5／尾 5）、棄 4 張；每局 5 或 6 副牌。規則見 docs/RULES.md，AI 見 js/ai.js。 */
(function () {
  'use strict';
  const E = window.TPEngine, AI = window.TPAI, TABLES = window.TP_TABLES17, Combos = window.TPCombos;
  const $ = (id) => document.getElementById(id);
  const LANES = [
    { key: 'front', label: '頭墩', size: 3 },
    { key: 'mid', label: '中墩', size: 5 },
    { key: 'back', label: '尾墩', size: 5 },
  ];
  const HAND = E.HAND_SIZE, PLAY = E.PLAY_SIZE;
  const LEVEL_NAME = { hard: '困難', super: '超困難', extreme: '極限' };
  const LEVEL_INFO = {
    hard: '加權牌型分數的啟發式擺法：先把牌型湊大，再兼顧三墩平衡。',
    super: '對「對手牌墩分布」最大化期望得分（含打槍、額外加分）。分布表已針對 17 選 13 重新校準（虛擬對局，見 README）。',
    extreme: '超困難＋全壘打期望值，並且逐局學習每位玩家（包括你）的擺牌習慣，越玩越會針對你。',
  };
  const AI_NAMES = ['電腦 A', '電腦 B', '電腦 C'];

  const S = {
    n: 2, level: 'hard', start: 300,
    round: 0, chips: [], delta: [], match: null, names: [], decks: 5,
    hands: [], loc: [], sel: new Set(), sortMode: 'rank', combo: null,
    aiArr: [], aiReady: false, models: [], phase: 'setup', seed: 0,
    step: 0, arrs: [], vals: [], sc: null, applied: false,
  };

  // ---------- 小工具 ----------
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; }
  function randSeed() {
    try { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0]; } catch (e) { return Math.floor(Math.random() * 4294967296); }
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  const rankOf = (c) => (c === E.JOKER ? 15 : (c >> 2) + 2);
  const isRed = (c) => c !== E.JOKER && ((c & 3) === 1 || (c & 3) === 2);
  function cardLabel(c) { return c === E.JOKER ? '鬼牌' : E.RANK_NAME[(c >> 2) + 2] + ['梅花', '方塊', '紅心', '黑桃'][c & 3]; }
  function fmt(n) { return (n > 0 ? '+' : '') + n; }

  function cardEl(c, opts) {
    opts = opts || {};
    const b = el(opts.static ? 'span' : 'button', 'card' + (isRed(c) ? ' red' : '') + (c === E.JOKER ? ' joker' : '') + (opts.mini ? ' mini' : '') + (opts.static ? ' static' : ''));
    if (!opts.static) b.type = 'button';
    b.setAttribute('aria-label', cardLabel(c));
    if (c === E.JOKER) { b.appendChild(el('span', '', '鬼')); b.appendChild(el('span', 's', '★')); }
    else { b.appendChild(el('span', '', E.RANK_NAME[(c >> 2) + 2])); b.appendChild(el('span', 's', E.SUIT_CHAR[c & 3])); }
    return b;
  }

  // ---------- 設定畫面 ----------
  function setSeg(id, value) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === String(value)));
  }
  function refreshSetup() {
    setSeg('seg-players', S.n); setSeg('seg-level', S.level);
    $('deck-info').textContent = `不論幾人，每局隨機用 5 或 6 副牌（每副 52 張＋2 張鬼牌，共 ${E.DECK_CHOICES.map((d) => 54 * d).join(' 或 ')} 張）；每人發 ${HAND} 張，擺 ${PLAY} 張、棄 ${HAND - PLAY} 張。`;
    $('level-info').textContent = LEVEL_INFO[S.level];
    setSeg('seg-start', S.start);
    $('chip-info').textContent = `每人 ${S.start} 籌碼；每 1 分＝${E.CHIP_MULT[S.n]} 籌碼（${S.n} 人桌）。任何人籌碼降到 0 或以下，比賽立刻結束並結算誰贏、誰破產。`;
  }

  // ---------- 開局 ----------
  function newGame() {
    S.chips = new Array(S.n).fill(S.start); S.delta = new Array(S.n).fill(0); S.match = null;
    S.names = ['你'].concat(AI_NAMES.slice(0, S.n - 1));
    S.round = 0;
    // models[s][k]：AI 座位 s 對「其他座位」的觀察（依座位順序、不含自己）
    S.models = [];
    for (let s = 0; s < S.n; s++) { const m = []; for (let k = 0; k < S.n - 1; k++) m.push(AI.makeModel()); S.models.push(m); }
    $('screen-setup').hidden = true; $('screen-table').hidden = false; $('btn-new').hidden = false;
    nextRound();
  }

  function nextRound() {
    S.round++;
    S.seed = randSeed();
    const rng = E.mulberry32(S.seed);
    const d = E.deal17(S.n, rng);
    S.hands = d.hands; S.decks = d.decks;
    S.loc = new Array(HAND).fill('tray');
    S.sel.clear(); S.combo = null; S.phase = 'arrange'; S.aiReady = false; S.aiArr = []; S.applied = false;
    stopAuto();
    $('reveal').hidden = true; $('result-bar').hidden = true; $('panel-you').hidden = false;
    if ($('dlg-result').open) $('dlg-result').close();
    $('seed-info').textContent = `第 ${S.round} 局牌局種子 #${S.seed}（相同種子會發出相同的牌）`;
    $('round-title').textContent = `第 ${S.round} 局・本局 ${S.decks} 副牌（${54 * S.decks} 張）`;
    render();
    // 電腦先從 17 張挑 13 張再擺牌：只看自己的牌，放到下一個事件迴圈避免卡住畫面
    setTimeout(() => {
      for (let s = 1; s < S.n; s++) {
        const ctx = { n: S.n, rng, tables: TABLES, models: S.models[s] };
        S.aiArr[s] = AI.choose17(S.level, S.hands[s], ctx);
      }
      S.aiReady = true; render();
    }, 30);
  }

  // ---------- 擺牌 ----------
  const trayCards = () => S.loc.map((l, i) => (l === 'tray' ? i : -1)).filter((i) => i >= 0);
  const laneCards = (key) => S.loc.map((l, i) => (l === key ? i : -1)).filter((i) => i >= 0);
  const placedCount = () => S.loc.filter((l) => l !== 'tray').length;
  function sortIdx(a) {
    const h = S.hands[0];
    return a.sort((x, y) => {
      if (S.sortMode === 'suit') { const sx = h[x] === E.JOKER ? 9 : h[x] & 3, sy = h[y] === E.JOKER ? 9 : h[y] & 3; if (sx !== sy) return sx - sy; }
      return rankOf(h[y]) - rankOf(h[x]) || (h[y] & 3) - (h[x] & 3);
    });
  }

  /** 把選取的牌（可來自手牌或其他墩）放進指定墩；放不下的留在選取狀態 */
  function placeSelected(key) {
    if (!S.sel.size) { flash('先選牌：點牌可多選，也可以在牌上拖曳劃選，或按「組合挑牌」的按鈕。'); return; }
    const lane = LANES.find((l) => l.key === key);
    const inLane = new Set(laneCards(key));
    const free = lane.size - inLane.size;
    const cand = sortIdx([...S.sel].filter((i) => !inLane.has(i)));
    if (!cand.length) { S.sel.clear(); render(); return; }
    const take = cand.slice(0, Math.max(0, free));
    for (const i of take) { S.loc[i] = key; S.sel.delete(i); }
    S.combo = null;
    render();
    if (take.length < cand.length) flash(`${lane.label}只剩 ${free} 個位置，其餘 ${cand.length - take.length} 張仍在選取中。`);
  }
  function returnSelected() {
    for (const i of S.sel) S.loc[i] = 'tray';
    S.sel.clear(); S.combo = null; render();
  }
  function flash(msg) { const s = $('status'); s.className = 'status warn'; s.textContent = msg; }

  function currentArrangement() {
    const out = {};
    for (const l of LANES) out[l.key] = laneCards(l.key).map((i) => S.hands[0][i]);
    return out;
  }

  function render() {
    renderScoreboard();
    if (S.phase === 'arrange') renderLanes();
    updateStatus();
  }

  function renderScoreboard() {
    const box = $('scoreboard'); box.textContent = '';
    const shown = S.phase === 'settled' || S.phase === 'over';
    for (let s = 0; s < S.n; s++) {
      const c = el('div', 'pchip' + (s === 0 ? ' me' : ''));
      const nm = el('div', 'nm'); nm.appendChild(el('span', '', S.names[s]));
      if (s > 0) nm.appendChild(el('span', '', LEVEL_NAME[S.level]));
      c.appendChild(nm);
      const broke = S.chips[s] <= 0;
      c.appendChild(el('div', 'tot ' + (broke ? 'neg' : ''), String(S.chips[s])));
      let st = '';
      if (s > 0 && S.phase === 'arrange') st = S.aiReady ? '已擺好' : '思考中…';
      else if (shown) st = `本局 ${fmt(S.delta[s])}`;
      if (S.match && S.match.bankrupt.includes(s)) st = '破產';
      c.appendChild(el('div', 'st' + (broke ? ' neg' : ''), st || '籌碼'));
      box.appendChild(c);
    }
  }

  function renderLanes() {
    const wrap = $('lanes'); wrap.textContent = '';
    for (const lane of LANES) {
      const idxs = sortIdx(laneCards(lane.key));
      const d = el('div', 'lane' + (S.sel.size ? ' target' : ''));
      d.tabIndex = 0; d.setAttribute('role', 'button'); d.setAttribute('aria-label', `${lane.label}，放入選取的牌`);
      d.dataset.lane = lane.key;
      const head = el('div', 'lane-head');
      const left = el('span'); left.appendChild(el('b', '', lane.label)); left.appendChild(document.createTextNode(` ${idxs.length}/${lane.size}`));
      head.appendChild(left);
      head.appendChild(el('span', 'lane-name', idxs.length === lane.size ? E.laneName(E.evalLane(idxs.map((i) => S.hands[0][i]))) : ''));
      d.appendChild(head);
      const row = el('div', 'cards');
      for (const i of idxs) {
        const c = cardEl(S.hands[0][i]); c.dataset.i = i;
        if (S.sel.has(i)) c.classList.add('sel');
        row.appendChild(c);
      }
      for (let k = idxs.length; k < lane.size; k++) row.appendChild(el('span', 'slot'));
      d.appendChild(row);
      const go = () => placeSelected(lane.key);
      d.addEventListener('click', (ev) => { if (!ev.target.closest('.card')) go(); });
      d.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
      wrap.appendChild(d);
    }
    const tray = $('tray'); tray.textContent = '';
    const full = placedCount() === PLAY;
    tray.classList.toggle('discard', full);
    for (const i of sortIdx(trayCards())) {
      const c = cardEl(S.hands[0][i]); c.dataset.i = i;
      if (S.sel.has(i)) c.classList.add('sel');
      tray.appendChild(c);
    }
    $('tray-title').textContent = full
      ? `棄牌 ${trayCards().length} 張（不計分；想換牌就先「收回手牌」一張再放別張）`
      : `手牌（還沒放進牌墩的牌）：點牌可多選，也可拖曳劃選，再按「放入○墩」。擺滿 ${PLAY} 張後，剩下的 ${HAND - PLAY} 張自動棄掉。`;
    renderCombos();
    renderSelBar();
    $('btn-confirm').disabled = !canConfirm();
  }

  // ---------- 組合挑牌 ----------
  // 只列「放得進某個還有空位的牌墩」的湊法：例如只剩頭墩沒擺時（3 格、只有烏龍／一對／三條），不再推薦順子、同花、葫蘆等
  function fitsSomeLane(key, size) {
    return LANES.some((l) => l.size - laneCards(l.key).length >= size && (l.key !== 'front' || key === 'pair' || key === 'trips'));
  }
  function findCombos(key) {
    return Combos.find(S.hands[0], trayCards(), key).filter((c) => fitsSomeLane(key, c.idx.length));
  }

  function renderCombos() {
    const bar = $('combobar'); bar.textContent = '';
    const tray = trayCards();
    const row = el('div', 'combo-btns');
    row.appendChild(el('span', 'combo-title', '組合挑牌'));
    for (const T of Combos.TYPES) {
      const n = findCombos(T.key).length;
      const b = el('button', 'ghost combo' + (S.combo && S.combo.key === T.key ? ' on' : ''), T.label);
      b.type = 'button'; b.dataset.combo = T.key; b.disabled = !n;
      if (n) b.appendChild(el('small', '', String(n)));
      b.title = n ? `從手牌湊出${T.label}（共 ${n} 種湊法，再按一次換下一組）` : (Combos.find(S.hands[0], tray, T.key).length ? `${T.label}放不進還有空位的牌墩` : `手牌湊不出${T.label}`);
      b.addEventListener('click', () => comboPick(T.key));
      row.appendChild(b);
    }
    bar.appendChild(row);
    const info = el('div', 'combo-info');
    if (S.combo) info.textContent = `${S.combo.label}：${S.combo.text}（第 ${S.combo.i + 1}/${S.combo.total} 組；再按一次換下一組，由大到小，不用鬼牌的排前面）。已選好，按「放入○墩」放進去，湊成 5 張的踢腳自己補。`;
    else info.textContent = '按牌型按鈕會自動把湊得出的牌選起來（數字＝湊法數）。';
    bar.appendChild(info);
  }

  function comboPick(key) {
    if (S.phase !== 'arrange') return;
    const tray = trayCards();
    const list = findCombos(key);
    if (!list.length) { flash('手牌湊不出這個牌型，或剩下的空位放不下。'); return; }
    const sig = key + '|' + tray.join(',');
    const i = S.combo && S.combo.sig === sig ? (S.combo.i + 1) % list.length : 0;
    const T = Combos.TYPES.find((t) => t.key === key);
    S.combo = { sig, key, i, total: list.length, text: list[i].text, label: T.label };
    S.sel = new Set(list[i].idx);
    render();
  }

  // ---------- 選取列與劃選 ----------
  function renderSelBar() {
    const bar = $('selbar'); bar.textContent = '';
    const n = S.sel.size;
    bar.appendChild(el('span', 'selcount', n ? `已選 ${n} 張` : '先選牌'));
    for (const lane of LANES) {
      const inLane = new Set(laneCards(lane.key));
      const free = lane.size - inLane.size;
      const b = el('button', 'ghost', `放入${lane.label}`);
      b.type = 'button'; b.disabled = !n;
      b.title = `${lane.label}還有 ${free} 個位置`;
      b.addEventListener('click', () => placeSelected(lane.key));
      bar.appendChild(b);
    }
    const back = el('button', 'ghost', '收回手牌'); back.type = 'button';
    back.disabled = ![...S.sel].some((i) => S.loc[i] !== 'tray');
    back.addEventListener('click', returnSelected); bar.appendChild(back);
    const clr = el('button', 'ghost', '取消選取'); clr.type = 'button'; clr.disabled = !n;
    clr.addEventListener('click', () => { S.sel.clear(); S.combo = null; render(); }); bar.appendChild(clr);
  }

  // 點一下切換選取；在牌上按住拖過去可一次劃選（或劃掉）多張。起點牌決定本次是「加選」還是「取消」。
  let drag = null;
  function setCardSel(i, on) {
    S.combo = null;
    if (on) S.sel.add(i); else S.sel.delete(i);
    for (const c of document.querySelectorAll(`#panel-you .card[data-i="${i}"]`)) c.classList.toggle('sel', on);
  }
  function cardAt(x, y) { const e = document.elementFromPoint(x, y); return e && e.closest ? e.closest('#panel-you .card[data-i]') : null; }
  function initSelection() {
    const panel = $('panel-you');
    panel.addEventListener('pointerdown', (ev) => {
      if (S.phase !== 'arrange' || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      const c = ev.target.closest('.card[data-i]'); if (!c) return;
      const i = +c.dataset.i, on = !S.sel.has(i);
      drag = { on, visited: new Set([i]) };
      setCardSel(i, on);
    });
    panel.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const c = cardAt(ev.clientX, ev.clientY); if (!c) return;
      const i = +c.dataset.i;
      if (!drag.visited.has(i)) { drag.visited.add(i); setCardSel(i, drag.on); }
    });
    const end = () => { if (drag) { drag = null; render(); } };
    window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    // 鍵盤（Enter／空白鍵）：click 事件 detail === 0
    panel.addEventListener('click', (ev) => {
      const c = ev.target.closest('.card[data-i]');
      if (c && ev.detail === 0) { const i = +c.dataset.i; setCardSel(i, !S.sel.has(i)); render(); }
    });
  }

  function canConfirm() {
    if (S.phase !== 'arrange' || !S.aiReady) return false;
    if (placedCount() !== PLAY) return false;
    const v = E.valuesOf(currentArrangement());
    return !E.isFoul(v[0], v[1], v[2]);
  }

  function updateStatus() {
    const s = $('status');
    if (S.phase !== 'arrange') { s.className = 'status'; s.textContent = ''; return; }
    const placed = placedCount();
    if (placed < PLAY) { s.className = 'status'; s.textContent = `已放 ${placed}/${PLAY} 張（剩下的 ${HAND - PLAY} 張會棄掉）。` + (S.sel.size ? `已選 ${S.sel.size} 張：按上面的「放入○墩」，或直接點要放的墩。` : '點牌或用「組合挑牌」選牌，再選要放的墩。'); return; }
    const v = E.valuesOf(currentArrangement());
    if (E.frontFoul(v[0], v[1])) { s.className = 'status warn'; s.textContent = '倒水：頭墩必須比中墩小（點數相同比花色，連花色都一樣也算倒水），請調整（頭墩 < 中墩 ≤ 尾墩）。'; }
    else if (v[1] > v[2]) { s.className = 'status warn'; s.textContent = '倒水：中墩比尾墩大了，請調整（頭墩 < 中墩 ≤ 尾墩）。'; }
    else if (!S.aiReady) { s.className = 'status'; s.textContent = '等電腦擺好牌…'; }
    else { s.className = 'status ok'; s.textContent = `擺法合法，棄 ${HAND - PLAY} 張，可以攤牌。`; }
  }

  // ---------- 攤牌：逐墩出牌比較 → 結算彈窗 ----------
  function startReveal() {
    if (!canConfirm()) return;
    const mine = currentArrangement();
    mine.discard = trayCards().map((i) => S.hands[0][i]);
    S.arrs = [mine].concat(S.aiArr.slice(1));
    S.vals = S.arrs.map(E.valuesOf);
    S.sc = E.scoreValues(S.vals);
    S.step = 0; S.phase = 'stepping'; S.applied = false;
    S.sel.clear(); S.combo = null;
    $('lanes').textContent = ''; $('tray').textContent = '';
    $('panel-you').hidden = true;
    renderScoreboard(); updateStatus();
    $('btn-confirm').disabled = true;
    renderStep();
    window.scrollTo({ top: 0 });
    resultTimer = setTimeout(playStep, 500); // 稍等一下再開始自動比牌
  }

  /** 某一墩各家的名次（倒水者不排名；點數與花色都相同才並列） */
  function laneRanks(l) {
    const ok = [...S.vals.keys()].filter((s) => !S.sc.foul[s]);
    const rank = new Array(S.n).fill(0);
    for (const s of ok) rank[s] = 1 + ok.filter((o) => S.vals[o][l] > S.vals[s][l]).length;
    return rank;
  }

  function laneSection(l) {
    const lane = LANES[l], rank = laneRanks(l);
    const sec = el('div', 'rv-section');
    sec.appendChild(el('h3', '', `${lane.label}　比牌`));
    for (let s = 0; s < S.n; s++) {
      const row = el('div', 'rv-lane' + (rank[s] === 1 ? ' win' : '') + (S.sc.foul[s] ? ' foul' : ''));
      row.appendChild(el('span', 'nm', S.names[s]));
      const cs = el('div', 'cards');
      for (const c of S.arrs[s][lane.key].slice().sort((a, b) => rankOf(b) - rankOf(a))) cs.appendChild(cardEl(c, { static: true, mini: true }));
      row.appendChild(cs);
      row.appendChild(el('span', 'hn', E.laneName(S.vals[s][l])));
      const tag = el('span', 'rk');
      if (S.sc.foul[s]) { tag.textContent = '倒水'; tag.classList.add('bad'); }
      else { tag.textContent = rank[s] === 1 ? '🏆 第 1' : `第 ${rank[s]}`; }
      row.appendChild(tag);
      if (s === 0 && S.n > 1) {
        const vs = [];
        for (let j = 1; j < S.n; j++) { const r = S.sc.res[0][j][l]; vs.push(`對${S.names[j]}${r > 0 ? '勝' : r < 0 ? '負' : '平'}`); }
        row.appendChild(el('span', 'vs', vs.join('、')));
      }
      sec.appendChild(row);
    }
    return sec;
  }

  function discardSection() {
    const sec = el('div', 'rv-section');
    sec.appendChild(el('h3', '', `各家棄牌（每人 ${HAND - PLAY} 張，不計分）`));
    for (let s = 0; s < S.n; s++) {
      const row = el('div', 'rv-lane');
      row.appendChild(el('span', 'nm', S.names[s]));
      const cs = el('div', 'cards');
      for (const c of S.arrs[s].discard.slice().sort((a, b) => rankOf(b) - rankOf(a))) cs.appendChild(cardEl(c, { static: true, mini: true }));
      row.appendChild(cs);
      sec.appendChild(row);
    }
    return sec;
  }

  /** 背景的牌墩列表：已比過的墩逐一累積（比牌視窗關掉後、或按「回看牌墩」時看得到） */
  function renderStep() {
    const box = $('reveal'); box.hidden = false; box.textContent = '';
    box.appendChild(el('h2', '', `第 ${S.round} 局・逐墩比牌（${S.decks} 副牌）`));
    for (let l = 0; l < S.step; l++) box.appendChild(laneSection(l));
    if (S.step === 3) box.appendChild(discardSection());
    const act = el('div', 'rv-actions');
    if (S.step < 3) act.appendChild(el('span', 'rv-notes', '自動依序比牌中…'));
    else {
      const b = el('button', 'primary', '看本局結算'); b.type = 'button'; b.id = 'btn-open-result';
      b.addEventListener('click', openResult);
      act.appendChild(b);
    }
    box.appendChild(act);
  }

  // ---------- 自動比牌：頭墩 → 中墩 → 尾墩，每墩停 STEP_MS，畫面置中；比完自動跳出結算 ----------
  const STEP_MS = 2800;
  let resultTimer = null;
  function stopAuto() { clearTimeout(resultTimer); resultTimer = null; const d = $('dlg-compare'); if (d.open) d.close(); }

  function showCompare(l) {
    const dlg = $('dlg-compare'), body = $('cmp-body');
    body.textContent = '';
    const prog = el('div', 'cmp-prog');
    LANES.forEach((lane, i) => prog.appendChild(el('span', 'cmp-dot' + (i === l ? ' on' : i < l ? ' done' : ''), lane.label)));
    body.appendChild(prog);
    body.appendChild(el('h2', '', `第 ${S.round} 局・${LANES[l].label}比牌（${S.decks} 副牌）`));
    const sec = laneSection(l); sec.classList.add('cmp-sec');
    sec.removeChild(sec.firstChild); // 標題已在上面
    body.appendChild(sec);
    if (!dlg.open) dlg.showModal();
  }

  function playStep() {
    if (S.phase !== 'stepping') return;
    if (S.step >= 3) { stopAuto(); renderStep(); openResult(); return; }
    S.step++;
    renderStep();
    showCompare(S.step - 1);
    clearTimeout(resultTimer);
    resultTimer = setTimeout(playStep, STEP_MS + (S.step === 3 ? 400 : 0));
  }
  function skipAuto() { stopAuto(); S.step = 3; renderStep(); openResult(); }

  /** 結算只套用一次：籌碼、整場結束判定、電腦對手觀察本局公開的牌墩 */
  function applySettlement() {
    if (S.applied) return;
    S.applied = true;
    const mult = E.CHIP_MULT[S.n];
    for (let s = 0; s < S.n; s++) { S.delta[s] = S.sc.totals[s] * mult; S.chips[s] += S.delta[s]; }
    S.match = E.matchResult(S.chips);
    for (let s = 1; s < S.n; s++) { let k = 0; for (let o = 0; o < S.n; o++) if (o !== s) AI.observe(S.models[s][k++], S.vals[o]); }
    S.phase = S.match.over ? 'over' : 'settled';
    renderScoreboard();
  }

  function pairNote(j) {
    const sc = S.sc, vals = S.vals;
    const r = sc.res[0][j];
    const sym = r.map((x) => (x > 0 ? '勝' : x < 0 ? '負' : '平')).join('/');
    const notes = [];
    if (sc.foul[0] && !sc.foul[j]) notes.push('你倒水');
    if (sc.foul[j] && !sc.foul[0]) notes.push('對手倒水');
    if (sc.sweep[0][j]) notes.push('打槍');
    if (sc.sweep[j][0]) notes.push('被打槍');
    if (sc.homerun[0] && sc.sweep[0][j]) notes.push('全壘打');
    if (sc.homerun[j] && sc.sweep[j][0]) notes.push('被全壘打');
    const names = ['頭', '中', '尾'];
    for (let l = 0; l < 3; l++) {
      if (r[l] === 1 && !sc.foul[0]) { const b = E.laneBonus(l, vals[0][l]); if (b) notes.push(`${names[l]}墩${E.laneName(vals[0][l]).split(' ')[0]}+${b}`); }
      if (r[l] === -1 && !sc.foul[j]) { const b = E.laneBonus(l, vals[j][l]); if (b) notes.push(`對手${names[l]}墩${E.laneName(vals[j][l]).split(' ')[0]}−${b}`); }
    }
    return `${S.names[0]} 對 ${S.names[j]}：頭中尾 ${sym}${notes.length ? '（' + notes.join('、') + '）' : ''} → ${fmt(sc.pair[0][j])} 分＝${fmt(sc.pair[0][j] * E.CHIP_MULT[S.n])} 籌碼`;
  }

  function openResult() {
    stopAuto();
    if (S.phase !== 'stepping' && S.phase !== 'settled' && S.phase !== 'over') return;
    applySettlement();
    const dlg = $('dlg-result'), body = $('result-body'), act = $('result-actions');
    body.textContent = ''; act.textContent = '';
    if (S.match.over) appendMatchResult(body);
    body.appendChild(el('h2', '', `第 ${S.round} 局結算（${S.decks} 副牌）`));
    const tb = el('table', 'rv-table');
    const hr = el('tr'); for (const h of ['玩家', '頭', '中', '尾', '本局分數', '籌碼增減', '目前籌碼']) hr.appendChild(el('th', '', h));
    tb.appendChild(hr);
    for (let s = 0; s < S.n; s++) {
      const tr = el('tr', S.match.bankrupt.includes(s) ? 'broke' : '');
      const nm = el('td', '', S.names[s]);
      if (S.sc.foul[s]) nm.appendChild(el('span', 'badge bad', '倒水'));
      if (S.sc.homerun[s]) nm.appendChild(el('span', 'badge', '全壘打'));
      else if (S.sc.sweep[s].some(Boolean)) nm.appendChild(el('span', 'badge', '打槍'));
      tr.appendChild(nm);
      for (let l = 0; l < 3; l++) tr.appendChild(el('td', '', E.laneName(S.vals[s][l])));
      tr.appendChild(el('td', S.sc.totals[s] > 0 ? 'pos' : S.sc.totals[s] < 0 ? 'neg' : '', fmt(S.sc.totals[s])));
      tr.appendChild(el('td', S.delta[s] > 0 ? 'pos' : S.delta[s] < 0 ? 'neg' : '', fmt(S.delta[s])));
      tr.appendChild(el('td', S.chips[s] <= 0 ? 'neg' : '', String(S.chips[s])));
      tb.appendChild(tr);
    }
    body.appendChild(tb);
    const notes = el('div', 'rv-notes');
    for (let j = 1; j < S.n; j++) notes.appendChild(el('div', '', pairNote(j)));
    body.appendChild(notes);

    const review = el('button', 'ghost', '回看牌墩'); review.type = 'button'; review.addEventListener('click', () => dlg.close());
    act.appendChild(review);
    if (S.match.over) {
      const again = el('button', 'ghost', '改設定'); again.type = 'button'; again.id = 'btn-result-setup';
      again.addEventListener('click', () => { dlg.close(); backToSetup(); });
      act.appendChild(again);
      const nb = el('button', 'primary', '開啟新局'); nb.type = 'button'; nb.id = 'btn-result-new';
      nb.addEventListener('click', () => { dlg.close(); newGame(); });
      act.appendChild(nb);
    } else {
      const nb = el('button', 'primary', '繼續'); nb.type = 'button'; nb.id = 'btn-result-next';
      nb.addEventListener('click', () => { dlg.close(); nextRound(); });
      act.appendChild(nb);
    }
    if (!dlg.open) dlg.showModal();
    act.lastChild.focus();
  }

  /** 整場結束：誰是贏家、誰破產、完整名次 */
  function appendMatchResult(bar) {
    const r = S.match, you = r.bankrupt.includes(0) ? 'loser' : r.winners.includes(0) ? 'winner' : 'middle';
    const box = el('div', 'match-end');
    box.appendChild(el('h2', '', you === 'winner' ? '🏆 比賽結束：你是贏家' : you === 'loser' ? '比賽結束：你破產了' : `比賽結束：你拿第 ${r.rank[0]} 名`));
    const names = (a) => a.map((p) => S.names[p]).join('、');
    box.appendChild(el('p', '', `贏家：${names(r.winners)}${r.winners.length > 1 ? '（並列）' : ''}　破產：${names(r.bankrupt)}　（共打 ${S.round} 局）`));
    const order = [...S.chips.keys()].sort((a, b) => r.rank[a] - r.rank[b] || a - b);
    const ul = el('ol', 'rank-list');
    for (const p of order) {
      const li = el('li', r.bankrupt.includes(p) ? 'neg' : '');
      li.value = r.rank[p];
      li.textContent = `${S.names[p]}　${S.chips[p]} 籌碼（${fmt(S.chips[p] - S.start)}）${r.bankrupt.includes(p) ? '　破產' : ''}${r.winners.includes(p) ? '　🏆' : ''}`;
      ul.appendChild(li);
    }
    box.appendChild(ul);
    bar.appendChild(box);
  }

  function backToSetup() {
    stopAuto();
    S.phase = 'setup'; S.match = null;
    $('reveal').hidden = true;
    $('screen-table').hidden = true; $('screen-setup').hidden = false; $('btn-new').hidden = true; $('seed-info').textContent = '';
    window.scrollTo({ top: 0 });
  }

  // ---------- 提示 / 整理 ----------
  function hint() {
    if (S.phase !== 'arrange') return;
    const models = []; for (let k = 0; k < S.n - 1; k++) models.push(AI.makeModel());
    const a = AI.choose17('extreme', S.hands[0], { n: S.n, rng: Math.random, tables: TABLES, models });
    const pool = S.hands[0].map((c, i) => ({ c, i }));
    S.loc = new Array(HAND).fill('tray');
    for (const lane of LANES) {
      for (const c of a[lane.key]) {
        const k = pool.findIndex((x) => x.c === c); S.loc[pool[k].i] = lane.key; pool.splice(k, 1);
      }
    }
    S.sel.clear(); S.combo = null; render();
  }

  // ---------- 規則 ----------
  function buildRules() {
    $('rules-body').appendChild($('tpl-rules').content.cloneNode(true));
    $('rules-chips').textContent = `開局每人 ${E.START_CHIPS.join(' 或 ')} 籌碼（開局前選）。每局的分數乘上倍率變成籌碼增減（2 人桌每分 ${E.CHIP_MULT[2]} 籌碼、3 人桌 ${E.CHIP_MULT[3]}、4 人桌 ${E.CHIP_MULT[4]}；人越多單局輸贏越大，所以倍率越小）。任何人籌碼降到 0 或以下，比賽立刻結束：籌碼最多者為贏家（同分並列）、籌碼 ≤ 0 者破產，結算視窗會出現「開啟新局」按鈕。`;
  }

  // ---------- 事件 ----------
  function init() {
    const n = parseInt(store('tp.n'), 10), lv = store('tp.level'), st = parseInt(store('tp.start'), 10);
    if ([2, 3, 4].includes(n)) S.n = n;
    if (E.START_CHIPS.includes(st)) S.start = st;
    if (LEVEL_NAME[lv]) S.level = lv;
    refreshSetup(); buildRules();
    $('seg-players').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; S.n = parseInt(b.dataset.v, 10); store('tp.n', S.n); refreshSetup(); });
    $('seg-level').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; S.level = b.dataset.v; store('tp.level', S.level); refreshSetup(); });
    $('seg-start').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; S.start = parseInt(b.dataset.v, 10); store('tp.start', S.start); refreshSetup(); });
    $('btn-start').addEventListener('click', newGame);
    $('btn-confirm').addEventListener('click', startReveal);
    $('btn-clear').addEventListener('click', () => { if (S.phase !== 'arrange') return; S.loc = new Array(HAND).fill('tray'); S.sel.clear(); S.combo = null; render(); });
    $('btn-sort').addEventListener('click', () => { S.sortMode = S.sortMode === 'rank' ? 'suit' : 'rank'; $('btn-sort').textContent = S.sortMode === 'rank' ? '依花色整理' : '依點數整理'; render(); });
    $('btn-hint').addEventListener('click', hint);
    $('btn-rules').addEventListener('click', () => $('dlg-rules').showModal());
    $('btn-new').addEventListener('click', () => {
      if (S.phase !== 'setup' && S.phase !== 'over' && !confirm('要放棄目前的賽局，回到設定畫面嗎？（目前籌碼不保留）')) return;
      $('dlg-result').open && $('dlg-result').close();
      backToSetup();
    });
    // 結算視窗不能用 Esc 略過：一定要按「繼續」或「開啟新局」（想看牌墩請按「回看牌墩」）
    $('dlg-result').addEventListener('cancel', (e) => e.preventDefault());
    $('dlg-compare').addEventListener('cancel', (e) => { e.preventDefault(); skipAuto(); }); // Esc = 跳過動畫
    $('btn-cmp-skip').addEventListener('click', skipAuto);
    $('btn-sort').textContent = '依花色整理';
    initSelection();
  }
  document.addEventListener('DOMContentLoaded', init);

  // 供自動化測試／除錯使用
  window.__TP = { S, render, startReveal, placeSelected, comboPick, openResult };
})();
