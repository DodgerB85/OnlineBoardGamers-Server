#!/bin/sh
# Build the native Django binding TGT/tgt_engine.so. Run from anywhere.
set -e
cd "$(dirname "$0")"
RUSTFLAGS="-C target-cpu=generic ${RUSTFLAGS:-}" cargo build --release --features python
cp target/release/libtgt_engine.so ../tgt_engine.so.new
mv ../tgt_engine.so.new ../tgt_engine.so
echo "Built TGT/tgt_engine.so"
