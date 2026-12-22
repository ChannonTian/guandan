// 量网络 Q 值的尺度:自对弈里每步「最好 - 第二」「最好 - 中位」「最好 - 最差」的分布,给教练定「失误」门槛用。
// 用法:node tools/q-gaps.js [整场数=1] [种子起点=1]
import { Game, Phase } from "../src/game.js";
import { loadQNet } from "../src/net.js";
const N = +(process.argv[2] || 1), S0 = +(process.argv[3] || 1);
const net = await loadQNet(new URL("../models/rl-v1.16.1", import.meta.url).pathname);
const gaps = { second: [], median: [], worst: [], best: [] };
for (let m = 0; m < N; m++) {
  const g = new Game(S0 + m);
  while (g.phase !== Phase.MatchOver) {
    if (g.phase === Phase.RoundOver) { g.nextRound(); continue; }
    const { moves, q } = net.evaluate(g);
    if (moves.length > 1) {
      const s = [...q].sort((a, b) => b - a);
      gaps.best.push(s[0]);
      gaps.second.push(s[0] - s[1]);
      gaps.median.push(s[0] - s[s.length >> 1]);
      gaps.worst.push(s[0] - s[s.length - 1]);
    }
    let bi = 0; for (let i = 1; i < q.length; i++) if (q[i] > q[bi]) bi = i;
    g.apply(moves[bi]);
  }
}
const pct = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3); };
for (const [k, v] of Object.entries(gaps)) console.log(k.padEnd(7), "n", v.length, "p10", pct(v, .1), "p25", pct(v, .25), "p50", pct(v, .5), "p75", pct(v, .75), "p90", pct(v, .9));
