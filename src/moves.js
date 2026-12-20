// 牌型:一组牌的全部解释(验证真人出牌)与合法出牌生成(给 AI)。
// 移植自 guandan-rl src/moves.rs。生成顺序、去重排序、选哪几张同点牌都与原版一致 ——
// 网络给每个合法出法打分,列表顺序不同就对不上账。

import {
  SJ, BJ, ACE, rankOf, suitOf, ctype, wildType, strength, seqRank, handFromCards,
} from "./cards.js";

export const Kind = Object.freeze({
  Pass: 0,
  Single: 1,
  Pair: 2,
  Triple: 3,
  FullHouse: 4, // 三带二
  Straight: 5, // 顺子(5 张)
  Tube: 6, // 三连对(木板)
  Plate: 7, // 钢板(二连三)
  Bomb: 8, // 4..10 张同点
  StraightFlush: 9, // 同花顺
  JokerBomb: 10, // 四大天王
  Tribute: 11, // 还贡(阶段动作)
});
export const NUM_KINDS = 12;
export const KIND_NAMES = ["不出", "单张", "对子", "三同张", "三带二", "顺子", "三连对", "钢板", "炸弹", "同花顺", "天王炸", "还贡"];

/**
 * 一手牌。key 用来比同牌型大小:
 * 单张 / 对子 / 三张 / 三带二 / 炸弹 = 点数强度(三带二看三张);顺子 / 三连对 / 钢板 / 同花顺 = 起始位置(0 = A 当 1)。
 */
export class Move {
  constructor(kind, key, cards) {
    this.kind = kind;
    this.key = key;
    this.cards = cards.slice().sort((a, b) => a - b);
  }
  static pass() {
    return new Move(Kind.Pass, 0, []);
  }
  isPass() {
    return this.kind === Kind.Pass;
  }
  isBomb() {
    return this.kind === Kind.Bomb || this.kind === Kind.StraightFlush || this.kind === Kind.JokerBomb;
  }
  /** 炸弹档位:4 张 0,5 张 1,同花顺 2,6 张 3 … 10 张 7,天王炸 8。 */
  bombClass() {
    switch (this.kind) {
      case Kind.Bomb: {
        const n = this.cards.length;
        return n <= 5 ? n - 4 : n - 3;
      }
      case Kind.StraightFlush:
        return 2;
      case Kind.JokerBomb:
        return 8;
      default:
        return 0;
    }
  }
  power() {
    return this.bombClass() * 32 + this.key;
  }
  /** 能不能压 prev。 */
  beats(prev) {
    if (this.isPass() || this.kind === Kind.Tribute) return false;
    if (prev.isPass()) return true;
    if (this.isBomb()) return prev.isBomb() ? this.power() > prev.power() : true;
    return this.kind === prev.kind && this.key > prev.key && this.cards.length === prev.cards.length;
  }
  nwild(level) {
    const w = wildType(level);
    let n = 0;
    for (const c of this.cards) if (c === w) n++;
    return n;
  }
  /** 与 Rust derive(Ord) 相同的全序:牌型,key,牌(逐张比,短的在前)。 */
  static cmp(a, b) {
    if (a.kind !== b.kind) return a.kind - b.kind;
    if (a.key !== b.key) return a.key - b.key;
    const n = Math.min(a.cards.length, b.cards.length);
    for (let i = 0; i < n; i++) if (a.cards[i] !== b.cards[i]) return a.cards[i] - b.cards[i];
    return a.cards.length - b.cards.length;
  }
  equals(b) {
    return Move.cmp(this, b) === 0;
  }
  toJSON() {
    return [this.kind, this.key, this.cards];
  }
  describe(level) {
    switch (this.kind) {
      case Kind.Pass:
        return "不出";
      case Kind.Straight:
      case Kind.Tube:
      case Kind.Plate:
      case Kind.StraightFlush: {
        const len = this.kind === Kind.Tube ? 3 : this.kind === Kind.Plate ? 2 : 5;
        return `${KIND_NAMES[this.kind]} ${RANK_NAMES_SEQ(this.key)}-${RANK_NAMES_SEQ(this.key + len - 1)}`;
      }
      case Kind.JokerBomb:
        return "天王炸";
      case Kind.Bomb:
        return `${this.cards.length}张${RANK_NAMES[rankFromStrength(this.key, level)]}炸弹`;
      case Kind.Tribute:
        return `还贡 ${this.cards[0]}`;
      default:
        return `${KIND_NAMES[this.kind]} ${RANK_NAMES[rankFromStrength(this.key, level)]}`;
    }
  }
}

