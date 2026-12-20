// 对账:按 guandan-rl 导出的参考数据(tools/ref/gen_ref.py)逐步重放,JS 版必须给出
// 同样的发牌、合法出法(顺序也同)、状态 / 历史 / 出法特征(md5)、网络 Q 和 argmax、每局结果。
//
//   node test/check-ref.js [ref.jsonl(.gz),默认 test/data/ref-seed1.jsonl.gz] [--model models/rl-v1.16.1] [--no-net] [--max-dec N]

import fs from "node:fs";
import crypto from "node:crypto";
import readline from "node:readline";
import zlib from "node:zlib";
import { Game, Phase } from "../src/game.js";
import { Move } from "../src/moves.js";
import { encodeState, encodeHistory, encodeAction } from "../src/features.js";
import { loadQNet } from "../src/net.js";

const args = process.argv.slice(2);
const file = (args[0] && !args[0].startsWith("--") ? args[0] : null) || new URL("./data/ref-seed1.jsonl.gz", import.meta.url).pathname;
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i < 0 ? d : args[i + 1];
};
const useNet = !args.includes("--no-net");
const maxDec = Number(opt("--max-dec", Infinity));
const md5 = (b) => crypto.createHash("md5").update(b).digest("hex").slice(0, 16);
const net = useNet ? await loadQNet(opt("--model", new URL("../models/rl-v1.16.1", import.meta.url).pathname)) : null;

const st = { dec: 0, moves: 0, s: 0, h: 0, a: 0, qmax: 0, argmax: 0, nearTie: 0, deal: 0, round: 0, fail: 0 };
const fails = [];
const fail = (what) => {
  st.fail++;
  if (fails.length < 20) fails.push(what);
};
const sameMoves = (a, b) => a.length === b.length && a.every((m, i) => m[0] === b[i][0] && m[1] === b[i][1] &&
  m[2].length === b[i][2].length && m[2].every((c, j) => c === b[i][2][j]));
const handList = (h) => { const v = []; for (let t = 0; t < 54; t++) for (let k = 0; k < h[t]; k++) v.push(t); return v; };

let g = null;
let where = "";
const t0 = Date.now();
const raw = fs.createReadStream(file);
const rl = readline.createInterface({ input: file.endsWith(".gz") ? raw.pipe(zlib.createGunzip()) : raw });
for await (const line of rl) {
  if (!line) continue;
  const r = JSON.parse(line);
  if (r.ev === "match") {
    g = new Game(r.seed, { aFailLimit: r.a_fail_limit, tribute: true });
    where = `seed ${r.seed}`;
    continue;
  }
  if (r.ev === "deal") {
    const ok = r.level === g.level && r.current === g.current && r.phase === g.phase && r.anti === g.antiTribute &&
      r.hands.every((h, p) => JSON.stringify(h) === JSON.stringify(handList(g.hands[p]))) &&
      JSON.stringify(r.tribute) === JSON.stringify(g.tribute.map((t) => [t.from, t.to, t.card, t.isReturn]));
    if (ok) st.deal++; else fail(`${where} round ${g.roundNo}: deal differs`);
    continue;
  }
  if (r.ev === "round" || r.ev === "matchover") {
    const lr = g.lastResult;
    const mine = [lr.order, lr.winTeam, lr.gain, lr.matchOver, lr.levelsBefore, lr.levelsAfter, lr.aReset];
    const ok = JSON.stringify(mine) === JSON.stringify(r.result) &&
      (r.ev === "matchover" || (JSON.stringify(g.teamLevel) === JSON.stringify(r.levels) &&
        JSON.stringify(g.aFail) === JSON.stringify(r.a_fail) && g.banker === r.banker));
    if (ok) st.round++; else fail(`${where} round ${g.roundNo}: result ${JSON.stringify(mine)} vs ${JSON.stringify(r.result)}`);
    if (r.ev === "round") g.nextRound();
    continue;
  }
  if (r.ev !== "dec") continue;
  if (st.dec >= maxDec) break;
  st.dec++;
  const here = `${where} round ${g.roundNo} dec ${st.dec}`;
  if (g.current !== r.cur || g.phase !== r.phase) {
    fail(`${here}: turn/phase ${g.current}/${g.phase} vs ${r.cur}/${r.phase}`);
    break;
  }
  const moves = g.legalMoves();
  const mj = moves.map((m) => [m.kind, m.key, m.cards]);
  if (sameMoves(mj, r.moves)) st.moves++;
  else {
    fail(`${here}: moves differ (${mj.length} vs ${r.moves.length}) first diff ${JSON.stringify(mj.find((m, i) => JSON.stringify(m) !== JSON.stringify(r.moves[i])))}`);
    break;
  }
  const me = g.current;
  const s = encodeState(g, me);
  const h = encodeHistory(g, me);
  const acts = moves.map((m) => encodeAction(g, me, m));
  if (md5(s) === r.s) st.s++; else fail(`${here}: state features differ`);
  if (md5(h) === r.h) st.h++; else fail(`${here}: history features differ`);
  if (acts.every((a, i) => md5(a) === r.a[i])) st.a++; else fail(`${here}: action features differ (${acts.findIndex((a, i) => md5(a) !== r.a[i])})`);
  if (r.full) {
    const cmp = (name, mine, b64) => {
      const ref = Buffer.from(b64, "base64");
      const bad = [];
      for (let i = 0; i < ref.length; i++) if (ref[i] !== mine[i]) bad.push(i);
      if (bad.length) fail(`${here}: ${name} bits differ at ${bad.slice(0, 10)}`);
    };
    cmp("state", s, r.full.s);
    cmp("hist", h, r.full.h);
    const all = new Uint8Array(acts.length * acts[0].length);
    acts.forEach((a, i) => all.set(a, i * a.length));
    cmp("actions", all, r.full.a);
  }
  if (net) {
    const z = net.encodeZ(s, h);
    const q = net.scoreActions(z, acts);
    let d = 0;
    let best = 0;
    for (let i = 0; i < q.length; i++) {
      d = Math.max(d, Math.abs(q[i] - r.q[i]));
      if (q[i] > q[best]) best = i;
    }
    st.qmax = Math.max(st.qmax, d);
    if (best === r.net) st.argmax++;
    else {
      const sorted = [...r.q].sort((x, y) => y - x);
      if (sorted[0] - sorted[1] < 1e-4) st.nearTie++;
      else fail(`${here}: argmax ${best} vs ${r.net} (q gap ${(sorted[0] - sorted[1]).toExponential(2)})`);
    }
  }
  const [k, key, cards] = r.moves[r.pick];
  try {
    g.apply(new Move(k, key, cards));
  } catch (e) {
    fail(`${here}: apply failed ${e.message}`);
    break;
  }
}
st.sec = ((Date.now() - t0) / 1000).toFixed(1);
console.log(JSON.stringify(st));
for (const f of fails) console.log("FAIL", f);
process.exit(st.fail ? 1 : 0);
