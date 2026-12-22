// AI 线程:持有网络和一份镜像牌局(同一个种子 + 同一串动作重放,和主线程逐步相同)。
// 请求 {id, op:'choose'|'rank', seed, rules, log} → 回 {id, move} 或 {id, moves:[...] 按 Q 从大到小}。
import { Game } from "../src/game.js";
import { Move } from "../src/moves.js";
import { loadQNetFromUrl } from "../src/net.js";
import { encodeState, encodeHistory, encodeAction } from "../src/features.js";

let net = null;
let game = null;
let key = "";
let applied = 0;

const ready = (async () => {
  const t0 = performance.now();
  net = await loadQNetFromUrl(new URL("../models/rl-v1.16.1", import.meta.url).href);
  postMessage({ op: "ready", ms: Math.round(performance.now() - t0) });
})().catch((e) => postMessage({ op: "error", error: String(e) }));

function sync(seed, rules, log) {
  const k = seed + "|" + JSON.stringify(rules);
  if (k !== key || log.length < applied) {
    game = new Game(seed, rules);
    key = k;
    applied = 0;
  }
  for (; applied < log.length; applied++) {
    const a = log[applied];
    if (a === "n") game.nextRound();
    else game.apply(new Move(a[0], a[1], a[2]));
  }
}

const enc = (m) => [m.kind, m.key, m.cards];

onmessage = async (e) => {
  const { id, op, seed, rules, log } = e.data;
  await ready;
  try {
    sync(seed, rules, log);
    const t0 = performance.now();
    if (op === "choose") {
      const { move, moves } = net.choose(game);
      postMessage({ id, move: enc(move), n: moves.length, ms: performance.now() - t0 });
    } else if (op === "rank") {
      // 全部合法出法按 Q 从大到小,带 Q(网络输出 = 预计升级数 / 3)
      const { moves, q } = net.evaluate(game);
      const idx = moves.map((_, i) => i).sort((a, b) => q[b] - q[a]);
      postMessage({ id, moves: idx.map((i) => enc(moves[i])), q: idx.map((i) => q[i]), ms: performance.now() - t0 });
    } else if (op === "score") {
      // 给定的几手(可以是合法出法以外的花色组合)各自的 Q
      const me = game.current;
      const z = net.encodeZ(encodeState(game, me), encodeHistory(game, me));
      const ms = e.data.moves.map((a) => new Move(a[0], a[1], a[2]));
      const q = net.scoreActions(z, ms.map((m) => encodeAction(game, me, m)));
      postMessage({ id, q: [...q], ms: performance.now() - t0 });
    }
  } catch (err) {
    key = ""; // 下次重建
    postMessage({ id, error: String(err && err.stack || err) });
  }
};
