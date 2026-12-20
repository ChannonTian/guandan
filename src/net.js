// guandan-rl 的 Q 网络前向(纯 JS,float32)。结构见 guandan-rl python/guandan/model.py:
//   z = state_mlp([state 位, LSTM(最近 hist_len 手历史).h])            (Linear+ReLU ×2)
//   Q(s, a) = head([z, action 位])                                      (Linear+ReLU ×(head_layers), Linear→1)
// 输入都是 0/1 位:第一层按「有 1 的列」累加,隐藏层跳过 ReLU 后的 0(和 Rust FastNet 同样的省法)。
// 权重由 tools/export_weights.py 导出:float16 小端 + JSON 清单。

import { STATE_DIM, ACTION_DIM, HIST_LEN, HIST_DIM, encodeState, encodeHistory, encodeAction } from "./features.js";

function f16ToF32Array(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i];
    const s = h & 0x8000 ? -1 : 1;
    const e = (h >> 10) & 0x1f;
    const f = h & 0x3ff;
    if (e === 0) out[i] = s * f * 2 ** -24;
    else if (e === 31) out[i] = f ? NaN : s * Infinity;
    else out[i] = s * (1 + f / 1024) * 2 ** (e - 15);
  }
  return out;
}

/** [nOut, nIn] 行主序 → [nIn, nOut](按输入列连续,便于稀疏累加)。 */
function transpose(w, nOut, nIn) {
  const t = new Float32Array(nOut * nIn);
  for (let o = 0; o < nOut; o++) {
    const row = o * nIn;
    for (let i = 0; i < nIn; i++) t[i * nOut + o] = w[row + i];
  }
  return t;
}

class Lin {
  constructor(w, b, nOut, nIn) {
    this.nOut = nOut;
    this.nIn = nIn;
    this.b = b;
    this.wt = transpose(w, nOut, nIn);
  }
  /** y += W[:, off + i] 对每个 bits[i] = 1。 */
  addBits(bits, n, off, y) {
    const no = this.nOut;
    const wt = this.wt;
    for (let i = 0; i < n; i++) {
      if (!bits[i]) continue;
      const r = (off + i) * no;
      for (let o = 0; o < no; o++) y[o] += wt[r + o];
    }
  }
  /** y += W[:, off + i] * x[i](跳过 0)。 */
  addSparse(x, n, off, y) {
    const no = this.nOut;
    const wt = this.wt;
    for (let i = 0; i < n; i++) {
      const a = x[i];
      if (a === 0) continue;
      const r = (off + i) * no;
      for (let o = 0; o < no; o++) y[o] += a * wt[r + o];
    }
  }
  /** y = W x + b */
  forward(x, y) {
    y.set(this.b);
    this.addSparse(x, this.nIn, 0, y);
  }
}

const relu = (x) => {
  for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0;
};
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

export class QNet {
  /** manifest:export_weights.py 的 JSON;blob:对应 .bin 的 ArrayBuffer。 */
  constructor(manifest, blob) {
    const cfg = manifest.config;
    if ((cfg.arch || "lstm") !== "lstm") throw new Error("only LSTM history encoder supported");
    this.cfg = cfg;
    const all = f16ToF32Array(new Uint16Array(blob));
    const T = {};
    for (const t of manifest.tensors) T[t.name] = { shape: t.shape, data: all.subarray(t.offset, t.offset + t.length) };
    const get = (n) => {
      if (!T[n]) throw new Error(`missing tensor ${n}`);
      return T[n];
    };
    this.L = cfg.lstm;
    this.histLen = cfg.hist_len ?? 24;
    this.sIn = cfg.sf ? STATE_DIM : 1550;
    this.aIn = cfg.sf ? ACTION_DIM : 413;
    // LSTM(PyTorch 门序 i, f, g, o)
    const L = this.L;
    const wih = get("lstm.weight_ih_l0");
    const whh = get("lstm.weight_hh_l0");
    const bias = new Float32Array(4 * L);
    const bih = get("lstm.bias_ih_l0").data;
    const bhh = get("lstm.bias_hh_l0").data;
    for (let i = 0; i < 4 * L; i++) bias[i] = bih[i] + bhh[i];
    this.lstmIn = new Lin(wih.data, bias, 4 * L, HIST_DIM);
    this.lstmHh = new Lin(whh.data, new Float32Array(4 * L), 4 * L, L);
    // state_mlp: Linear(sIn + L → h), ReLU, Linear(h → h), ReLU
    this.stateMlp = [];
    for (let k = 0; T[`state_mlp.${k}.weight`]; k += 2) {
      const w = get(`state_mlp.${k}.weight`);
      this.stateMlp.push(new Lin(w.data, get(`state_mlp.${k}.bias`).data, w.shape[0], w.shape[1]));
    }
    // head: head.0.{0,2,4,...} Linear+ReLU,head.1 Linear → 1
    this.head = [];
    for (let k = 0; T[`head.0.${k}.weight`]; k += 2) {
      const w = get(`head.0.${k}.weight`);
      this.head.push(new Lin(w.data, get(`head.0.${k}.bias`).data, w.shape[0], w.shape[1]));
    }
    const wl = get("head.1.weight");
    this.headOutW = wl.data;
    this.headOutB = get("head.1.bias").data[0];
    this.H = this.stateMlp[this.stateMlp.length - 1].nOut;
    if (this.stateMlp[0].nIn !== this.sIn + L) throw new Error("state_mlp input size mismatch");
    if (this.head[0].nIn !== this.H + this.aIn) throw new Error("head input size mismatch");
    // 零行 LSTM 步的门只有偏置 + W_hh h,按需算(补零前缀对所有人相同,可缓存)
    this._zeroPrefix = new Map();
  }

