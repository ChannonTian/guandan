"""guandan-rl's arena.py with extra opponents: danks / danks-pro (DanKS-Train weights)."""
import os, sys
GD = "/home/user/gd"
sys.path.insert(0, f"{GD}/guandan-rl/packaging/arena")
import arena  # noqa: E402

_orig = arena.opp_cmd
def opp_cmd(opp, name, ext):
    if opp in ("danks", "danks-pro"):
        cmd = [f"{GD}/.venv-danks/bin/python", f"{GD}/arena/danks_client.py", "--name", name,
               "--checkpoint", os.environ.get("DANKS_CKPT", f"{GD}/weights/danks_v011.pt")]
        return cmd + (["--enhanced"] if opp == "danks-pro" else [])
    return _orig(opp, name, ext)
arena.opp_cmd = opp_cmd
if __name__ == "__main__":
    arena.main()
