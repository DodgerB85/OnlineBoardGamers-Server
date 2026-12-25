#!/bin/sh
# Rebuild the committed LBR browser assets with the engine's pinned toolchain (in
# Docker): LBR/static/LBR/engine/ and the AI policy + default net in LBR/static/LBR/ai/.
# The Django module is local: LBR/engine/lbr-web/build_native.sh.
set -e
cd "$(dirname "$0")/.."
docker build -f Dockerfile.prod --target lbr-assets --output type=local,dest=. .
