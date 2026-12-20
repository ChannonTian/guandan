"""Replay dumped DanKS decisions with native kernels on and off; count disagreements and time."""
import json, sys, time
import torch
sys.path.insert(0, "/home/user/gd/arena")
import danks_client as dc
from DanKS.retrieval import native_actor_core, native_cover
from DanKSPro import ProPolicy

torch.set_num_threads(1)
recs = [json.loads(l) for l in open(sys.argv[1])]
def run(native):
    if not native:
        native_actor_core.available = lambda: False
        native_cover.available = lambda: False
    pol = ProPolicy.from_checkpoints("/home/user/gd/weights/danks_v011.pt", enabled=False)
    out, t0 = [], time.time()
    for r in recs:
        p = dc.Player(pol, False, None, "x"); p.pos = r["pos"]; p.history = r["history"]
        out.append(p.act_play(r["msg"]))
    return out, (time.time() - t0) / len(recs)
mode = sys.argv[2]
out, t = run(mode == "native")
same = sum(a == r["idx"] for a, r in zip(out, recs))
print(mode, f"{t*1000:.0f} ms/decision", f"same as dumped {same}/{len(recs)}")