const RANK_NAMES = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A", "SJ", "BJ"];
const RANK_NAMES_SEQ = (pos) => RANK_NAMES[seqRank(pos)];

export function rankFromStrength(key, level) {
  if (key >= 14) return key - 1;
  if (key === 13) return level;
  return key;
}

/** 生成器用的手牌摘要。 */
export class Info {
  constructor(hand, level) {
    const wt = wildType(level);
    this.level = level;
    this.cnt = new Uint8Array(13); // 每个点数的自然张数(不含逢人配)
    this.sc = Array.from({ length: 13 }, () => new Uint8Array(4)); // [点数][花色]
    this.w = 0; // 逢人配张数
    for (let t = 0; t < 52; t++) {
      const c = hand[t];
      if (c === 0) continue;
      if (t === wt) {
        this.w += c;
      } else {
        const r = rankOf(t);
        this.sc[r][suitOf(t)] += c;
        this.cnt[r] += c;
      }
    }
    this.sj = hand[SJ];
    this.bj = hand[BJ];
    // sfm[r][s]:这张牌属于一个可能的同花顺(挑同点牌时尽量不拆)
    this.sfm = Array.from({ length: 13 }, () => [false, false, false, false]);
    for (let s = 0; s < 4; s++) {
      for (let p = 0; p <= 9; p++) {
        let missing = 0;
        for (let i = 0; i < 5; i++) if (this.sc[seqRank(p + i)][s] === 0) missing++;
        if (missing <= this.w) {
          for (let i = 0; i < 5; i++) {
            const r = seqRank(p + i);
            if (this.sc[r][s] > 0) this.sfm[r][s] = true;
          }
        }
      }
    }
  }
}

/** 挑某点数的具体牌:优先不属于可能同花顺的花色(保住同花顺)。 */
class Picker {
  constructor(info) {
    this.info = info;
    this.used = Array.from({ length: 13 }, () => new Uint8Array(4));
  }
  take(r, k, out) {
    for (let n = 0; n < k; n++) {
      let best = -1;
      let bestScore = 0;
      for (let s = 0; s < 4; s++) {
        const avail = this.info.sc[r][s] - this.used[r][s];
        if (avail <= 0) continue;
        const score = (this.info.sfm[r][s] ? 1 : 0) * 10 - avail;
        if (best < 0 || score < bestScore) {
          best = s;
          bestScore = score;
        }
      }
      if (best < 0) throw new Error("picker: no card available");
      this.used[r][best]++;
      out.push(ctype(r, best));
    }
  }
}

function wilds(level, k, out) {
  for (let i = 0; i < k; i++) out.push(wildType(level));
}

function sameRankMove(info, r, n, kind) {
  const c = info.cnt[r];
  const nat = Math.min(c, n);
  const need = n - nat;
  if (need > info.w || (nat === 0 && r !== info.level)) return null;
  const cards = [];
  new Picker(info).take(r, nat, cards);
  wilds(info.level, need, cards);
  return new Move(kind, strength(r, info.level), cards);
}

export function genSingles(info, out) {
  for (let r = 0; r < 13; r++) {
    const m = sameRankMove(info, r, 1, Kind.Single);
    if (m) out.push(m);
  }
  if (info.sj > 0) out.push(new Move(Kind.Single, 14, [SJ]));
  if (info.bj > 0) out.push(new Move(Kind.Single, 15, [BJ]));
}

export function genPairs(info, out) {
  for (let r = 0; r < 13; r++) {
    const m = sameRankMove(info, r, 2, Kind.Pair);
    if (m) out.push(m);
  }
  if (info.sj >= 2) out.push(new Move(Kind.Pair, 14, [SJ, SJ]));
  if (info.bj >= 2) out.push(new Move(Kind.Pair, 15, [BJ, BJ]));
}

export function genTriples(info, out) {
  for (let r = 0; r < 13; r++) {
    const m = sameRankMove(info, r, 3, Kind.Triple);
    if (m) out.push(m);
  }
}

