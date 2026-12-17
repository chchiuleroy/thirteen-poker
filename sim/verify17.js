// 17 張版 AI 強度驗證：用「校準時沒用過」的牌局（獨立種子），duplicate 對戰（每個座位輪流打同一批牌，扣掉運氣）
// 用法：node sim/verify17.js [--deals 1500] [--out docs/tournament17_result.json]
// 每個人數一組：[座位 0 的策略 vs 其餘座位的策略]。回傳座位 0 每手平均得分 ± 1.96×標準誤、倒水次數。
const fs = require('fs');
const path = require('path');
const { createPool } = require('./pool.js');
const L = require('./lib.js');

const argv = {};
for (let i = 2; i < process.argv.length; i += 2) argv[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const DEALS = parseInt(argv.deals || '1500', 10);
const OUT = argv.out || path.join(__dirname, '..', 'docs', 'tournament17_result.json');
const CACHE = path.join(__dirname, '..', '.cache');
const T17 = require('../js/tables17.js');
const T13 = require('../js/tables.js');
// 衝三 +1 時校準的 17 張表（2026-12-17 改 +3 前的版本，備份在 .cache/）；有這個檔才多比一組「新表 vs 舊加分下校準的表」
const PREV_F = path.join(CACHE, 'tables17_bonus1.js');
const TPREV = fs.existsSync(PREV_F) ? require(PREV_F) : null;

async function keptDeals(pool, n, count, seed) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, `kept17_test_n${n}_c${count}_s${seed}_h${L.fileHash(['js/ai.js'])}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const per = Math.max(5, Math.ceil(count / (pool.size * 4)));
  const jobs = L.chunks(count, per).map(([a, b], i) => ({ n, seed: seed * 100003 + i * 9973 + a, count: b - a }));
  const deals = [].concat(...(await pool.runAll('keep17', jobs)));
  fs.writeFileSync(f, JSON.stringify(deals));
  return deals;
}

// [名稱, 座位 0 策略, 其餘座位策略]；'@new' = 17 張校準表，'@old' = 原本 13 張校準表，'@prev' = 衝三 +1 時校準的 17 張表
const MATCHUPS = [
  ['超困難（17 張表）vs 超困難（舊 13 張表）', 'super@new', 'super@old'],
  ...(TPREV ? [['超困難（新 17 張表，衝三 +3 校準）vs 超困難（衝三 +1 校準的 17 張表）', 'super@new', 'super@prev']] : []),
  ['極限第一局（17 張表）vs 超困難（17 張表）', 'extreme@new', 'super@new'],
  ['超困難（17 張表）vs 困難', 'super@new', 'hard'],
  ['困難 vs 貪心（基準）', 'hard', 'greedy'],
  ['超困難（17 張表）vs 貪心（基準）', 'super@new', 'greedy'],
];

(async () => {
  const pool = createPool();
  const t0 = Date.now();
  const out = { deals: DEALS, built: new Date().toISOString().slice(0, 10), results: [] };
  const lines = [];
  for (const n of [2, 3, 4]) {
    const deals = await keptDeals(pool, n, DEALS, 8000 + n);
    for (const [name, a, b] of MATCHUPS) {
      const levels = [a].concat(new Array(n - 1).fill(b));
      const r = await L.tourney(pool, n, levels, DEALS, { tableSets: { new: T17, old: T13, prev: TPREV }, keptDeals: deals }, { seed0: 0 });
      const s = r.seats[0];
      const row = { n, matchup: name, mean: +s.mean.toFixed(4), ci95: +(1.96 * s.se).toFixed(4), foul: r.stats.foul, deals: r.deals };
      out.results.push(row);
      const line = `${n} 人 | ${name} | ${row.mean >= 0 ? '+' : ''}${row.mean.toFixed(3)} ±${row.ci95.toFixed(3)} | 倒水 ${row.foul} | ${r.deals} 副`;
      lines.push(line); console.log(line + `  @ ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  fs.writeFileSync(OUT.replace(/\.json$/, '_output.txt'), lines.join('\n') + '\n');
  await pool.close();
})();
