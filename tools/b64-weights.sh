#!/bin/sh
# 给只能放文本文件的托管用:models/X.bin → OUT/models/X.bin.b64.txt(网页在取不到 .bin 时自动读它)
set -e
out=${1:-dist}
mkdir -p "$out/models"
for f in models/*.bin; do base64 -w 0 "$f" > "$out/$f.b64.txt"; done
ls -la "$out/models"