  /** 历史矩阵(HIST_LEN × HIST_DIM 位,最近的在后)→ LSTM 最后的 h。读最后 histLen 行(含补零行)。 */
  lstm(hist) {
    const L = this.L;
    const n = this.histLen;
    const start = HIST_LEN - n;
    // 前面连续的零行可以缓存
    let zeros = 0;
    while (zeros < n && isZeroRow(hist, (start + zeros) * HIST_DIM)) zeros++;
    let h, c;
    const cached = this._zeroPrefix.get(zeros);
    if (cached) {
      h = cached[0].slice();
      c = cached[1].slice();
    } else {
      h = new Float32Array(L);
      c = new Float32Array(L);
      const g = new Float32Array(4 * L);
      for (let t = 0; t < zeros; t++) this._step(null, 0, h, c, g);
      this._zeroPrefix.set(zeros, [h.slice(), c.slice()]);
    }
    const g = new Float32Array(4 * L);
    for (let t = zeros; t < n; t++) this._step(hist, (start + t) * HIST_DIM, h, c, g);
    return h;
  }

  _step(hist, off, h, c, g) {
    const L = this.L;
    g.set(this.lstmIn.b);
    if (hist) this.lstmIn.addBits(hist.subarray(off, off + HIST_DIM), HIST_DIM, 0, g);
    this.lstmHh.addSparse(h, L, 0, g);
    for (let j = 0; j < L; j++) {
      const ig = sigmoid(g[j]);
      const fg = sigmoid(g[L + j]);
      const gg = Math.tanh(g[2 * L + j]);
      const og = sigmoid(g[3 * L + j]);
      c[j] = fg * c[j] + ig * gg;
      h[j] = og * Math.tanh(c[j]);
    }
  }

  /** 状态编码 z(长 H)。 */
  encodeZ(stateBits, hist) {
    const h = this.lstm(hist);
    const l0 = this.stateMlp[0];
    let x = new Float32Array(l0.nOut);
    x.set(l0.b);
    l0.addBits(stateBits, this.sIn, 0, x);
    l0.addSparse(h, this.L, this.sIn, x);
    relu(x);
    for (let k = 1; k < this.stateMlp.length; k++) {
      const y = new Float32Array(this.stateMlp[k].nOut);
      this.stateMlp[k].forward(x, y);
      relu(y);
      x = y;
    }
    return x;
  }

  /** 每个出法的 Q(单位:3 级;×3 = 期望升级数)。 */
  scoreActions(z, actionBits) {
    const H = this.H;
    const l0 = this.head[0];
    const base = new Float32Array(l0.nOut);
    base.set(l0.b);
    l0.addSparse(z, H, 0, base);
    const q = new Float32Array(actionBits.length);
    for (let k = 0; k < actionBits.length; k++) {
      let x = base.slice();
      l0.addBits(actionBits[k], this.aIn, H, x);
      relu(x);
      for (let i = 1; i < this.head.length; i++) {
        const y = new Float32Array(this.head[i].nOut);
        this.head[i].forward(x, y);
        relu(y);
        x = y;
      }
      let s = this.headOutB;
      for (let i = 0; i < x.length; i++) s += this.headOutW[i] * x[i];
      q[k] = s;
    }
    return q;
  }

  /** 当前局面:合法出法和每个的 Q。 */
  evaluate(g) {
    const me = g.current;
    const moves = g.legalMoves();
    if (!moves.length) return { moves, q: new Float32Array(0) };
    const z = this.encodeZ(encodeState(g, me), encodeHistory(g, me));
    const acts = moves.map((m) => encodeAction(g, me, m));
    return { moves, q: this.scoreActions(z, acts) };
  }

  /** 只用网络:Q 最大的出法(一样大取第一个,同 numpy argmax)。 */
  choose(g) {
    const { moves, q } = this.evaluate(g);
    let best = 0;
    for (let i = 1; i < q.length; i++) if (q[i] > q[best]) best = i;
    return { move: moves[best], index: best, moves, q };
  }
}

function isZeroRow(hist, off) {
  for (let i = 0; i < HIST_DIM; i++) if (hist[off + i]) return false;
  return true;
}

/** Node:从文件加载(浏览器用 loadQNetFromUrl)。 */
export async function loadQNet(prefix) {
  const fs = await import("node:fs");
  const manifest = JSON.parse(fs.readFileSync(prefix + ".json", "utf8"));
  const buf = fs.readFileSync(prefix + ".bin");
  return new QNet(manifest, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

export async function loadQNetFromUrl(prefix) {
  const [m, b] = await Promise.all([fetch(prefix + ".json").then((r) => r.json()), fetchWeights(prefix)]);
  return new QNet(m, b);
}

// 权重优先取 .bin;取不到(有的托管只认文本类型)再取 base64 文本版 .bin.b64.txt(tools/b64-weights.sh 生成)。
async function fetchWeights(prefix) {
  const r = await fetch(prefix + ".bin").catch(() => null);
  if (r && r.ok) return r.arrayBuffer();
  const t = await fetch(prefix + ".bin.b64.txt").then((x) => {
    if (!x.ok) throw new Error("权重文件取不到:" + prefix + ".bin");
    return x.text();
  });
  const bin = atob(t.replace(/\s+/g, ""));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
