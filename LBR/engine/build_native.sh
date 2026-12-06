#!/bin/sh
# Build the native Django binding. Run from the repo root or this directory.
set -e
cd "$(dirname "$0")"
cargo build --release --features python
cp target/release/liblbr_rules.so ../lbr_rules.so.new
mv ../lbr_rules.so.new ../lbr_rules.so
echo "Built LBR/lbr_rules.so"
