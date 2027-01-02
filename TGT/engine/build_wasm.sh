#!/bin/sh
# Build the TGT browser AI policy Wasm into TGT/static/TGT/ai/.
set -e
cd "$(dirname "$0")"
export RUSTFLAGS="-C target-feature=+simd128 -C strip=symbols ${RUSTFLAGS:-}"
wasm-pack build --target web --release --no-opt --no-pack -d out --no-default-features --features wasm
mkdir -p ../static/TGT/ai
cp out/tgt_engine.js ../static/TGT/ai/tgt_policy.mjs
cp out/tgt_engine_bg.wasm ../static/TGT/ai/tgt_policy_bg.wasm
for count in 2 3 4 5; do
    weights="weights/best_${count}p.bin"
    if [ -f "$weights" ]; then
        cp "$weights" "../static/TGT/ai/tgt_weights_${count}p.bin"
    else
        echo "No $weights; ${count}p AI uses the heuristic fallback"
    fi
done
rm -rf out
echo "Built TGT/static/TGT/ai/"
