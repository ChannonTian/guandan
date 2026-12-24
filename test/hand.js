// 理牌 / 竖排的正确性:组不抢牌、同花顺真是同花顺、不拆炸弹;竖排不丢牌、排得进框、点得到。
import { Game } from "../src/game.js";
import { Kind, classify } from "../src/moves.js";
import { rankOf, wildType, SJ } from "../src/cards.js";
import { straightFlushes, autoArrange, without, columns, fitColumns } from "../web/hand.js";
let bad = 0, hands = 0, sf = 0, grp = 0, minStrip = {}, minW = {};
const fail = (s) => { bad++; if (bad < 8) console.log("不对:", s); };
for (let seed = 1; seed <= 500; seed++) {
  for (const lv of [0, seed % 13]) {
    const g = new Game(seed); const types = [];
    g.hands[seed & 3].forEach((n, t) => { for (let k = 0; k < n; k++) types.push(t); });
    for (const cut of [27, 14, 5]) {
      const ts = types.filter((_, i) => (i * 7 + seed) % 27 < cut); hands++;
      for (const m of straightFlushes(ts, lv)) { sf++; if (!without(ts, m.cards) || !classify(m.cards, lv).some((x) => x.kind === Kind.StraightFlush)) fail("同花顺"); }
      const gs = autoArrange(ts, lv); grp += gs.length;
      let rest = ts; for (const c of gs) rest = rest && without(rest, c);
      if (!rest) fail("两组抢同一张牌");
      for (const c of gs) if (!classify(c, lv).some((x) => x.isBomb())) fail("理出来的不是炸弹 " + c);
      const cnt = (a, r) => a.filter((t) => t < SJ && t !== wildType(lv) && rankOf(t) === r).length;
      for (let r = 0; r < 13; r++) if (cnt(ts, r) >= 4) { const whole = gs.some((c) => c.length >= 4 && cnt(c, r) === c.length); if (!whole) fail(`拆了 ${r} 的炸弹`); }
      // 摆放
      const cards = ts.map((t, i) => ({ id: i, t }));
      const used = new Set(), groups = gs.map((c, i) => ({ i, cards: c.map((t) => { const x = cards.find((q) => q.t === t && !used.has(q.id)); used.add(x.id); return x; }) }));
      for (const [nm, W, H, mw, base] of [["手机竖", 378, 212, 80], ["小屏竖", 348, 205, 80], ["手机横", 832, 125, 60, 0.92], ["小横", 655, 106, 60, 0.92], ["桌面", 1240, 230, 90]]) {
        const cols = columns(cards.filter((c) => !used.has(c.id)), groups, lv, base ? 5 : 99);
        if (cols.reduce((a, c) => a + c.cards.length, 0) !== ts.length) fail("竖排丢牌");
        const f = fitColumns(cols, W, H, mw, base);
        minStrip[nm] = Math.min(minStrip[nm] ?? 99, f.strip); minW[nm] = Math.min(minW[nm] ?? 99, f.w);
        cols.forEach((c, i) => { const p = f.parts[Math.floor(i / f.per)]; const top = p.base - (c.cards.length - 1) * f.strip - (c.group >= 0 ? 15 : 0); if (top < -1 || f.x(i) < -1 || f.x(i) + f.w > W + 1) fail(`${nm} 出框 ${top.toFixed(0)}`); });
      }
    }
  }
}
console.log(`${bad ? "FAIL" : "OK"} ${hands} 手牌,同花顺 ${sf},理出 ${grp} 组,错 ${bad}`);
for (const k in minStrip) console.log(`  ${k}:最窄一条 ${minStrip[k].toFixed(1)} 高 × ${minW[k].toFixed(0)} 宽`);
process.exit(bad ? 1 : 0);
