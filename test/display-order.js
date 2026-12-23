// 摆牌顺序只管显示:每种合法出法摆出来的牌和原来是同一堆,顺子类逐张按点数、三带二先三后二。
import { Game, Phase } from "../src/game.js";
import { Kind } from "../src/moves.js";
import { rankOf, wildType } from "../src/cards.js";
import { displayOrder } from "../web/coach.js";
let n = 0, wild = 0, bad = 0;
const seq = (p) => (p + 12) % 13;
for (let seed = 1; seed <= 40; seed++) {
  const g = new Game(seed);
  for (let k = 0; k < 60 && g.phase === Phase.Play; k++) {
    const ms = g.legalMoves();
    for (const m of ms) {
      const o = displayOrder(m, g.level), wt = wildType(g.level);
      n++;
      let ok = [...o].sort((a, b) => a - b).join() === [...m.cards].sort((a, b) => a - b).join();
      const per = m.kind === Kind.Straight || m.kind === Kind.StraightFlush ? 1 : m.kind === Kind.Tube ? 2 : m.kind === Kind.Plate ? 3 : 0;
      if (per) o.forEach((c, i) => { if (c !== wt && rankOf(c) !== seq(m.key + Math.floor(i / per))) ok = false; });
      if (m.kind === Kind.FullHouse) { const a = o.slice(0, 3).filter((c) => c !== wt).map(rankOf), b = o.slice(3).filter((c) => c !== wt).map(rankOf); if (new Set(a).size > 1 || new Set(b).size > 1) ok = false; }
      if (o.includes(wt)) wild++;
      if (!ok) { bad++; if (bad < 5) console.log("不对:", m.describe(g.level), m.cards, o); }
    }
    g.apply(ms[(seed * 7 + k * 13) % ms.length]);
  }
}
console.log(`${bad ? "FAIL" : "OK"} ${n} 种出法(含逢人配 ${wild}),摆错 ${bad}`);
process.exit(bad ? 1 : 0);
