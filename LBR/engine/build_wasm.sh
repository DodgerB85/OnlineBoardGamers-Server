#!/bin/sh
# Build the browser rules engine into the committed static assets.
set -e
cd "$(dirname "$0")"
wasm-pack build --target web --release --no-opt --no-pack -d out --features wasm
mkdir -p ../static/LBR/engine
cp out/lbr_rules.js ../static/LBR/engine/lbr_rules.mjs
cp out/lbr_rules_bg.wasm ../static/LBR/engine/lbr_rules_bg.wasm
rm -rf out
echo "Built LBR/static/LBR/engine/"
