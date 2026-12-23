// 教练讲「为什么」:按规则比较你出的这手和 AI 首选,挑一两条说得清的差别。
// 网络只给一个总分(预计升级数),没有分项;这里的理由是事后按牌面结构归纳的,不是网络「真正的想法」,
// 所以措辞一律是「可能是因为」。说不清的时候就老实说说不清。纯函数,Node 里也能跑(test/coach-explain.js)。
import { Kind, KIND_NAMES, rankFromStrength } from "../src/moves.js";
import { rankOf, wildType, RANK_NAMES, SJ, BJ } from "../src/cards.js";

const NAME = ["你", "下家", "对家", "上家"];
/** 牌型说明,大小王写中文(引擎里的 describe 用 SJ / BJ)。 */
export const describeMove = (m, level) => m.describe(level).replace(/^(\d+)张(.+)炸弹$/, "$1 张 $2 炸弹").replace(/\bSJ\b/g, "小王").replace(/\bBJ\b/g, "大王");
const partner = (p) => (p + 2) & 3;
const isOpp = (me, p) => ((p - me) & 1) === 1;

/** 手牌按点数数(逢人配不算进点数,单独数)。 */
function census(hand, level) {
  const wt = wildType(level);
  const cnt = new Array(13).fill(0);
  for (let t = 0; t < 52; t++) if (t !== wt) cnt[rankOf(t)] += hand[t];
  return { cnt, wild: hand[wt], sj: hand[SJ], bj: hand[BJ] };
}
function minus(hand, cards) {
  const h = hand.slice();
  for (const c of cards) h[c]--;
  return h;
}
/** 几张单牌(这个点数只剩一张、又不是王和逢人配)。粗看手牌碎不碎。 */
function singles(hand, level) {
  const { cnt } = census(hand, level);
  return cnt.filter((n) => n === 1).length;
}
/** 手里能直接成的炸弹个数(天然 4 张以上 + 四王)。 */
function bombs(hand, level) {
  const { cnt, sj, bj } = census(hand, level);
  return cnt.filter((n) => n >= 4).length + (sj + bj === 4 ? 1 : 0);
}
/** 这手拆了哪个炸弹:用了某点数的几张,但手里这个点数有 4 张以上、又没整个出掉。 */
function brokenBomb(hand, level, mv) {
  if (mv.isPass() || mv.isBomb()) return -1;
  const { cnt } = census(hand, level);
  const wt = wildType(level);
  const used = new Array(13).fill(0);
  for (const c of mv.cards) if (c < SJ && c !== wt) used[rankOf(c)]++;
  for (let r = 0; r < 13; r++) if (used[r] && cnt[r] >= 4 && used[r] < cnt[r]) return r;
  return -1;
}
const bigCards = (mv, level) => mv.cards.filter((c) => c >= SJ || rankOf(c) === level).length;

/**
 * @param s  出这手之前的局面:{hand, level, lastMove, lastPlayer, leading, counts:[4], me}
 * @param mine 你出的
 * @param best AI 首选
 * @returns 一两句理由(字符串数组)
 */
