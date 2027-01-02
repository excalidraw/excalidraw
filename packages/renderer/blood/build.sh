#!/usr/bin/env bash
# Builds this package into packages/excalidraw/renderer/blood/renderer.wasm. `./build.sh check` only looks for errors.
# Needs Blood 0.0.19, clang, lld and wasm-opt (binaryen) on the PATH.
set -euo pipefail
cd "$(dirname "$0")"
if [ "${1:-}" = check ]; then exec blood check; fi
out="$(cd ../../excalidraw/renderer/blood && pwd)"
blood build xrender --release --opt s --target wasm32-unknown-unknown --emit cdylib -o "$out/renderer.wasm"
# 13% less to download than with --opt 3, and as fast
wasm-opt --all-features -Oz --strip-debug --strip-producers "$out/renderer.wasm" -o "$out/renderer.wasm"
chmod 644 "$out/renderer.wasm"
ls -l "$out/renderer.wasm"
