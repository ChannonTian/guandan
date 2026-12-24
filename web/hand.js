// 手牌的摆法和理牌(纯函数,Node 里能测:test/hand.js)。只管显示和选牌,不影响规则。
import { rankOf, suitOf, strength, wildType, SJ } from "../src/cards.js";
import { Info, Kind, classify, genStraightFlushes } from "../src/moves.js";

const count = (types) => { const h = new Uint8Array(54); for (const t of types) h[t]++; return h; };

/** 手里全部同花顺:不用逢人配的在前,再按大小从大到小。 */
export function straightFlushes(types, level) {
  const out = [];
  genStraightFlushes(new Info(count(types), level), out);
  const wt = wildType(level);
  const nw = (m) => m.cards.filter((c) => c === wt).length;
  return out.sort((a, b) => nw(a) - nw(b) || b.key - a.key || a.cards[0] - b.cards[0]);
}

/** 一键理牌:挑出互不抢牌的同花顺(不拆 4 张以上的炸弹,最多用 1 张逢人配),再把天然炸弹各成一组。返回 [[牌…]…]。 */
export function autoArrange(types, level) {
  const wt = wildType(level);
  let rest = types.slice();
  const groups = [];
  const ranks = (ts) => { const c = new Array(13).fill(0); for (const t of ts) if (t < SJ && t !== wt) c[rankOf(t)]++; return c; };
  for (;;) {
    const cnt = ranks(rest);
    let best = null;
    for (const m of straightFlushes(rest, level)) {
      let cost = 0, bad = false, w = 0;
      for (const c of m.cards) {
        if (c === wt && !(level === rankOf(c) && m.cards.filter((x) => x === wt).length === 0)) { w++; continue; }
        const n = cnt[rankOf(c)];
        if (n >= 4 && n - 1 < 4) bad = true; // 会把炸弹拆没
        if (n === 2 || n === 3) cost++;
      }
      if (bad || w > 1) continue;
      cost += w * 3;
      if (!best || cost < best.cost) best = { cards: m.cards, cost };
    }
    if (!best) break;
    groups.push(best.cards);
    rest = without(rest, best.cards);
  }
  const cnt = ranks(rest);
  for (let r = 12; r >= 0; r--) if (cnt[r] >= 4) groups.push(rest.filter((t) => t < SJ && t !== wt && rankOf(t) === r));
  const jk = rest.filter((t) => t >= SJ);
  if (jk.length === 4) groups.push(jk);
  return groups;
}
export function without(types, cards) {
  const out = types.slice();
  for (const c of cards) { const i = out.indexOf(c); if (i < 0) return null; out.splice(i, 1); }
  return out;
}
/** 一组牌叫什么(认不出牌型 = 自组)。 */
export function groupName(cards, level) {
  const m = classify(cards, level);
  if (!m.length) return "自组";
  const k = m.reduce((a, b) => (b.isBomb() && !a.isBomb() ? b : a)).kind;
  return { [Kind.StraightFlush]: "同花顺", [Kind.Bomb]: "炸弹", [Kind.JokerBomb]: "天王炸", [Kind.FullHouse]: "三带二", [Kind.Straight]: "顺子", [Kind.Tube]: "三连对", [Kind.Plate]: "钢板", [Kind.Triple]: "三张", [Kind.Pair]: "对子" }[k] || "自组";
}

/** 竖排:组好的每组一列放左边,其余同点数一列,从大到小;王一列,逢人配跟级牌同一列、排最上。 */
/** maxLen:一列最多几张,超过就拆成几列(横屏手牌区矮,8 张炸弹叠一列点不到)。 */
export function columns(cards, groups, level, maxLen = 99) {
  const cols = groups.map((g) => ({ group: g.i, cards: g.cards }));
  const by = new Map();
  for (const c of cards) {
    const k = c.t >= SJ ? 99 : strength(rankOf(c.t), level);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(c);
  }
  const wt = wildType(level);
  const o = (t) => (t >= SJ ? -t : t === wt ? -1 : suitOf(t));
  for (const k of [...by.keys()].sort((a, b) => b - a)) cols.push({ group: -1, cards: by.get(k).sort((a, b) => o(a.t) - o(b.t)) });
  return cols.flatMap((c) => {
    const k = Math.ceil(c.cards.length / maxLen), n = Math.ceil(c.cards.length / k);
    return Array.from({ length: k }, (_, i) => ({ group: c.group, cards: c.cards.slice(i * n, (i + 1) * n) })).filter((x) => x.cards.length);
  });
}

export const TAG = 15; // 组名标签的高度
const GAP = 3; // 列间距
/** 把各列放进 W×H:一层或两层,挑点击面积大的。返回 {w, strip, tiers:[{from,to,top}], x(i)}。 */
/** BASE:最底下那张露出的高度(按牌宽算)。 */
export function fitColumns(cols, W, H, maxW, BASE = 1.12) {
  const n = cols.length;
  const tag = (a, b) => (cols.slice(a, b).some((c) => c.group >= 0) ? TAG : 0);
  let best = null;
  for (const tiers of [1, 2]) {
    if (tiers > n) break;
    const per = Math.ceil(n / tiers);
    const w = Math.min(maxW, (W - GAP * (per - 1)) / per, H / 1.7);
    const parts = Array.from({ length: tiers }, (_, i) => ({ from: i * per, to: Math.min(n, (i + 1) * per) }));
    for (const p of parts) { p.max = Math.max(...cols.slice(p.from, p.to).map((c) => c.cards.length)); p.tag = tag(p.from, p.to); }
    // 上层每张都只露一条,下层最底下那张露全
    const strips = parts.reduce((a, p) => a + p.max, 0) - 1;
    const tags = parts.reduce((a, p) => a + p.tag, 0);
    const strip = strips ? Math.min(w * 0.46, (H - tags - w * BASE - 2) / strips) : w * 0.46;
    const score = Math.min(w, 56) * Math.min(strip, 26);
    if (!best || score > best.score * 1.1) best = { w, strip, per, parts, score };
  }
  let y = H - best.w * BASE - 2;
  for (let i = best.parts.length - 1; i >= 0; i--) {
    const p = best.parts[i];
    p.base = y; // 这一层最底下那张的顶边
    y = y - (p.max - 1) * best.strip - p.tag - best.strip;
  }
  const x0 = (W - (best.per * best.w + (best.per - 1) * GAP)) / 2;
  // 高的一列自己挤紧,不连累矮的列
  const stripOf = (i) => { const p = best.parts[Math.floor(i / best.per)], k = cols[i].cards.length - 1; return k ? Math.min(best.w * 0.46, ((p.max - 1) * best.strip) / k) : 0; };
  return { ...best, stripOf, height: best.w * BASE, x: (i) => x0 + (i % best.per) * (best.w + GAP) };
}
