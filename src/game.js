// 一整场掼蛋的状态机:发牌,进贡 / 还贡 / 抗贡,出牌与接风,名次,升级,过 A。
// 移植自 guandan-rl src/game.rs;规则差别只有一处,用 rules.aFailLimit 控制:
//   国家《竞技掼蛋竞赛规则(试行)》没有「打 A 三次不过退回 2」→ 默认 aFailLimit = 0(关)。
//   guandan-rl 原版默认 3(对账时用 3 可复现原版)。失败次数照记(网络特征里有它)。

import {
  Rng, BJ, ACE, rankOf, wildType, strength, handCount, handContains,
} from "./cards.js";
import { Kind, Move, legalMoves, classify } from "./moves.js";

export const Phase = Object.freeze({ Return: 0, Play: 1, RoundOver: 2, MatchOver: 3 });

export const DEFAULT_RULES = Object.freeze({ aFailLimit: 0, tribute: true });

export const partner = (p) => (p + 2) & 3;
export const team = (p) => p & 1;

/** 本局出现的炸弹分类:[4~5 张, 6 张以上, 同花顺, 天王炸]。 */
export function bombCategory(m) {
  switch (m.kind) {
    case Kind.Bomb: return m.cards.length >= 6 ? 1 : 0;
    case Kind.StraightFlush: return 2;
    case Kind.JokerBomb: return 3;
    default: return -1;
  }
}

const emptyHands = () => [0, 1, 2, 3].map(() => new Uint8Array(54));

export class Game {
  constructor(seed, rules = DEFAULT_RULES) {
    this.rng = new Rng(seed);
    this.rules = { ...DEFAULT_RULES, ...rules };
    this.teamLevel = [0, 0];
    this.aFail = [0, 0];
    this.banker = -1;
    this.level = 0;
    this.roundNo = 0;
    this.hands = emptyHands();
    this.dealt = emptyHands();
    this.played = emptyHands();
    this.current = 0;
    this.phase = Phase.Play;
    this.lastMove = null;
    this.lastPlayer = 0;
    this.passes = 0;
    this.finished = [];
    this.history = []; // [seat, Move]
    this.tribute = []; // {from, to, card, isReturn}
    this.antiTribute = false;
    this.pendingReturns = []; // [receiver, payer]
    this.leadAfterTribute = 0;
    this.prevOrder = null;
    this.lastResult = null;
    this.winner = -1;
    this.jiefeng = false;
    this.trickId = 0;
    this.bombs = [0, 0, 0, 0];
    this.startRound();
  }

  newMatch() {
    this.teamLevel = [0, 0];
    this.aFail = [0, 0];
    this.banker = -1;
    this.roundNo = 0;
    this.prevOrder = null;
    this.lastResult = null;
    this.winner = -1;
    this.startRound();
  }

  setLevels(teamLevel, banker) {
    this.teamLevel = teamLevel.slice();
    this.banker = banker;
  }

  startRound() {
    this.roundNo += 1;
    this.level = this.banker < 0 ? this.teamLevel[0] : this.teamLevel[this.banker];
    const deck = [];
    for (let t = 0; t < 54; t++) deck.push(t, t);
    this.rng.shuffle(deck);
    this.hands = emptyHands();
    deck.forEach((c, i) => { this.hands[Math.floor(i / 27)][c]++; });
    this.played = emptyHands();
    this.lastMove = null;
    this.passes = 0;
    this.finished = [];
    this.history = [];
    this.tribute = [];
    this.antiTribute = false;
    this.pendingReturns = [];
    this.jiefeng = false;
    this.trickId = 0;
    this.bombs = [0, 0, 0, 0];
    this.phase = Phase.Play;
    if (this.prevOrder && this.rules.tribute) this.doTribute(this.prevOrder);
    else this.current = this.rng.below(4);
    this.dealt = this.hands.map((h) => h.slice());
  }

  /** 进贡的牌:除红桃级牌外最大的一张(同样大取牌种编号最小的)。 */
  maxTributeCard(p) {
    const wt = wildType(this.level);
    const h = this.hands[p];
    let bs = -1;
    let bt = -1;
    for (let t = 0; t < 54; t++) {
      if (h[t] === 0 || t === wt) continue;
      const s = strength(rankOf(t), this.level);
      if (bt < 0 || s > bs) { bs = s; bt = t; }
    }
    return bt < 0 ? wt : bt;
  }

