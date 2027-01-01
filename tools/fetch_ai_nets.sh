#!/bin/sh
# Download the trained AI nets (gitignored) from the private nets repo.
# Needs the GitHub CLI and read access. To ship new nets, publish a new release
# there and change TAG.
set -e
cd "$(dirname "$0")/.."
TAG=nets-v1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh release download "$TAG" -R DodgerB85/obg-ai-nets -p nets.tar.gz -D "$tmp"
tar -xzf "$tmp/nets.tar.gz"
echo "Installed AI nets $TAG"