export function genBombs(info, out) {
  for (let r = 0; r < 13; r++) {
    const c = info.cnt[r];
    if (c === 0) continue;
    const total = Math.min(c + info.w, 10);
    for (let size = 4; size <= total; size++) {
      const nat = Math.min(c, size);
      const need = size - nat;
      const cards = [];
      new Picker(info).take(r, nat, cards);
      wilds(info.level, need, cards);
      out.push(new Move(Kind.Bomb, strength(r, info.level), cards));
    }
  }
  genStraightFlushes(info, out);
  if (info.sj === 2 && info.bj === 2) out.push(new Move(Kind.JokerBomb, 0, [SJ, SJ, BJ, BJ]));
}

export function genStraightFlushes(info, out) {
  for (let s = 0; s < 4; s++) {
    for (let p = 0; p <= 9; p++) {
      let need = 0;
      for (let i = 0; i < 5; i++) if (info.sc[seqRank(p + i)][s] === 0) need++;
      if (need > info.w) continue;
      const cards = [];
      for (let i = 0; i < 5; i++) {
        const r = seqRank(p + i);
        if (info.sc[r][s] > 0) cards.push(ctype(r, s));
      }
      wilds(info.level, need, cards);
      out.push(new Move(Kind.StraightFlush, p, cards));
    }
  }
}

export function genFullHouses(info, out) {
  const triples = []; // [rank, natural used, wilds]
  for (let r = 0; r < 13; r++) {
    const c = info.cnt[r];
    if (c === 0) continue;
    const nat = Math.min(c, 3);
    const need = 3 - nat;
    if (need <= info.w) triples.push([r, nat, need]);
  }
  const pairs = []; // [rank | 13 小王 | 14 大王 | 255 两张逢人配, natural used, wilds]
  for (let r = 0; r < 13; r++) {
    const c = info.cnt[r];
    if (c >= 2) pairs.push([r, 2, 0]);
    else if (c === 1 && info.w >= 1) pairs.push([r, 1, 1]);
  }
  if (info.w >= 2) pairs.push([255, 0, 2]);
  if (info.sj >= 2) pairs.push([13, 2, 0]);
  if (info.bj >= 2) pairs.push([14, 2, 0]);
  for (const [tr, tn, tw] of triples) {
    for (const [pr, pn, pw] of pairs) {
      if (pr === tr || tw + pw > info.w) continue;
      const cards = [];
      const pk = new Picker(info);
      pk.take(tr, tn, cards);
      if (pr === 13) cards.push(SJ, SJ);
      else if (pr === 14) cards.push(BJ, BJ);
      else if (pr !== 255) pk.take(pr, pn, cards);
      wilds(info.level, tw + pw, cards);
      out.push(new Move(Kind.FullHouse, strength(tr, info.level), cards));
    }
  }
}

function genSequences(info, kind, width, mult, out) {
  const maxStart = 14 - width; // 位置 0..=13
  for (let p = 0; p <= maxStart; p++) {
    let need = 0;
    for (let i = 0; i < width; i++) need += Math.max(0, mult - info.cnt[seqRank(p + i)]);
    if (need > info.w) continue;
    const cards = [];
    const pk = new Picker(info);
    for (let i = 0; i < width; i++) {
      const r = seqRank(p + i);
      pk.take(r, Math.min(info.cnt[r], mult), cards);
    }
    wilds(info.level, need, cards);
    out.push(new Move(kind, p, cards));
  }
}

export const genStraights = (info, out) => genSequences(info, Kind.Straight, 5, 1, out);
export const genTubes = (info, out) => genSequences(info, Kind.Tube, 3, 2, out);
export const genPlates = (info, out) => genSequences(info, Kind.Plate, 2, 3, out);

/** 全部合法出法。prev = 要压的牌(领出时 null)。跟牌时第一个是「不出」,其余按全序排好、去重。 */
export function legalMoves(hand, level, prev) {
  const info = new Info(hand, level);
  let out = [];
  if (!prev) {
    genSingles(info, out);
    genPairs(info, out);
    genTriples(info, out);
    genFullHouses(info, out);
    genStraights(info, out);
    genTubes(info, out);
    genPlates(info, out);
    genBombs(info, out);
  } else {
    out.push(Move.pass());
    const tmp = [];
    if (!prev.isBomb()) {
      switch (prev.kind) {
        case Kind.Single: genSingles(info, tmp); break;
        case Kind.Pair: genPairs(info, tmp); break;
        case Kind.Triple: genTriples(info, tmp); break;
        case Kind.FullHouse: genFullHouses(info, tmp); break;
        case Kind.Straight: genStraights(info, tmp); break;
        case Kind.Tube: genTubes(info, tmp); break;
        case Kind.Plate: genPlates(info, tmp); break;
        default: break;
      }
    }
    genBombs(info, tmp);
    for (const m of tmp) if (m.beats(prev)) out.push(m);
  }
  const start = out.length > 0 && out[0].isPass() ? 1 : 0;
  const rest = out.slice(start).sort(Move.cmp);
  const ded = [];
  for (const m of rest) if (ded.length === 0 || !ded[ded.length - 1].equals(m)) ded.push(m);
  return out.slice(0, start).concat(ded);
}