  doTribute(order) {
    const [first, second] = order;
    const double = team(first) === team(second);
    const payers = double ? [order[2], order[3]] : [order[3]];
    let bj = 0;
    for (const p of payers) bj += this.hands[p][BJ];
    if (bj >= 2) { // 抗贡
      this.antiTribute = true;
      this.current = first;
      this.phase = Phase.Play;
      return;
    }
    const gives = []; // [payer, receiver, card]
    let leader;
    if (!double) {
      const p = payers[0];
      gives.push([p, first, this.maxTributeCard(p)]);
      leader = p;
    } else {
      const [a, b] = payers;
      const ca = this.maxTributeCard(a);
      const cb = this.maxTributeCard(b);
      const sa = strength(rankOf(ca), this.level);
      const sb = strength(rankOf(cb), this.level);
      let big, small;
      if (sa > sb) [big, small] = [a, b];
      else if (sb > sa) [big, small] = [b, a];
      else { // 一样大:头游的下家给头游
        const nxt = (first + 1) & 3;
        [big, small] = nxt === a ? [a, b] : [b, a];
      }
      gives.push([big, first, big === a ? ca : cb]);
      gives.push([small, second, small === a ? ca : cb]);
      leader = big;
    }
    for (const [p, r, c] of gives) {
      this.hands[p][c]--;
      this.hands[r][c]++;
      this.tribute.push({ from: p, to: r, card: c, isReturn: false });
      this.pendingReturns.push([r, p]);
    }
    this.leadAfterTribute = leader;
    this.phase = Phase.Return;
    this.current = this.pendingReturns[0][0];
  }

  /** 还贡可选的牌:10 及以下(2~10,不含逢人配);一张都没有时还最小的一张。 */
  returnOptions() {
    const h = this.hands[this.current];
    const wt = wildType(this.level);
    const v = [];
    for (let t = 0; t < 52; t++) {
      if (h[t] > 0 && rankOf(t) <= 8 && t !== wt) v.push(new Move(Kind.Tribute, rankOf(t), [t]));
    }
    if (v.length === 0) {
      let bs = -1;
      let bt = -1;
      for (let t = 0; t < 54; t++) {
        if (h[t] === 0 || t === wt) continue;
        const s = strength(rankOf(t), this.level);
        if (bt < 0 || s < bs) { bs = s; bt = t; }
      }
      if (bt >= 0) v.push(new Move(Kind.Tribute, rankOf(bt), [bt]));
    }
    return v;
  }

  isLeading() {
    return this.lastMove === null;
  }

  legalMoves() {
    if (this.phase === Phase.Return) return this.returnOptions();
    if (this.phase === Phase.Play) return legalMoves(this.hands[this.current], this.level, this.lastMove);
    return [];
  }

  isFinished(p) {
    return this.finished.includes(p);
  }

  nextActive(p) {
    let q = (p + 1) & 3;
    for (let i = 0; i < 4; i++) {
      if (!this.isFinished(q)) return q;
      q = (q + 1) & 3;
    }
    return q;
  }

  /** 一组牌现在对当前玩家合法的全部解释。 */
  legalInterpretations(cards) {
    if (this.phase !== Phase.Play) return [];
    if (!handContains(this.hands[this.current], cards)) return [];
    return classify(cards, this.level).filter((m) => !this.lastMove || m.beats(this.lastMove));
  }

  cardsLeft() {
    let n = 0;
    for (const h of this.hands) n += handCount(h);
    return n;
  }

  /** 当前玩家出一手(或还贡)。不合法时抛错。 */
  apply(mv) {
    if (this.phase === Phase.Return) return this.applyReturn(mv);
    if (this.phase === Phase.Play) return this.applyPlay(mv);
    throw new Error("round is over");
  }

  applyReturn(mv) {
    if (mv.kind !== Kind.Tribute || mv.cards.length !== 1) throw new Error("expected a return-tribute card");
    if (!this.returnOptions().some((o) => o.cards[0] === mv.cards[0])) {
      throw new Error("illegal return card (must be 10 or lower)");
    }
    if (!this.pendingReturns.length || this.pendingReturns[0][0] !== this.current) throw new Error("not your turn");
    const [r, p] = this.pendingReturns.shift();
    const c = mv.cards[0];
    this.hands[r][c]--;
    this.hands[p][c]++;
    this.tribute.push({ from: r, to: p, card: c, isReturn: true });
    if (this.pendingReturns.length) {
      this.current = this.pendingReturns[0][0];
    } else {
      this.phase = Phase.Play;
      this.current = this.leadAfterTribute;
      this.dealt = this.hands.map((h) => h.slice());
    }
  }

