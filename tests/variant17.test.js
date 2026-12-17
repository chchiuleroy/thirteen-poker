// 17 張變體：每人 17 張擺 13 張棄 4 張、每局 5 或 6 副牌、組合挑牌
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../js/engine.js');
const AI = require('../js/ai.js');
const Combos = require('../js/combos.js');
const tables = require('../js/tables17.js');

const J = E.JOKER;
const C = (r, s) => (r - 2) * 4 + s;
const all = (h) => h.map((_, i) => i);

test('deal17：不論 2/3/4 人都是 5 或 6 副牌，每人 17 張，牌都來自牌堆，兩種副數都會出現', () => {
  const rng = E.mulberry32(17);
  const seen = new Set();
  for (let t = 0; t < 200; t++) {
    const n = 2 + (t % 3);
    const d = E.deal17(n, rng);
    assert.ok(d.decks === 5 || d.decks === 6);
    seen.add(d.decks);
    assert.equal(d.hands.length, n);
    const used = {};
    for (const h of d.hands) { assert.equal(h.length, 17); for (const c of h) used[c] = (used[c] || 0) + 1; }
    for (const c of Object.keys(used)) assert.ok(used[c] <= (Number(c) === J ? 2 * d.decks : d.decks), `牌 ${c} 超過牌堆張數`);
  }
  assert.deepEqual([...seen].sort(), [5, 6]);
});

test('deal17：同一個種子發出同一手牌（可重現）', () => {
  const a = E.deal17(3, E.mulberry32(99)), b = E.deal17(3, E.mulberry32(99));
  assert.deepEqual(a, b);
});

// ---- 組合挑牌 ----
// 獨立檢查：把候選牌丟進引擎評價，確認真的是該牌型（只檢查 5 張的牌型；2/3/4 張的用點數計數檢查）
function checkCandidate(key, cards, idx) {
  const cs = idx.map((i) => cards[i]);
  assert.equal(new Set(idx).size, idx.length, '同一張牌被選兩次');
  const nat = cs.filter((c) => c !== J), jk = cs.length - nat.length;
  const cnt = {}; for (const c of nat) cnt[(c >> 2) + 2] = (cnt[(c >> 2) + 2] || 0) + 1;
  const maxc = Math.max(0, ...Object.values(cnt));
  switch (key) {
    case 'pair': assert.equal(cs.length, 2); assert.ok(maxc + jk >= 2 && maxc <= 2); break;
    case 'trips': assert.equal(cs.length, 3); assert.ok(maxc + jk >= 3 && maxc <= 3); break;
    case 'quad': assert.equal(cs.length, 4); assert.ok(maxc + jk >= 4 && maxc <= 4); break;
    case 'twopair': assert.equal(cs.length, 4); assert.deepEqual(Object.values(cnt).sort(), [2, 2]); break;
    case 'five': assert.equal(E.catOf(E.eval5(cs)), E.CAT.FIVE); break;
    case 'sflush': assert.equal(E.catOf(E.eval5(cs)), E.CAT.STRAIGHT_FLUSH); break;
    case 'full': assert.equal(E.catOf(E.eval5(cs)), E.CAT.FULL_HOUSE); break;
    case 'straight': assert.ok([E.CAT.STRAIGHT, E.CAT.STRAIGHT_FLUSH].includes(E.catOf(E.eval5(cs)))); break;
    case 'flush': assert.ok([E.CAT.FLUSH, E.CAT.STRAIGHT_FLUSH].includes(E.catOf(E.eval5(cs)))); break;
    default: assert.fail('未知牌型 ' + key);
  }
}

test('組合挑牌：給定手牌，各牌型的第一組與最後一組都是真的該牌型', () => {
  const hand = [C(14, 3), C(14, 2), C(13, 3), C(13, 2), C(13, 0), C(12, 3), C(11, 3), C(10, 3), C(9, 3), C(8, 1), C(8, 0), C(8, 2), C(2, 0), J, J, C(5, 1), C(7, 0)];
  for (const T of Combos.TYPES) {
    const list = Combos.find(hand, all(hand), T.key);
    assert.ok(list.length > 0, `${T.label} 應該湊得出來`);
    for (const c of [list[0], list[list.length - 1]]) checkCandidate(T.key, hand, c.idx);
  }
  // 同花順：♠ A K Q J 10 9（手上有）→ 最大的是 A 高
  const sf = Combos.find(hand, all(hand), 'sflush')[0];
  assert.equal(sf.jokers, 0);
  assert.equal(E.laneName(E.eval5(sf.idx.map((i) => hand[i]))), '同花順 A高');
});