export function explain(s, mine, best) {
  const { hand, level, lastMove, lastPlayer, leading, counts, me = 0 } = s;
  const d = (m) => (m.isPass() ? "不出" : `「${describeMove(m, level)}」`);
  const out = [];
  const oppLow = [1, 3].map((k) => (me + k) & 3).filter((p) => counts[p] > 0 && counts[p] <= 6).sort((a, b) => counts[a] - counts[b]);
  const pt = partner(me);
  const ptLow = counts[pt] > 0 && counts[pt] <= 6;
  const lowTxt = (p) => `${NAME[p]}只剩 ${counts[p]} 张`;

  // 1) 炸弹用不用
  if (mine.isBomb() && !best.isBomb()) {
    const left = bombs(minus(hand, mine.cards), level);
    const tail = left ? `(出了它你还剩 ${left} 个炸弹)` : "(这差不多是你最后的炸弹)";
    out.push(best.isPass()
      ? `你用了${d(mine)};AI 这里宁可不出,炸弹留到更要紧的时候${tail}。`
      : leading ? `你先手就用了${d(mine)};AI 不用炸,先出${d(best)}${tail}。`
      : `你用了${d(mine)};AI 不用炸,出${d(best)}就管得上${tail}。`);
  } else if (best.isBomb() && !mine.isBomb()) {
    out.push(oppLow.length && !leading && isOpp(me, lastPlayer)
      ? `AI 这里会炸(${d(best)}):${lowTxt(oppLow[0])},让他接着出可能就走了。`
      : `AI 这里会炸(${d(best)}),抢回出牌权。`);
  }
  // 2) 出与不出
  if (!out.length && mine.isPass() && !best.isPass()) {
    if (lastPlayer === pt) out.push(`AI 连对家的牌也会压:${d(best)}` + (ptLow ? "" : ",自己接过出牌权更好走。"));
    else if (counts[lastPlayer] === 0) out.push(`${NAME[lastPlayer]}已经出完了,AI 会用${d(best)}管上,不让他的对家接风。`);
    else out.push(`AI 会用${d(best)}管上${NAME[lastPlayer]}` + (counts[lastPlayer] <= 10 ? `(${lowTxt(lastPlayer)})` : "") + ",不让对手顺下去。");
  } else if (!out.length && !mine.isPass() && best.isPass()) {
    if (lastPlayer === pt) out.push(`这手是对家出的,AI 选择不压队友` + (ptLow ? `(对家只剩 ${counts[pt]} 张,让他先走)` : "") + "。");
    else out.push(`AI 选择不出,${d(mine)}这几张留着后面更有用。`);
  }
  // 3) 同一种牌型,出大出小
  if (!out.length && !mine.isPass() && !best.isPass() && mine.kind === best.kind && mine.key !== best.key && !mine.isBomb()) {
    if (mine.key > best.key) {
      const big = bigCards(mine, level) > bigCards(best, level);
      out.push(`同样是${KIND_NAMES[mine.kind]},AI 出更小的${d(best)}就${leading ? "行" : "管得上"},` + (big ? "王和级牌留着后面控场。" : "大的留着后面用。"));
    } else {
      out.push(oppLow.length
        ? `AI 出大一点的${d(best)}:${lowTxt(oppLow[0])},出小了他可能接得上。`
        : `AI 出大一点的${d(best)},一次拿住出牌权。`);
    }
  }
  // 4) 先出什么
  if (!out.length && leading && !mine.isPass() && !best.isPass() && mine.kind !== best.kind) {
    out.push(ptLow && best.cards.length <= 2
      ? `对家只剩 ${counts[pt]} 张,AI 想出${d(best)}给对家接。`
      : `AI 更想先出${d(best)}` + (best.cards.length > mine.cards.length ? ",一次多走几张。" : ",先把这些牌走掉。"));
  }
  // 5) 结构:逢人配、拆炸弹、单张
  const extra = [];
  if (mine.nwild(level) > best.nwild(level)) extra.push(`你的出法用掉了逢人配(♥${RANK_NAMES[level]}),AI 的不用:逢人配留着能凑炸弹、同花顺。`);
  const bb = brokenBomb(hand, level, mine);
  if (bb >= 0 && brokenBomb(hand, level, best) !== bb) extra.push(`你拆了 ${RANK_NAMES[bb]} 的炸弹(手里有 ${census(hand, level).cnt[bb]} 张)。`);
  if (!mine.isPass() && !best.isPass()) {
    const a = singles(minus(hand, best.cards), level), b = singles(minus(hand, mine.cards), level);
    if (b - a >= 2) extra.push(`照 AI 的打法,剩下的单张更少(${a} 张,你的打法剩 ${b} 张),后面好走。`);
  }
  for (const x of extra) if (out.length < 2) out.push(x);
  return out;
}

/** 摆在桌上的顺序:顺子类按点数排、逢人配放在它顶替的位置;三带二先三张后一对。只管显示,不改这手牌。 */
export function displayOrder(mv, level) {
  const wt = wildType(level);
  const rest = mv.cards.filter((c) => c !== wt), wilds = mv.cards.filter((c) => c === wt);
  const seq = (p) => (p + 12) % 13; // 顺子位置 0 = A(当 1),1 = 2 … 13 = A
  let want;
  if (mv.kind === Kind.Straight || mv.kind === Kind.StraightFlush) want = [0, 1, 2, 3, 4].map((i) => seq(mv.key + i));
  else if (mv.kind === Kind.Tube) want = [0, 0, 1, 1, 2, 2].map((i) => seq(mv.key + i));
  else if (mv.kind === Kind.Plate) want = [0, 0, 0, 1, 1, 1].map((i) => seq(mv.key + i));
  else if (mv.kind === Kind.FullHouse) {
    const t = rankFromStrength(mv.key, level);
    const other = rest.find((c) => rankOf(c) !== t);
    want = [t, t, t, other === undefined ? -1 : rankOf(other), other === undefined ? -1 : rankOf(other)];
  } else return [...rest, ...wilds];
  const out = [];
  for (const r of want) {
    const i = rest.findIndex((c) => rankOf(c) === r);
    if (i >= 0) out.push(rest.splice(i, 1)[0]);
    else if (wilds.length) out.push(wilds.pop());
    else return mv.cards;
  }
  return rest.length || wilds.length ? mv.cards : out;
}
