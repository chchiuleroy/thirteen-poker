// 17 張版：最終表是不是「自己打法誘導出的分布」的檢查（小o 審查建議）。
// 用沒參與校準的新牌局（chips17 用的 hard 自我對弈牌局，4000 副/人數），讓 super@最終表 擺牌，
// 取得各墩牌力值分布，與最終表本身比 KS 距離。
// 對照基準：「同樣 N 筆樣本取自真分布」時 KS 的期望值約 0.87/sqrt(N)（Kolmogorov 分布均值）。
// 用法：node sim/fixedpoint17.js
const fs = require('fs');
const path = require('path');
const { createPool } = require('./pool.js');
const L = require('./lib.js');
const T17 = require('../js/tables17.js');
const CACHE = path.join(__dirname, '..', '.cache');

(async () => {
  const pool = createPool();
  const h = L.fileHash(['js/ai.js']);
  const out = [];
  for (const n of [2, 3, 4]) {
    const f = path.join(CACHE, `kept17_chip_n${n}_c4000_s${9000 + n}_h${h}.json`);
    const hands = [].concat(...JSON.parse(fs.readFileSync(f, 'utf8')));
    const per = Math.max(200, Math.ceil(hands.length / (pool.size * 3)));
    const jobs = L.chunks(hands.length, per).map(([a, b], i) => ({ n, policy: 'super', seed: 1 + i, kept: hands.slice(a, b), tables: T17 }));
    const res = await pool.runAll('calib', jobs);
    const lanes = { front: [], mid: [], back: [] };
    for (const r of res) for (const k of Object.keys(lanes)) for (const v of r[k]) lanes[k].push(v);
    const row = { n, hands: hands.length, ks: {}, noise: +(0.87 / Math.sqrt(hands.length)).toFixed(4) };
    for (const k of Object.keys(lanes)) { lanes[k].sort((x, y) => x - y); row.ks[k] = +L.ks(lanes[k], T17[n][k]).toFixed(4); }
    // 實質影響檢查：把「新牌局上 super@最終表 的實際分布」當成另一張表（更貼近自身分布），
    // 與最終表在獨立驗證牌局（verify17 用的那批）上對打；差距在誤差內 → 這點殘差對打法沒有可見影響
    const fresh = {}; for (const k of Object.keys(lanes)) fresh[k] = L.quantiles(lanes[k], 1000);
    const tf = path.join(CACHE, `kept17_test_n${n}_c1500_s${8000 + n}_h${h}.json`);
    const deals = JSON.parse(fs.readFileSync(tf, 'utf8'));
    const tabs = { new: T17, old: Object.assign({}, T17, { [n]: fresh }) };
    const levels = ['super@new'].concat(new Array(n - 1).fill('super@old'));
    const r = await L.tourney(pool, n, levels, deals.length, { tableSets: tabs, keptDeals: deals }, { seed0: 0 });
    row.duel_final_vs_fresh = { mean: +r.seats[0].mean.toFixed(4), ci95: +(1.96 * r.seats[0].se).toFixed(4), foul: r.stats.foul, deals: r.deals };
    out.push(row); console.log(JSON.stringify(row));
  }
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'fixedpoint17_result.json'), JSON.stringify(out, null, 1));
  await pool.close();
})();