/** 一组确定的牌的全部解释(验证真人出牌用)。 */
export function classify(cards, level) {
  const n = cards.length;
  const res = [];
  if (n === 0 || n > 10) return res;
  const hand = handFromCards(cards);
  for (let i = 0; i < 54; i++) if (hand[i] > 2) return res;
  const info = new Info(hand, level);
  const jokers = info.sj + info.bj;
  const ranks = [];
  for (let r = 0; r < 13; r++) if (info.cnt[r] > 0) ranks.push(r);
  const mk = (kind, key) => new Move(kind, key, cards);

  if (n === 4 && info.sj === 2 && info.bj === 2) res.push(mk(Kind.JokerBomb, 0));
  if (jokers === 0 && ranks.length <= 1) {
    const r = ranks.length ? ranks[0] : level;
    const key = strength(r, level);
    if (n === 1) res.push(mk(Kind.Single, key));
    else if (n === 2) res.push(mk(Kind.Pair, key));
    else if (n === 3) res.push(mk(Kind.Triple, key));
    else if (n >= 4 && n <= 10) res.push(mk(Kind.Bomb, key));
  }
  if (jokers === n && n <= 2 && (info.sj === 0 || info.bj === 0)) {
    const key = info.sj > 0 ? 14 : 15;
    res.push(mk(n === 1 ? Kind.Single : Kind.Pair, key));
  }
  if (n === 5) {
    // 三带二
    const keys = [];
    if (!(info.sj > 0 && info.bj > 0)) {
      for (let t = 0; t < 13; t++) {
        for (let pr = 0; pr < 15; pr++) {
          if (pr === t) continue;
          if (ranks.some((x) => x !== t && x !== pr)) continue;
          if (info.sj > 0 && !(pr === 13 && info.sj === 2)) continue;
          if (info.bj > 0 && !(pr === 14 && info.bj === 2)) continue;
          const ct = info.cnt[t];
          const cp = pr < 13 ? info.cnt[pr] : pr === 13 ? info.sj : info.bj;
          if (pr >= 13 && cp !== 2) continue;
          if (ct > 3 || cp > 2 || ct === 0) continue;
          if (3 - ct + (2 - cp) === info.w) {
            const k = strength(t, level);
            if (!keys.includes(k)) keys.push(k);
          }
        }
      }
    }
    for (const k of keys) res.push(mk(Kind.FullHouse, k));
    // 顺子 / 同花顺
    if (jokers === 0 && ranks.every((r) => info.cnt[r] === 1)) {
      const suits = [0, 1, 2, 3].filter((s) => ranks.some((r) => info.sc[r][s] > 0));
      for (let p = 0; p <= 9; p++) {
        const seq = [0, 1, 2, 3, 4].map((i) => seqRank(p + i));
        if (ranks.every((r) => seq.includes(r))) {
          res.push(mk(Kind.Straight, p));
          if (suits.length === 1) res.push(mk(Kind.StraightFlush, p));
        }
      }
    }
  }
  if (n === 6 && jokers === 0) {
    for (const [kind, width, mult] of [[Kind.Tube, 3, 2], [Kind.Plate, 2, 3]]) {
      for (let p = 0; p <= 14 - width; p++) {
        const seq = [];
        for (let i = 0; i < width; i++) seq.push(seqRank(p + i));
        if (!ranks.every((r) => seq.includes(r))) continue;
        if (seq.some((r) => info.cnt[r] > mult)) continue;
        let need = 0;
        for (const r of seq) need += mult - info.cnt[r];
        if (need === info.w) res.push(mk(kind, p));
      }
    }
  }
  res.sort(Move.cmp);
  const ded = [];
  for (const m of res) if (ded.length === 0 || !ded[ded.length - 1].equals(m)) ded.push(m);
  return ded;
}

export { ACE };