test('組合挑牌：只用「未放進牌墩」的牌；湊不出的牌型回傳空陣列', () => {
  const hand = [C(14, 3), C(13, 2), C(9, 0), C(5, 1), C(2, 3)];
  for (const key of ['pair', 'twopair', 'trips', 'quad', 'full', 'flush', 'straight', 'sflush', 'five']) assert.equal(Combos.find(hand, all(hand), key).length, 0, key);
  const hand2 = [C(14, 3), C(14, 2), C(9, 0)];
  assert.equal(Combos.find(hand2, [0, 2], 'pair').length, 0);        // 把一張 A 排除後湊不出一對
  assert.equal(Combos.find(hand2, [0, 1, 2], 'pair').length > 0, true);
  for (const c of Combos.find(hand2, [0, 2], 'pair')) for (const i of c.idx) assert.ok([0, 2].includes(i));
});

test('組合挑牌：隨機手牌（含多副牌與鬼牌）候選都合格、且不漏掉暴力窮舉找得到的 5 張牌型', () => {
  const rng = E.mulberry32(404);
  const comb5 = (n) => { const o = []; for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) o.push([a, b, c, d, e]); return o; };
  const subsets = comb5(17);
  const target = { full: [E.CAT.FULL_HOUSE], straight: [E.CAT.STRAIGHT], flush: [E.CAT.FLUSH], sflush: [E.CAT.STRAIGHT_FLUSH], five: [E.CAT.FIVE] };
  for (let t = 0; t < 120; t++) {
    const hand = E.deal17(2 + (t % 3), rng).hands[0];
    for (const T of Combos.TYPES) {
      const list = Combos.find(hand, all(hand), T.key);
      for (const c of list) checkCandidate(T.key, hand, c.idx);
      const sigs = list.map((c) => c.idx.map((i) => hand[i]).sort((a, b) => a - b).join(','));
      assert.equal(new Set(sigs).size, sigs.length, '候選有重複牌面');
      if (target[T.key]) {
        const exists = subsets.some((s) => target[T.key].includes(E.catOf(E.eval5(s.map((i) => hand[i])))));
        if (exists) assert.ok(list.length > 0, `${T.label} 暴力窮舉找得到但組合挑牌沒有`);
      }
    }
  }
});

test('組合挑牌：不用鬼牌的湊法排在用鬼牌的前面', () => {
  const hand = [C(9, 3), C(9, 2), C(4, 0), C(4, 1), J, C(14, 0)];
  const list = Combos.find(hand, all(hand), 'pair');
  assert.equal(list[0].jokers, 0);
  const firstJ = list.findIndex((c) => c.jokers > 0);
  assert.ok(firstJ > 0);
  for (let i = firstJ; i < list.length; i++) assert.ok(list[i].jokers > 0);
});

// ---- AI：17 選 13 ----
test('choose17：各難度都是 13 張擺好、棄 4 張、牌一張不多不少、不倒水', () => {
  const rng = E.mulberry32(5);
  for (const level of ['hard', 'super', 'extreme']) {
    for (let t = 0; t < 15; t++) {
      const n = 2 + (t % 3);
      const hand = E.deal17(n, rng).hands[0];
      const models = []; for (let o = 0; o < n - 1; o++) models.push(AI.makeModel());
      const a = AI.choose17(level, hand, { n, rng, tables, models });
      assert.equal(a.front.length, 3); assert.equal(a.mid.length, 5); assert.equal(a.back.length, 5); assert.equal(a.discard.length, 4);
      assert.deepEqual([...a.front, ...a.mid, ...a.back, ...a.discard].sort((x, y) => x - y), hand.slice().sort((x, y) => x - y));
      assert.ok(!E.isFoul(...E.valuesOf(a)), '不應倒水');
    }
  }
});

test('pickKept：明顯有用的牌（四張 A、鬼牌）不會被丟掉', () => {
  // 手上有一個五條 + 一個同花順底 + 一堆雜牌：好的棄牌不該丟掉五條的牌
  const hand = [C(14, 0), C(14, 1), C(14, 2), C(14, 3), J, C(13, 0), C(12, 0), C(11, 0), C(10, 0), C(9, 0), C(2, 1), C(3, 2), C(4, 3), C(6, 1), C(7, 2), C(8, 3), C(5, 1)];
  const { kept, discard } = AI.pickKept(hand, {});
  assert.equal(kept.length, 13);
  assert.equal(discard.length, 4);
  assert.ok(!discard.includes(J), '不應丟鬼牌');
  for (const c of [C(14, 0), C(14, 1), C(14, 2), C(14, 3)]) assert.ok(kept.includes(c), '不應丟 A');
});

test('17 張版校準表：2/3/4 人各三墩、每墩 1000 個分位點、由小到大，且比 13 張版的表整體偏強', () => {
  const t13 = require('../js/tables.js');
  for (const n of [2, 3, 4]) {
    for (const k of ['front', 'mid', 'back']) {
      const a = tables[n][k];
      assert.equal(a.length, 1000);
      for (let i = 1; i < a.length; i++) assert.ok(a[i] >= a[i - 1], `${n} 人 ${k} 未排序`);
      // 17 選 13 的牌墩牌力中位數不應低於直接發 13 張（挑牌只會變強；若不是代表校準或挑牌壞了）
      assert.ok(a[500] >= t13[n][k][500], `${n} 人 ${k} 中位數反而比 13 張版低`);
    }
  }
});
