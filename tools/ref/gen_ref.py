"""Reference decisions from guandan-rl (Rust engine + FastNet) for checking the JS port.

Plays whole matches with the given rules; every seat is the network (argmax of Q), with
probability --eps a uniformly random legal move instead (to reach odd positions). For every
decision it writes one JSON line: the moves list, md5 of the state / history / action feature
bytes, the network's Q for every move, and the move played. Round / match transitions are
written as their own lines. The JS side replays the same seeds (same xoshiro deck shuffles)
and must reproduce every line.

    python -I gen_ref.py --out ref.jsonl --matches 10 --seed0 1 --a-fail-limit 0
"""
import argparse
import base64
import hashlib
import json
import random

import numpy as np

from guandan import _core
from guandan.agents import GameAgent
from guandan.paths import default_model


def js(o):
    """bytes (pyo3 Vec<u8>) -> lists, recursively."""
    if isinstance(o, (bytes, bytearray)):
        return list(o)
    if isinstance(o, (list, tuple)):
        return [js(x) for x in o]
    return o


def h(b):
    return hashlib.md5(bytes(b)).hexdigest()[:16]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--matches", type=int, default=10)
    ap.add_argument("--seed0", type=int, default=1)
    ap.add_argument("--a-fail-limit", type=int, default=0)
    ap.add_argument("--eps", type=float, default=0.15)
    ap.add_argument("--full", type=int, default=40, help="decisions with full feature bytes (first match)")
    ap.add_argument("--max-rounds", type=int, default=40)
    args = ap.parse_args()
    agent = GameAgent(str(default_model()), "cpu", endgame=None)
    rnd = random.Random(12345)
    full_left = args.full
    with open(args.out, "w") as f:
        for mi in range(args.matches):
            seed = args.seed0 + mi
            g = _core.Game(seed, args.a_fail_limit, True)
            f.write(json.dumps({"ev": "match", "seed": seed, "a_fail_limit": args.a_fail_limit}) + "\n")
            rounds = 0
            while True:
                ph = g.phase
                if ph == 2:  # round over
                    f.write(json.dumps({"ev": "round", "result": js(g.last_result()), "levels": js(g.team_level),
                                        "a_fail": js(g.a_fail), "banker": g.banker}) + "\n")
                    rounds += 1
                    if rounds >= args.max_rounds:
                        break
                    g.next_round()
                    f.write(json.dumps({"ev": "deal", "level": g.level, "current": g.current, "phase": g.phase,
                                        "hands": [list(g.hand(p)) for p in range(4)], "tribute": [list(t) for t in g.tribute()],
                                        "anti": g.anti_tribute}) + "\n")
                    continue
                if ph == 3:
                    f.write(json.dumps({"ev": "matchover", "result": js(g.last_result()), "winner": g.winner}) + "\n")
                    break
                if rounds == 0 and not g.history() and g.phase == 1 and g.is_leading and g.passes == 0 \
                        and sum(g.hand_counts()) == 108:
                    f.write(json.dumps({"ev": "deal", "level": g.level, "current": g.current, "phase": ph,
                                        "hands": [list(g.hand(p)) for p in range(4)], "tribute": [list(t) for t in g.tribute()],
                                        "anti": g.anti_tribute}) + "\n")
                moves, q, _ = agent._forward(g)
                s, hh, a, n = g.encode()
                net = int(np.argmax(q))
                pick = rnd.randrange(len(moves)) if (len(moves) > 1 and rnd.random() < args.eps) else net
                rec = {"ev": "dec", "cur": g.current, "phase": ph, "moves": [[m[0], m[1], list(m[2])] for m in moves],
                       "s": h(s), "h": h(hh), "a": [h(bytes(a)[i * (len(a) // n):(i + 1) * (len(a) // n)]) for i in range(n)],
                       "q": [round(float(x), 6) for x in q], "net": net, "pick": pick}
                if full_left > 0:
                    rec["full"] = {k: base64.b64encode(bytes(v)).decode() for k, v in (("s", s), ("h", hh), ("a", a))}
                    full_left -= 1
                f.write(json.dumps(rec) + "\n")
                k, key, cards = moves[pick]
                g.apply(k, key, list(cards))


if __name__ == "__main__":
    main()