  applyPlay(mv) {
    const p = this.current;
    this.jiefeng = false;
    if (mv.isPass()) {
      if (this.isLeading()) throw new Error("leader cannot pass");
      this.history.push([p, mv]);
      this.passes += 1;
      this.advance(p);
      return;
    }
    if (mv.kind === Kind.Tribute) throw new Error("not in tribute phase");
    if (!handContains(this.hands[p], mv.cards)) throw new Error("cards not in hand");
    if (!classify(mv.cards, this.level).some((m) => m.kind === mv.kind && m.key === mv.key)) {
      throw new Error("invalid combination");
    }
    if (this.lastMove && !mv.beats(this.lastMove)) throw new Error("does not beat the previous play");
    for (const c of mv.cards) {
      this.hands[p][c]--;
      this.played[p][c]++;
    }
    this.history.push([p, mv]);
    const k = bombCategory(mv);
    if (k >= 0) this.bombs[k] = Math.min(255, this.bombs[k] + 1);
    this.lastMove = mv;
    this.lastPlayer = p;
    this.passes = 0;
    if (handCount(this.hands[p]) === 0) {
      this.finished.push(p);
      const nf = this.finished.length;
      if (nf === 3 || (nf === 2 && team(this.finished[0]) === team(this.finished[1]))) {
        this.finishRound();
        return;
      }
    }
    this.advance(p);
  }

  advance(p) {
    if (this.lastMove) {
      const active = 4 - this.finished.length;
      const lpActive = !this.isFinished(this.lastPlayer);
      const needed = active - (lpActive ? 1 : 0);
      if (this.passes >= needed) {
        let leader;
        if (lpActive) {
          leader = this.lastPlayer;
        } else {
          const pt = partner(this.lastPlayer);
          if (this.isFinished(pt)) {
            leader = this.nextActive(this.lastPlayer);
          } else {
            this.jiefeng = true; // 接风
            leader = pt;
          }
        }
        this.lastMove = null;
        this.passes = 0;
        this.current = leader;
        this.trickId += 1;
        return;
      }
    }
    this.current = this.nextActive(p);
  }

  finishRound() {
    const order = this.finished.slice();
    for (let s = 0; s < 4; s++) if (!this.finished.includes(s)) order.push(s);
    const first = order[0];
    const w = team(first);
    const pp = order.indexOf(partner(first));
    const gain = pp === 1 ? 3 : pp === 2 ? 2 : 1;
    const before = this.teamLevel.slice();
    let matchOver = false;
    let aReset = false;
    const bankerAtA = this.banker >= 0 && this.level === ACE && this.teamLevel[this.banker] === ACE;
    if (bankerAtA && this.banker === w && gain >= 2) {
      matchOver = true; // 过 A
    } else {
      let skipGain = false;
      if (bankerAtA) {
        const b = this.banker;
        this.aFail[b] += 1;
        if (this.rules.aFailLimit > 0 && this.aFail[b] >= this.rules.aFailLimit) {
          this.teamLevel[b] = 0;
          this.aFail[b] = 0;
          aReset = true;
          if (b === w) skipGain = true;
        }
      }
      if (!skipGain) this.teamLevel[w] = Math.min(this.teamLevel[w] + gain, ACE);
      this.banker = w;
    }
    this.lastResult = {
      order, winTeam: w, gain, matchOver, levelsBefore: before, levelsAfter: this.teamLevel.slice(), aReset,
    };
    this.prevOrder = order;
    this.lastMove = null;
    if (matchOver) {
      this.winner = w;
      this.phase = Phase.MatchOver;
    } else {
      this.phase = Phase.RoundOver;
    }
  }

  nextRound() {
    if (this.phase === Phase.RoundOver) this.startRound();
    else if (this.phase === Phase.MatchOver) this.newMatch();
  }

  /** 一局结束后某队的奖励(赢方为正):升级数,过 A 记 3。 */
  roundReward(t) {
    const r = this.lastResult;
    if (!r) return 0;
    const v = r.matchOver ? 3 : r.gain;
    return r.winTeam === t ? v : -v;
  }
}
