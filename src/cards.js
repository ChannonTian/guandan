// 牌的基本表示(移植自 guandan-rl src/cards.rs,编号与它逐一相同,网络特征依赖这些编号)。
//
// 牌种 0..54:点数 r(0 = "2" … 8 = "10",9 = J,10 = Q,11 = K,12 = A)、花色 s(0 黑桃 1 红桃
// 2 梅花 3 方块)→ 牌种 = r * 4 + s;52 = 小王,53 = 大王。两副牌,所以一手牌按牌种记张数(0..2)。

export const SJ = 52;
export const BJ = 53;
export const HEARTS = 1;
export const ACE = 12;

export const rankOf = (t) => (t >= 52 ? t - 52 + 13 : t >> 2);
export const suitOf = (t) => (t >= 52 ? 4 : t & 3);
export const ctype = (rank, suit) => rank * 4 + suit;
/** 逢人配:当前级数的红桃牌。 */
export const wildType = (level) => level * 4 + HEARTS;

/** 单张 / 对子 / 三张 / 炸弹比较用的点数强度:2..A → 0..12,级牌 13,小王 14,大王 15。 */
export function strength(rank, level) {
  if (rank >= 13) return rank + 1;
  if (rank === level) return 13;
  return rank;
}

/** 无空档的强度下标 0..14:非级牌 0..11,级牌 12,小王 13,大王 14。 */
export function sidx(rank, level) {
  if (rank >= 13) return rank;
  if (rank === level) return 12;
  return rank < level ? rank : rank - 1;
}

/** 连牌位置 → 自然点数。位置 0 是 A(当 1),1..13 是 2..A。 */
export const seqRank = (pos) => (pos === 0 ? ACE : pos - 1);

export const newHand = () => new Uint8Array(54);

export function handCount(h) {
  let n = 0;
  for (let i = 0; i < 54; i++) n += h[i];
  return n;
}

export function handFromCards(cards) {
  const h = new Uint8Array(54);
  for (const c of cards) h[c]++;
  return h;
}

export function handContains(h, cards) {
  const need = handFromCards(cards);
  for (let i = 0; i < 54; i++) if (h[i] < need[i]) return false;
  return true;
}

export function handToVec(h) {
  const v = [];
  for (let t = 0; t < 54; t++) for (let k = 0; k < h[t]; k++) v.push(t);
  return v;
}

export const RANK_NAMES = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A", "SJ", "BJ"];
export const SUIT_NAMES = ["♠", "♥", "♣", "♦", ""];

export function cardName(t) {
  const r = rankOf(t);
  if (r >= 13) return r === 13 ? "小王" : "大王";
  return SUIT_NAMES[suitOf(t)] + RANK_NAMES[r];
}

// xoshiro256** 随机数(与 Rust 版逐位相同:同一个种子发出同样的牌,对账要用)。
const M64 = (1n << 64n) - 1n;
const rotl = (x, k) => ((x << k) | (x >> (64n - k))) & M64;

export class Rng {
  constructor(seed) {
    let z = (BigInt.asUintN(64, BigInt(seed)) + 0x9e3779b97f4a7c15n) & M64;
    this.s = [0n, 0n, 0n, 0n];
    for (let i = 0; i < 4; i++) {
      z = (z + 0x9e3779b97f4a7c15n) & M64;
      let v = z;
      v = ((v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n) & M64;
      v = ((v ^ (v >> 27n)) * 0x94d049bb133111ebn) & M64;
      this.s[i] = v ^ (v >> 31n);
    }
  }

  nextU64() {
    const s = this.s;
    const result = (rotl((s[1] * 5n) & M64, 7n) * 9n) & M64;
    const t = (s[1] << 17n) & M64;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 45n);
    return result;
  }

  /** 0..n-1(n 为普通整数)。 */
  below(n) {
    if (n === 0) return 0;
    return Number(this.nextU64() % BigInt(n));
  }

  shuffle(v) {
    for (let i = v.length - 1; i >= 1; i--) {
      const j = this.below(i + 1);
      const x = v[i];
      v[i] = v[j];
      v[j] = x;
    }
  }

  uniform() {
    return Number(this.nextU64() >> 11n) / 2 ** 53;
  }
}
