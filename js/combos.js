/* 組合挑牌：從還沒放進牌墩的牌裡，找出「一對／兩對／順子／三條／葫蘆／鐵支／同花／同花順／五條」的所有湊法。
 * 只回傳「核心牌」（例如一對只有 2 張，兩對 4 張），湊成 5 張墩的踢腳由玩家自己補。
 * 鬼牌可當任意牌；不用鬼牌的湊法排在前面，同一組內由大到小。瀏覽器與 Node 共用。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.TPCombos = factory(root.TPEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';
  const JOKER = E.JOKER;

  // 順序照使用者列的順序（不是牌型大小順序）
  const TYPES = [
    { key: 'pair', label: '一對', size: 2 },
    { key: 'twopair', label: '兩對', size: 4 },
    { key: 'straight', label: '順子', size: 5 },
    { key: 'trips', label: '三條', size: 3 },
    { key: 'full', label: '葫蘆', size: 5 },
    { key: 'quad', label: '鐵支', size: 4 },
    { key: 'flush', label: '同花', size: 5 },
    { key: 'sflush', label: '同花順', size: 5 },
    { key: 'five', label: '五條', size: 5 },
  ];

  const rankOf = (c) => (c >> 2) + 2;
  const suitOf = (c) => c & 3;

  /** cards：整手牌（編碼）；idxs：可用牌的位置 */
  function prepare(cards, idxs) {
    const byRank = []; for (let r = 0; r <= 14; r++) byRank.push([]);
    const bySuit = [[], [], [], []];
    const jokers = [];
    for (const i of idxs) {
      const c = cards[i];
      if (c === JOKER) jokers.push(i);
      else { byRank[rankOf(c)].push(i); bySuit[suitOf(c)].push(i); }
    }
    for (let r = 2; r <= 14; r++) byRank[r].sort((a, b) => suitOf(cards[b]) - suitOf(cards[a]) || a - b); // 同點數花色大的先用
    for (let s = 0; s < 4; s++) bySuit[s].sort((a, b) => rankOf(cards[b]) - rankOf(cards[a]) || a - b);
    return { cards, byRank, bySuit, jokers };
  }

  function ofKind(p, k) {
    const out = [];
    for (let r = 14; r >= 2; r--) {
      const nat = p.byRank[r];
      if (!nat.length && !(r === 14 && p.jokers.length >= k)) continue; // 全鬼牌的湊法只在 A 位置出現一次
      const t = Math.min(nat.length, k), j = k - t;
      if (j > p.jokers.length) continue;
      out.push({ idx: nat.slice(0, t).concat(p.jokers.slice(0, j)), key: [r], jokers: j });
    }
    return out;
  }

  function twoPair(p) {
    const rs = []; for (let r = 14; r >= 2; r--) if (p.byRank[r].length >= 2) rs.push(r);
    const out = [];
    for (let a = 0; a < rs.length; a++) for (let b = a + 1; b < rs.length; b++)
      out.push({ idx: p.byRank[rs[a]].slice(0, 2).concat(p.byRank[rs[b]].slice(0, 2)), key: [rs[a], rs[b]], jokers: 0 });
    return out;
  }

  function fullHouse(p) {
    const out = [];
    for (let T = 14; T >= 2; T--) {
      if (!p.byRank[T].length) continue;
      for (let P = 14; P >= 2; P--) {
        if (P === T || !p.byRank[P].length) continue;
        const t = Math.min(p.byRank[T].length, 3), q = Math.min(p.byRank[P].length, 2);
        const j = (3 - t) + (2 - q);
        if (j > p.jokers.length) continue;
        out.push({ idx: p.byRank[T].slice(0, t).concat(p.byRank[P].slice(0, q), p.jokers.slice(0, j)), key: [T, P], jokers: j });
      }
    }
    return out;
  }

  const WINDOW = (t) => (t === 5 ? [5, 4, 3, 2, 14] : [t, t - 1, t - 2, t - 3, t - 4]);

  function straight(p) {
    const out = [];
    for (let t = 14; t >= 5; t--) {
      const idx = []; let j = 0, ok = true;
      for (const r of WINDOW(t)) { if (p.byRank[r].length) idx.push(p.byRank[r][0]); else j++; }
      if (j > p.jokers.length) ok = false;
      if (ok && j < 5) out.push({ idx: idx.concat(p.jokers.slice(0, j)), key: [t], jokers: j });
    }
    return out;
  }

  function flush(p) {
    const out = [];
    for (let s = 3; s >= 0; s--) {
      const L = p.bySuit[s];
      // 不用鬼牌：每一個連續的 5 張視窗（由大到小）
      for (let a = 0; a + 5 <= L.length; a++) out.push({ idx: L.slice(a, a + 5), key: L.slice(a, a + 5).map((i) => rankOf(p.cards[i])).concat([s]), jokers: 0 });
      // 用鬼牌：最大的 (5-m) 張同花 + m 張鬼牌
      for (let m = Math.max(1, 5 - L.length); m <= Math.min(p.jokers.length, 4); m++) {
        if (L.length < 5 - m || 5 - m < 1) continue;
        const head = L.slice(0, 5 - m);
        out.push({ idx: head.concat(p.jokers.slice(0, m)), key: head.map((i) => rankOf(p.cards[i])).concat([s]), jokers: m });
      }
    }
    return out;
  }

  function straightFlush(p) {
    const out = [];
    for (let s = 3; s >= 0; s--) {
      const byR = {};
      for (const i of p.bySuit[s]) { const r = rankOf(p.cards[i]); if (byR[r] === undefined) byR[r] = i; }
      for (let t = 14; t >= 5; t--) {
        const idx = []; let j = 0;
        for (const r of WINDOW(t)) { if (byR[r] !== undefined) idx.push(byR[r]); else j++; }
        if (j > p.jokers.length || j >= 5) continue;
        out.push({ idx: idx.concat(p.jokers.slice(0, j)), key: [t, s], jokers: j });
      }
    }
    return out;
  }

  const BUILD = {
    pair: (p) => ofKind(p, 2), twopair: twoPair, straight, trips: (p) => ofKind(p, 3), full: fullHouse,
    quad: (p) => ofKind(p, 4), flush, sflush: straightFlush, five: (p) => ofKind(p, 5),
  };

  const ALLOWED = {
    full: [E.CAT.FULL_HOUSE], straight: [E.CAT.STRAIGHT, E.CAT.STRAIGHT_FLUSH],
    flush: [E.CAT.FLUSH, E.CAT.STRAIGHT_FLUSH], sflush: [E.CAT.STRAIGHT_FLUSH], five: [E.CAT.FIVE],
  };

  function cmpKey(a, b) { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (b[i] || 0) - (a[i] || 0); if (d) return d; } return 0; }

  /** 回傳 [{ idx: [位置…], jokers, text }…]，不用鬼牌的在前、由大到小；相同牌面的重複湊法會合併 */
  function find(cards, idxs, key) {
    const p = prepare(cards, idxs);
    let list = BUILD[key](p);
    // 用鬼牌湊時，引擎可能把這 5 張評成更大的牌型（例如「三條＋一張＋鬼牌」其實是鐵支），不能算成這個牌型的湊法，濾掉
    const ok = ALLOWED[key];
    if (ok) list = list.filter((c) => ok.includes(E.catOf(E.eval5(c.idx.map((i) => cards[i])))));
    list.sort((a, b) => a.jokers - b.jokers || cmpKey(a.key, b.key));
    const seen = new Set(), out = [];
    for (const c of list) {
      const sig = c.idx.map((i) => cards[i]).sort((x, y) => x - y).join(',');
      if (seen.has(sig)) continue;
      seen.add(sig);
      const rk = (i) => (cards[i] === JOKER ? 0 : rankOf(cards[i]));
      const text = c.idx.slice().sort((x, y) => rk(y) - rk(x) || suitOf(cards[y]) - suitOf(cards[x]))
        .map((i) => E.cardLabel(cards[i])).join(' ');
      out.push({ idx: c.idx, jokers: c.jokers, text });
    }
    return out;
  }

  return { TYPES, find };
});
