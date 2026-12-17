// 17 張版的「超困難」對手牌墩分布表校準（sim/calibrate.js 的 17 張版，方法相同：虛擬對局）
//   差別只有一個：每位玩家的 13 張牌是「從 17 張挑出來的」（AI.pickKept，棄 4 張），每局 5 或 6 副牌（E.deal17）。
//   pickKept 很貴（約 0.14 秒／手）而且與難度、tables 無關，所以先一次算好存進 .cache/，之後每一輪只做便宜的 13 張擺法。
//   校準用的牌局（cal）與對戰檢驗用的牌局（duel）分開存；驗證用的牌局由 sim/verify17.js 另產生（互不重疊）。
// 用法：node sim/calibrate17.js [--hands 12000] [--iters 8] [--duels 1500] [--out tables17.js] [--smoke 1]
const fs = require('fs');
const path = require('path');
const { createPool } = require('./pool.js');
const L = require('./lib.js');

const argv = {};
for (let i = 2; i < process.argv.length; i += 2) argv[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const HANDS = parseInt(argv.hands || '12000', 10);   // 每個人數、每一輪取樣的手牌數
const ITERS = parseInt(argv.iters || '8', 10);
const DUELS = parseInt(argv.duels || '1500', 10);
const OUT = argv.out || 'tables17.js';
const Q = 1000;
const NS = [2, 3, 4];
const CACHE = path.join(__dirname, '..', '.cache');

/** 產生（或讀快取）count 個牌局的「每人留下的 13 張」。同一組 (kind, n, count, seed) 一律讀同一份。 */
async function keptDeals(pool, kind, n, count, seed) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, `kept17_${kind}_n${n}_c${count}_s${seed}_h${L.fileHash(['js/ai.js'])}.json`); // 檔名含 ai.js 雜湊：挑牌邏輯一改就不會讀到舊快取
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const per = Math.max(5, Math.ceil(count / (pool.size * 4)));
  const jobs = L.chunks(count, per).map(([a, b], i) => ({ n, seed: seed * 100003 + i * 9973 + a, count: b - a }));
  const res = await pool.runAll('keep17', jobs);
  const deals = [].concat(...res);
  fs.writeFileSync(f, JSON.stringify(deals));
  return deals;
}

async function sampleLanes17(pool, n, policy, hands, seed, extra) {
  const per = Math.max(200, Math.ceil(hands.length / (pool.size * 3)));
  const jobs = L.chunks(hands.length, per).map(([a, b], i) => Object.assign({ n, policy, seed: seed * 100003 + i, kept: hands.slice(a, b) }, extra));
  const res = await pool.runAll('calib', jobs);
  const out = { front: [], mid: [], back: [] };
  for (const r of res) for (const k of ['front', 'mid', 'back']) for (const v of r[k]) out[k].push(v);
  for (const k of Object.keys(out)) out[k].sort((x, y) => x - y);
  return out;
}

(async () => {
  const pool = createPool();
  const t0 = Date.now();
  const stamp = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';
  const log = { method: 'fictitious play (pooled sample average), 17-card variant: 17 deal -> pickKept -> 13-card arrangement', hands: HANDS, duels: DUELS, Q, iterations: [] };

  // 階段 A：事先挑好 13 張（校準用 + 對戰檢驗用）
  const calHands = {}, duelDeals = {};
  for (const n of NS) {
    const deals = await keptDeals(pool, 'cal', n, Math.ceil(HANDS / n), 5000 + n);
    calHands[n] = [].concat(...deals);
    duelDeals[n] = await keptDeals(pool, 'duel', n, DUELS, 6000 + n);
    console.log(`kept17 n=${n}: cal ${calHands[n].length} hands, duel ${duelDeals[n].length} deals @ ${stamp()}`);
  }

  // 階段 B：虛擬對局（第 0 輪用 hard 的分布當起點）
  const pooled = {}; for (const n of NS) pooled[n] = { front: [], mid: [], back: [] };
  let prev = null;
  for (let it = 0; it <= ITERS; it++) {
    const policy = it === 0 ? 'hard' : 'super';
    const tables = {};
    const entry = { iter: it, policy, ks: {}, duel: {} };
    for (const n of NS) {
      const lanes = await sampleLanes17(pool, n, policy, calHands[n], 1000 + it * 17 + n, { tables: prev });
      tables[n] = {};
      for (const k of ['front', 'mid', 'back']) {
        pooled[n][k].push(lanes[k]);
        const all = [].concat(...pooled[n][k]).sort((x, y) => x - y);
        tables[n][k] = L.quantiles(all, Q);
      }
      if (prev) entry.ks[n] = ['front', 'mid', 'back'].map((k) => +L.ks(tables[n][k], prev[n][k]).toFixed(4));
    }
    if (prev) {
      for (const n of NS) {
        const levels = ['super@new'].concat(new Array(n - 1).fill('super@old'));
        const r = await L.tourney(pool, n, levels, DUELS, { tableSets: { new: tables, old: prev }, keptDeals: duelDeals[n] }, { seed0: 0 });
        entry.duel[n] = { mean: +r.seats[0].mean.toFixed(4), se: +r.seats[0].se.toFixed(4), foul: r.stats.foul };
      }
    }
    log.iterations.push(entry);
    console.log(`iter ${it} (${policy}) @ ${stamp()}  ks=${JSON.stringify(entry.ks)} duel(new vs old)=${JSON.stringify(entry.duel)}`);
    prev = tables;
    if (!argv.smoke) L.saveTables(prev, { method: 'fictitious play, 17-card (pickKept)', hands: HANDS, iters: it, Q, built: new Date().toISOString().slice(0, 10) }, OUT, 'TP_TABLES17'); // 每輪都存，中斷也有可用的表
  }
  if (!argv.smoke) fs.writeFileSync(path.join(__dirname, '..', 'docs', 'calibration17_log.json'), JSON.stringify(log, null, 1));
  console.log('done. total', stamp());
  await pool.close();
})();
