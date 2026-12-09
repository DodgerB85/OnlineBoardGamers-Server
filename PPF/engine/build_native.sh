#!/bin/sh
# Build the native Django binding PPF/ppf_engine.so. Run from anywhere.
# Extra RUSTFLAGS from the caller are appended (musl needs -C target-feature=-crt-static).
set -e
cd "$(dirname "$0")"
RUSTFLAGS="-C target-cpu=generic ${RUSTFLAGS:-}" cargo build --release --features python
cp target/release/libppf_engine.so ../ppf_engine.so.new
mv ../ppf_engine.so.new ../ppf_engine.so
echo "Built PPF/ppf_engine.so"
