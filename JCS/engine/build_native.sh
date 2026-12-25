#!/bin/sh
# Build the native Django binding JCS/jcs_engine.so. Run from anywhere.
# Extra RUSTFLAGS from the caller are appended (musl needs -C target-feature=-crt-static).
set -e
cd "$(dirname "$0")"
RUSTFLAGS="-C target-cpu=generic ${RUSTFLAGS:-}" cargo build --release --features python
cp target/release/libjcs_engine.so ../jcs_engine.so.new
mv ../jcs_engine.so.new ../jcs_engine.so
echo "Built JCS/jcs_engine.so"
