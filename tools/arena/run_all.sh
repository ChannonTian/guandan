#!/bin/bash
# Sequential arena runs; results in /home/user/gd/results/<name>
set -u
cd /home/user/gd && . .venv/bin/activate
A="--ext /home/user/gd/ext --server /home/user/gd/ext/danserver --shim /home/user/gd/guandan-rl/packaging/arena/portshim.so"
run() { name=$1; shift; [ -f results/$name/DONE ] && return; rm -rf results/$name
  python arena/run_arena.py "$@" $A --out /home/user/gd/results/$name > results/$name.out 2>&1 && touch results/$name/DONE; }
run rl_net_vs_danks   --opp danks --tables 6 --games 8 --no-endgame --base-port 24000
run danks_vs_danzero  --opp danzero --side-a danks --tables 6 --games 4 --base-port 25000
run rl_full_vs_danks  --opp danks --tables 6 --games 4 --base-port 26000
