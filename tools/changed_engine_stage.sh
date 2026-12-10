#!/bin/sh
# Say whether a pull request changed the named Dockerfile.prod build stage.
# The engine workflows also trigger on Dockerfile.prod, because editing a stage
# must still compile that engine; this keeps an edit to one engine's stage from
# rebuilding and testing the other engines.
# Exit 0: run the engine job. Exit 1: only other stages changed, skip it.
# An empty base (workflow_dispatch) means run.
set -e
stage=$1
base=$2
cd "$(dirname "$0")/.."

[ -n "$base" ] || exit 0
if ! git cat-file -e "$base^{commit}"; then
    exit 0
fi
if git diff --quiet "$base"...HEAD -- Dockerfile.prod; then
    exit 0
fi

# The stage's instructions, without the comments that introduce the next one.
section() {
    awk -v s="AS $stage" '
        /^FROM / { inside = $0 ~ (" " s "$") }
        inside && NF && !/^#/
    '
}
if [ "$(git show "$base:Dockerfile.prod" | section)" = "$(section < Dockerfile.prod)" ]; then
    exit 1
fi
