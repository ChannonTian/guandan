// 网络输入编码,移植自 guandan-rl src/features.rs,逐位相同(对账按字节比)。
// 全部从出牌人自己的角度,只用他能看到的信息(自己手牌 + 公开历史)。
// 相对座位:0 = 自己,1 = 下家(对手),2 = 对家,3 = 上家(对手)。

import { SJ, rankOf, ctype, wildType, sidx, seqRank, handCount, handFromCards } from "./cards.js";
import { Kind, NUM_KINDS, legalMoves } from "./moves.js";
import { Phase, team } from "./game.js";

export const STATE_DIM_V1 = 1550;
export const ACTION_DIM_V1 = 413;
export const SF_DIM = 26;
export const STATE_DIM = STATE_DIM_V1 + SF_DIM; // 1576
export const HIST_LEN = 128;
export const HIST_DIM = 140;
export const ACTION_DIM = ACTION_DIM_V1 + SF_DIM + 6 + 1; // 446

class W {
  constructor(v, o = 0) {
    this.v = v;
    this.o = o;
  }
  onehot(n, i) {
    if (i < n) this.v[this.o + i] = 1;
    this.o += n;
  }
  flag(b) {
    this.v[this.o] = b ? 1 : 0;
    this.o += 1;
  }
  cards108(h) {
    for (let t = 0; t < 54; t++) {
      const c = h[t];
      if (c >= 1) this.v[this.o + 2 * t] = 1;
      if (c >= 2) this.v[this.o + 2 * t + 1] = 1;
    }
    this.o += 108;
  }
  cards108List(cards) {
    this.cards108(handFromCards(cards));
  }
  /** 15 个强度桶 × 8 位温度计 + 逢人配张数 2 位。 */
  strengthThermo(h, level) {
    const wt = wildType(level);
    const cnt = new Uint8Array(15);
    for (let t = 0; t < 54; t++) {
      if (t === wt) continue;
      cnt[sidx(rankOf(t), level)] += h[t];
    }
    for (let i = 0; i < 15; i++) {
      for (let k = 0; k < 8; k++) if (cnt[i] > k) this.v[this.o + i * 8 + k] = 1;
    }
    this.o += 120;
    const w = h[wt];
    this.flag(w >= 1);
    this.flag(w >= 2);
  }
  /** 手里的同花顺摘要(26 位),见 features.rs `W::sf`。 */
  sf(h, level) {
    const s = new SfScan(h, level);
    let nat = 0;
    let one = 0;
    let two = 0;
    let bestNat = 10;
    let bestAny = 10;
    for (let p = 0; p < 10; p++) {
      for (let suit = 0; suit < 4; suit++) {
        const m = s.missing[suit][p];
        if (m === 0) {
          nat++;
          bestNat = p;
        } else if (m === 1 && s.w >= 1) {
          one++;
        } else if (m === 2 && s.w >= 2) {
          two++;
        }
        if (m <= s.w) bestAny = p;
      }
    }
    for (let k = 0; k < 3; k++) this.flag(nat > k);
    this.flag(one >= 1);
    this.flag(one >= 2);
    this.flag(two >= 1);
    this.onehot(10, bestNat);
    this.onehot(10, bestAny);
  }
}

/** 每个同花顺窗口缺几张(逢人配不算它那个点数的牌),以及逢人配张数。 */
export class SfScan {
  constructor(h, level) {
    const wt = wildType(level);
    this.missing = [0, 1, 2, 3].map(() => new Uint8Array(10));
    for (let suit = 0; suit < 4; suit++) {
      for (let p = 0; p < 10; p++) {
        let m = 0;
        for (let i = 0; i < 5; i++) {
          const t = ctype(seqRank(p + i), suit);
          if (t === wt || h[t] === 0) m++;
        }
        this.missing[suit][p] = m;
      }
    }
    this.w = h[wt];
  }
  /** [自然牌凑齐的窗口数, 逢人配能补齐的窗口数] */
  counts() {
    let nat = 0;
    let reach = 0;
    for (const row of this.missing) {
      for (const m of row) {
        if (m === 0) nat++;
        if (m <= this.w) reach++;
      }
    }
    return [nat, reach];
  }
}

const rel = (me, other) => (other + 4 - me) & 3;

export function unseen(g, me) {
  const u = new Uint8Array(54);
  for (let t = 0; t < 54; t++) {
    let known = g.hands[me][t];
    for (let p = 0; p < 4; p++) known += g.played[p][t];
    u[t] = Math.max(0, 2 - known);
  }
  return u;
}

