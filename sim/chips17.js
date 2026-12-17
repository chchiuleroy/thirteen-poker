// 17 張版的籌碼賽局長度：同強度玩家自我對弈取得「每局各座位得分」，再重抽（隨機循環旋轉座位）模擬整場直到有人 ≤ 0。
// 與 docs/SCORING.md 同一套做法，只是牌局改成 17 選 13（AI.pickKept）＋ 17 張版校準表。
// 用法：node sim/chips17.js [--rounds 4000] [--xrounds 1500] [--sessions 4000]
const fs = require('fs');
const path = require('path');
const { createPool } = require('./pool.js');
const L = require('./lib.js');
const E = require('../js/engine.js');
const T17 = require('../js/tables17.js');

const argv = {};
for (let i = 2; i < process.argv.length; i += 2) argv[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const ROUNDS = parseInt(argv.rounds || '4000', 10);   // hard 的局數
const XROUNDS = parseInt(argv.xrounds || '1500', 10); // extreme 的局數
const SESSIONS = parseInt(argv.sessions || '4000', 10);
const CAP = 3000;
// 候選倍率：現行（13 張版校準）與依「倍率×每局標準差不變」換算的值（hard 的每局標準差 17 張版約為 13 張版的 1.3–1.4 倍）
const CANDS = { 2: [15, 12, 11, 10], 3: [6, 5, 4], 4: [5, 4, 3] };
const CACHE = path.join(__dirname, '..', '.cache');

async function keptDeals(pool, n, count, seed) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, `kept17_chip_n${n}_c${count}_s${seed}_h${L.fileHash(['js/ai.js'])}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const per = Math.max(5, Math.ceil(count / (pool.size * 4)));
  const jobs = L.chunks(count, per).map(([a, b], i) => ({ n, seed: seed * 100003 + i * 9973 + a, count: b - a }));
  const deals = [].concat(...(await pool.runAll('keep17', jobs)));
  fs.writeFileSync(f, JSON.stringify(deals));
  return deals;
}

function mulberry(seed) { return E.mulberry32(seed); }
function simulate(scores, n, mult, start, rng) {
  const chips = new Array(n).fill(start);
  for (let r = 1; r <= CAP; r++) {
    const row = scores[Math.floor(rng() * scores.length)];
    const rot = Math.floor(rng() * n); // 逐局隨機循環旋轉座位（小o 審查指出原本整場只抽一次，改成逐局）
    let dead = false;
    for (let s = 0; s < n; s++) { chips[s] += row[(s + rot) % n] * mult; if (chips[s] <= 0) dead = true; }
    if (dead) return r;
  }
  return CAP;
}
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];

(async () => {
  const pool = createPool();
  const t0 = Date.now();
  const res = { built: new Date().toISOString().slice(0, 10), rounds: ROUNDS, xrounds: XROUNDS, sessions: SESSIONS, std: {}, table: [] };
  for (const level of ['hard', 'extreme']) {
    const R = level === 'hard' ? ROUNDS : XROUNDS;
    for (const n of [2, 3, 4]) {
      const deals = await keptDeals(pool, n, R, 9000 + n);
      // 分段平行：extreme 每 40 局重置模型，所以每段長度取 40 的倍數
      const seg = Math.ceil(R / (pool.size * 2) / 40) * 40;
      const sf = path.join(CACHE, `chips17_scores_${level}_n${n}_r${R}_h${L.fileHash(['js/ai.js', 'js/tables17.js', 'sim/worker.js'])}.json`); // 得分取決於挑牌、擺法、表與模擬程式
      let scores;
      if (fs.existsSync(sf)) scores = JSON.parse(fs.readFileSync(sf, 'utf8'));
      else {
      const jobs = L.chunks(R, seg).map(([a, b], i) => ({ n, level, seed: 31 + i, tables: T17, keptDeals: deals.slice(a, b), resetEvery: 40 }));
      scores = [].concat(...(await pool.runAll('rounds17', jobs)));
      fs.writeFileSync(sf, JSON.stringify(scores));
      }
      const flat = [].concat(...scores);
      const mean = flat.reduce((x, y) => x + y, 0) / flat.length;
      const sd = Math.sqrt(flat.reduce((x, y) => x + (y - mean) ** 2, 0) / flat.length);
      res.std[`${level}_${n}`] = +sd.toFixed(2);
      for (const mult of CANDS[n]) for (const start of E.START_CHIPS) {
        const rng = mulberry(777 + n);
        const lens = []; for (let i = 0; i < SESSIONS; i++) lens.push(simulate(scores, n, mult, start, rng));
        lens.sort((x, y) => x - y);
        res.table.push({ level, n, start, mult, median: q(lens, 0.5), p10: q(lens, 0.1), p90: q(lens, 0.9), capped: lens.filter((x) => x >= CAP).length });
      }
      console.log(`${level} n=${n} rounds=${scores.length} sd/round=${sd.toFixed(2)} @ ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
  console.log(JSON.stringify(res.table));
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'chips17_result.json'), JSON.stringify(res, null, 1));
  await pool.close();
})();
