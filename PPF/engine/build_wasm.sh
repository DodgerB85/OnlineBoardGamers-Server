#!/bin/sh
# Build the browser AI (engine + search in Wasm) into PPF/static/PPF/ai/.
# Byte-identical output needs identical paths: the committed copies come from
# Docker (tools/build_ppf_engine.sh), not from this script on a host.
set -e
cd "$(dirname "$0")"
export RUSTFLAGS="-C target-feature=+simd128 -C strip=symbols"
wasm-pack build --target web --release --no-opt --no-pack -d wasm-out --out-name ppf_ai --features wasm
mkdir -p ../static/PPF/ai
cp wasm-out/ppf_ai.js ../static/PPF/ai/ppf_ai.mjs
cp wasm-out/ppf_ai_bg.wasm ../static/PPF/ai/ppf_ai_bg.wasm
rm -rf wasm-out
echo "Built PPF/static/PPF/ai/"
