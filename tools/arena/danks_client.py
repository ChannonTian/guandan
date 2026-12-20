"""DanKS V3 (DanKS-Train weights) as a client of the national GuanDan AI competition referee
(WebSocket + JSON on ws://127.0.0.1:23456/game/<name>).

Play decisions: DanKSPro.ProPolicy.act on the referee's own legal list (enhanced=False -> the
plain V3 network argmax over its top-10 retrieved candidates; --enhanced -> + asset gate and
equivalent-play rules). DanKS has no learned tribute / return policy: tribute takes the
referee's first offer (it only offers the largest cards), return uses a simple rule (lowest
card that is not part of a pair or bigger).

The referee names sequences (Straight, StraightFlush, ThreePair, TwoTrips) by their LOWEST
rank, DanKS's engine by the HIGHEST; actions and history are converted before the policy.

    python danks_client.py --name dk0 --checkpoint danks_v011.pt [--enhanced] [--log rounds.jsonl]
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import sys
import time
from collections import Counter

import torch
import websocket

from DanKSPro import ProPolicy
from DanKSPro.adapter import policy_cards, public_context, wire_actions

SEQ_LEN = {"Straight": 5, "StraightFlush": 5, "ThreePair": 3, "TwoTrips": 2}
LOW_ORDER = "A23456789TJQKA"
RANKS = "23456789TJQKA"
DUMP = os.environ.get("DANKS_DUMP")


def to_danks(action):
    """Referee [kind, rank, cards] -> DanKS naming (sequences by highest rank)."""
    if not isinstance(action, (list, tuple)) or len(action) != 3:
        return action
    kind, rank, cards = action
    n = SEQ_LEN.get(kind)
    if n and rank in RANKS:
        lo = 0 if rank == "A" else RANKS.index(rank) + 1
        hi = lo + n - 1
        if hi >= len(LOW_ORDER):
            raise ValueError(f"bad sequence {action}")
        rank = LOW_ORDER[hi]
    return [kind, rank, cards]


class Player:
    def __init__(self, policy, enhanced, log_path, name):
        self.policy, self.enhanced, self.log_path, self.name = policy, enhanced, log_path, name
        self.pos = None
        self.stats = {"decisions": 0, "errors": 0, "rounds": 0, "ms": 0.0}
        self.history = []

    def act_play(self, msg):
        actions_raw = msg["actionList"]
        if len(actions_raw) == 1:
            return 0
        try:
            t0 = time.time()
            actions = wire_actions([to_danks(a) for a in actions_raw])
            gp = msg.get("greaterPos", -1)
            ga = msg.get("greaterAction")
            obs = dict(seat=self.pos,
                       public_counts=[int(pi["rest"]) for pi in msg["publicInfo"]],
                       rank=msg["curRank"],
                       greater_pos=gp if gp is not None else -1,
                       greater_action=to_danks(ga) if ga else None)
            hist = [dict(curPos=h["curPos"], curAction=to_danks(h["curAction"])) for h in self.history]
            context, events = public_context(obs, hist, actions)
            hand = policy_cards(msg["handCards"])
            idx, _rec = self.policy.act(hand, context, actions, history=events, enhanced=self.enhanced)
            if DUMP:
                with open(DUMP, "a") as f:
                    f.write(json.dumps(dict(pos=self.pos, msg=msg, history=self.history, idx=int(idx))) + "\n")
            self.stats["decisions"] += 1
            self.stats["ms"] += (time.time() - t0) * 1000
            return int(idx)
        except Exception as e:  # noqa: BLE001
            self.stats["errors"] += 1
            print(f"[{self.name}] policy error: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
            # fallback: first non-PASS when leading, else PASS
            return 0

    def act_back(self, msg):
        actions = msg["actionList"]
        if len(actions) <= 1:
            return 0
        hand = msg["handCards"]
        cnt = Counter(c[1] for c in hand if c not in ("SB", "HR"))
        lvl = msg["curRank"]

        def key(i):
            c = actions[i][2][0]
            r = c[1]
            v = RANKS.index(r) if r in RANKS else 99
            return (r == lvl, cnt[r] > 1, v)
        return min(range(len(actions)), key=key)

    def write(self, rec):
        if not self.log_path:
            return
        rec.update(client=self.name, t=round(time.time(), 1))
        with open(self.log_path, "a") as f:
            f.write(json.dumps(rec) + "\n")

    def on_message(self, msg):
        typ, stage = msg.get("type"), msg.get("stage")
        if typ == "notify":
            if stage == "beginning":
                self.pos = msg["myPos"]
                self.history = []
            elif stage == "play":
                self.history.append(dict(curPos=msg["curPos"], curAction=copy.deepcopy(msg["curAction"])))
            elif stage == "episodeOver":
                self.stats["rounds"] += 1
                self.history = []
                # memo caches only (results unchanged); unbounded otherwise -> ~1 GB per client
                self.policy.ranker.partitioner.clear_cache()
                order = msg["order"]
                first = order[0]
                gain = {1: 3, 2: 2, 3: 1}[order.index((first + 2) % 4)]
                win = (first & 1) == (self.pos & 1)
                self.write({"event": "round", "pos": self.pos, "order": order, "rank": msg.get("curRank"),
                            "win": win, "levels": gain if win else -gain})
            elif stage == "gameResult":
                self.write({"event": "gameResult", "victoryNum": msg["victoryNum"], "pos": self.pos})
            return None
        if typ == "act":
            if stage == "play":
                return self.act_play(msg)
            if stage == "back":
                return self.act_back(msg)
            return 0
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", default="danks")
    ap.add_argument("--url", default="ws://127.0.0.1:23456/game/")
    ap.add_argument("--checkpoint", required=True)
    ap.add_argument("--enhanced", action="store_true")
    ap.add_argument("--log", default=os.environ.get("ARENA_ROUND_LOG"))
    args = ap.parse_args()
    torch.set_num_threads(1)
    policy = ProPolicy.from_checkpoints(args.checkpoint, enabled=args.enhanced)
    player = Player(policy, args.enhanced, args.log, args.name)
    ws = websocket.create_connection(args.url + args.name, timeout=None)
    try:
        while True:
            raw = ws.recv()
            if not raw:
                break
            msg = json.loads(raw)
            idx = player.on_message(msg)
            if idx is not None:
                ws.send(json.dumps({"actIndex": int(idx)}))
            if msg.get("stage") == "gameResult":
                break
    except (websocket.WebSocketConnectionClosedException, ConnectionError):
        pass
    finally:
        print(f"[{args.name}] {player.stats}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