export function encodeState(g, me, out = new Uint8Array(STATE_DIM)) {
  out.fill(0);
  const lv = g.level;
  const hand = g.hands[me];
  const w = new W(out);
  w.cards108(hand);
  w.strengthThermo(hand, lv);
  const u = unseen(g, me);
  w.cards108(u);
  w.strengthThermo(u, lv);
  for (let r = 1; r < 4; r++) w.cards108(g.played[(me + r) & 3]);
  for (let r = 1; r < 4; r++) w.onehot(28, handCount(g.hands[(me + r) & 3]));
  w.onehot(28, handCount(hand));
  const myTeam = team(me);
  w.onehot(13, lv);
  w.onehot(13, g.teamLevel[myTeam]);
  w.onehot(13, g.teamLevel[1 - myTeam]);
  w.onehot(3, g.banker < 0 ? 0 : g.banker === myTeam ? 1 : 2);
  for (let r = 0; r < 4; r++) {
    const i = g.finished.indexOf((me + r) & 3);
    w.onehot(4, i < 0 ? 0 : i + 1);
  }
  // 这一圈
  w.flag(g.isLeading());
  const m = g.lastMove;
  if (m) {
    w.cards108List(m.cards);
    w.onehot(NUM_KINDS, m.kind);
    w.onehot(16, m.key);
    w.onehot(11, m.cards.length);
    w.onehot(4, rel(me, g.lastPlayer));
  } else {
    w.o += 108 + NUM_KINDS + 16 + 11 + 4;
  }
  w.onehot(4, Math.min(g.passes, 3));
  // 进贡 / 还贡
  for (let r = 0; r < 4; r++) {
    const p = (me + r) & 3;
    const given = new Uint8Array(54);
    const recv = new Uint8Array(54);
    for (const t of g.tribute) {
      if (t.from === p) given[t.card] = 1;
      if (t.to === p) recv[t.card] = 1;
    }
    out.set(given, w.o);
    w.o += 54;
    out.set(recv, w.o);
    w.o += 54;
  }
  w.flag(g.phase === Phase.Return);
  w.flag(g.antiTribute);
  w.onehot(3, Math.min(g.aFail[myTeam], 2));
  w.onehot(3, Math.min(g.aFail[1 - myTeam], 2));
  if (w.o !== STATE_DIM_V1) throw new Error(`state dim ${w.o}`);
  w.sf(hand, lv);
  return out;
}

/** 最近 HIST_LEN 手历史,不足的在前面补零行;每行 140 位。 */
export function encodeHistory(g, me, out = new Uint8Array(HIST_LEN * HIST_DIM)) {
  out.fill(0);
  const n = g.history.length;
  const take = Math.min(n, HIST_LEN);
  for (let i = 0; i < take; i++) {
    const [p, m] = g.history[n - take + i];
    encodeHistMove(me, p, m, out, (HIST_LEN - take + i) * HIST_DIM);
  }
  return out;
}

export function encodeHistMove(me, p, m, out, o) {
  const w = new W(out, o);
  w.cards108List(m.cards);
  w.onehot(NUM_KINDS, m.kind);
  w.onehot(16, m.key);
  w.onehot(4, rel(me, p));
}

export function encodeAction(g, me, m, out = new Uint8Array(ACTION_DIM)) {
  out.fill(0);
  const lv = g.level;
  const hand = g.hands[me];
  const after = hand.slice();
  for (const c of m.cards) after[c] = Math.max(0, after[c] - 1);
  const w = new W(out);
  w.cards108List(m.cards);
  w.onehot(NUM_KINDS, m.kind);
  w.onehot(16, m.key);
  w.onehot(11, m.cards.length);
  w.onehot(3, m.nwild(lv));
  w.strengthThermo(after, lv);
  w.cards108(after);
  const left = handCount(after);
  w.onehot(28, left);
  w.flag(m.kind !== Kind.Tribute && !m.isPass() && left === 0);
  // 非炸弹出法拆掉的炸弹(某点数原来 ≥ 4 张、出完 < 4 张)
  let broken = 0;
  if (!m.isBomb() && !m.isPass() && m.kind !== Kind.Tribute) {
    const wild = wildType(lv);
    let ranks = 0;
    for (const card of m.cards) {
      if (card >= SJ || card === wild) continue;
      const rank = rankOf(card);
      const bit = 1 << rank;
      if (ranks & bit) continue;
      ranks |= bit;
      let before = 0;
      let lft = 0;
      for (let suit = 0; suit < 4; suit++) {
        const t = ctype(rank, suit);
        if (t === wild) continue;
        before += hand[t];
        lft += after[t];
      }
      if (before >= 4 && lft < 4) broken++;
    }
  }
  w.onehot(4, Math.min(broken, 3));
  if (w.o !== ACTION_DIM_V1) throw new Error(`action dim ${w.o}`);
  // v1.16:出完后手里的同花顺,以及拆掉了几个
  w.sf(after, lv);
  const [nat0, reach0] = m.isPass() ? [0, 0] : new SfScan(hand, lv).counts();
  const [nat1, reach1] = m.isPass() ? [0, 0] : new SfScan(after, lv).counts();
  w.onehot(3, Math.min(Math.max(0, nat0 - nat1), 2));
  w.onehot(3, Math.min(Math.max(0, reach0 - reach1), 2));
  // 出同花顺,而手里有能代替它的 4~5 张炸弹
  w.flag(
    m.kind === Kind.StraightFlush &&
      g.phase === Phase.Play &&
      legalMoves(hand, lv, g.lastMove).some((b) => b.kind === Kind.Bomb && b.cards.length <= 5),
  );
  return out;
}
