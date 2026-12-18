#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p dist

echo "Building music-aggregator (stdlib-only, CGO_ENABLED=0)..."

CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o dist/music-aggregator-darwin-arm64 ./cmd/aggregator
CGO_ENABLED=0 GOOS=darwin GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o dist/music-aggregator-darwin-amd64 ./cmd/aggregator
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o dist/music-aggregator-windows-amd64.exe ./cmd/aggregator

echo "Built binaries in $(pwd)/dist:"
ls -lh dist/
