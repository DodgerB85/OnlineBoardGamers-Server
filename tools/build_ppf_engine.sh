#!/bin/sh
# Rebuild the committed PPF browser AI (PPF/static/PPF/ai/ppf_ai.*) with the
# engine's pinned toolchain, in Docker. The net, best.bin, comes from training.
# The Django module is local: PPF/engine/build_native.sh.
set -e
cd "$(dirname "$0")/.."
docker build -f Dockerfile.prod --target ppf-assets --output type=local,dest=. .
