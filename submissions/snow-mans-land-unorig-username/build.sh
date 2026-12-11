#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
# build.sh runs on the box that runs the server, so build for its own CPU
export RUSTFLAGS="-C target-cpu=native"
cargo build --release --locked -p snow-mans-land-server
