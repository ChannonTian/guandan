"""Export the playing part of a guandan-rl checkpoint (LSTM, state MLP, Q head) for the JS
engine: one little-endian float16 blob plus a JSON manifest (config, tensor names, shapes,
offsets). Auxiliary heads (belief, oracle_head, ntp) are training / search only: dropped.

    python -I export_weights.py <checkpoint.pt> <out_prefix>   ->  <out_prefix>.bin / .json
"""
import json
import sys

import numpy as np
import torch

KEEP = ("lstm.", "state_mlp.", "head.")


def main():
    src, out = sys.argv[1], sys.argv[2]
    ck = torch.load(src, map_location="cpu", weights_only=False)
    cfg, sd = ck["config"], ck["state_dict"]
    if cfg.get("arch", "lstm") != "lstm":
        raise SystemExit("only the LSTM history encoder is supported")
    tensors, blobs, off = [], [], 0
    for k, v in sd.items():
        if not k.startswith(KEEP):
            continue
        a = v.detach().to(torch.float16).numpy().astype("<f2")
        tensors.append({"name": k, "shape": list(a.shape), "offset": off, "length": int(a.size)})
        blobs.append(a.tobytes())
        off += a.size
    meta = {k: v for k, v in (ck.get("meta") or {}).items() if isinstance(v, (str, int, float, bool))}
    manifest = {"format": "guandan-js-weights-1", "dtype": "float16", "config": cfg, "tensors": tensors,
                "source": src.split("/")[-1], "meta": meta}
    with open(out + ".bin", "wb") as f:
        f.write(b"".join(blobs))
    with open(out + ".json", "w") as f:
        json.dump(manifest, f, indent=1)
    print(f"{len(tensors)} tensors, {off} params, {off * 2 / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
