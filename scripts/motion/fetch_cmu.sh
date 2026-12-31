#!/usr/bin/env bash
# Download CMU Motion Capture Database Subject 6 "Dribble, shoot basketball" BVH files
# (converted by https://github.com/Shriinivas/cmubvh, sequence 06).
# Usage: bash scripts/motion/fetch_cmu.sh [output_dir]
# Note: CMU mocap data is free for research and commercial products but may not be
# resold; see https://mocap.cs.cmu.edu/faqs.php and the acknowledgement in docs.
set -euo pipefail
OUT="${1:-data/mocap/cmu}"
BASE="https://raw.githubusercontent.com/Shriinivas/cmubvh/main/Sequence-001-009/06/Data"
mkdir -p "$OUT"
for n in 02 06 14 15; do
  zip="$OUT/06_$n.zip"
  curl -fsSL --max-time 120 -o "$zip" "$BASE/06_$n.zip"
  unzip -o -q "$zip" -d "$OUT"
  rm -f "$zip"
  echo "fetched 06_$n.bvh"
done
