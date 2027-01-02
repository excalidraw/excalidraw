#!/usr/bin/env bash
# Builds this package into packages/excalidraw/renderer/blood/renderer.wasm. `./build.sh check` only looks for errors.
# $OUT is another folder for it. Needs Blood 0.0.19, clang 19.1.7, lld 19 and wasm-opt (binaryen 134) on the PATH.
# .github/workflows/build-blood-module.yml installs all of them.
set -euo pipefail
cd "$(dirname "$0")"
if [ "${1:-}" = check ]; then exec blood check; fi
out="${OUT:-$(cd ../../excalidraw/renderer/blood && pwd)}"
blood build xrender --release --opt s --target wasm32-unknown-unknown --emit cdylib -o "$out/renderer.wasm"
# 13% less to download than with --opt 3, and as fast
wasm-opt --all-features -Oz --strip-debug --strip-producers "$out/renderer.wasm" -o "$out/renderer.wasm"
chmod 644 "$out/renderer.wasm"
ls -l "$out/renderer.wasm"
