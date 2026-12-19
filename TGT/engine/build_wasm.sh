#!/bin/sh
# Build the TGT browser AI policy Wasm into TGT/static/TGT/ai/.
set -e
cd "$(dirname "$0")"
export RUSTFLAGS="-C target-feature=+simd128 -C strip=symbols ${RUSTFLAGS:-}"
wasm-pack build --target web --release --no-opt --no-pack -d out --no-default-features --features wasm
mkdir -p ../static/TGT/ai
cp out/tgt_engine.js ../static/TGT/ai/tgt_policy.mjs
cp out/tgt_engine_bg.wasm ../static/TGT/ai/tgt_policy_bg.wasm
if [ -f weights/best.bin ]; then
    cp weights/best.bin ../static/TGT/ai/tgt_weights.bin
    echo "Copied trained weights to TGT/static/TGT/ai/tgt_weights.bin"
fi
for count in 2 3 4 5; do
    if [ -f "weights/best_${count}p.bin" ]; then
        cp "weights/best_${count}p.bin" "../static/TGT/ai/tgt_weights_${count}p.bin"
    fi
done
rm -rf out
echo "Built TGT/static/TGT/ai/"
