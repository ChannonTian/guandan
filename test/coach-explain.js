// 教练理由的覆盖面:自对弈里,每个座位 0 的决策拿 AI 首选和「差 ≥0.45 级」的其他出法比,
// 看 explain() 说得出理由的比例、各类理由的分布,抽几条样例。用法:node test/coach-explain.js [整场数=1] [种子=11]
import { Game, Phase } from "../src/game.js";
import { loadQNet } from "../src/net.js";
import { explain } from "../web/coach.js";
const N = +(process.argv[2] || 1), S0 = +(process.argv[3] || 11);
const net = await loadQNet(new URL("../models/rl-v1.16.1", import.meta.url).pathname);
let tot = 0, none = 0, err = 0;
const kinds = {}, samples = [];
for (let m = 0; m < N; m++) {
  const g = new Game(S0 + m);
  while (g.phase !== Phase.MatchOver) {
    if (g.phase === Phase.RoundOver) { g.nextRound(); continue; }
    const { moves, q } = net.evaluate(g);
    let bi = 0; for (let i = 1; i < q.length; i++) if (q[i] > q[bi]) bi = i;
    if (g.current === 0 && g.phase === Phase.Play && moves.length > 1) {
      const s = { hand: g.hands[0].slice(), level: g.level, lastMove: g.lastMove, lastPlayer: g.lastPlayer, leading: g.isLeading(), counts: g.hands.map((h) => h.reduce((a, b) => a + b, 0)), me: 0 };
      // 每步最多抽 3 个「明显差」的出法
      const alts = moves.map((mv, i) => ({ mv, d: (q[bi] - q[i]) * 3 })).filter((x) => x.d >= 0.45).slice(0, 3);
      for (const a of alts) {
        tot++;
        let r;
        try { r = explain(s, a.mv, moves[bi]); } catch (e) { err++; console.error(e); continue; }
        if (!r.length) none++;
        for (const x of r) { const k = x.slice(0, 8); kinds[k] = (kinds[k] || 0) + 1; }
        if (samples.length < 14 && Math.random() < 0.06) samples.push(`你 ${a.mv.describe(g.level)} / AI ${moves[bi].describe(g.level)} (差 ${a.d.toFixed(1)} 级)\n    ${r.join(" ") || "(说不清)"}`);
      }
    }
    g.apply(moves[bi]);
  }
}
console.log(`对比 ${tot} 次,说得出理由 ${tot - none}(${((1 - none / tot) * 100).toFixed(0)}%),说不清 ${none},报错 ${err}`);
console.log(Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v}  ${k}…`).join("\n"));
console.log("\n样例:\n" + samples.join("\n"));
process.exit(err ? 1 : 0);
