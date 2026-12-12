#!/usr/bin/env bash
# Copies the compiled sherpa-onnx keyword-spotting engine + model (see docs/WAKE_WORD_SETUP.md) into the tablet app.
# These are build outputs and model data: git-ignored, never committed.
set -euo pipefail
cd "$(dirname "$0")/../.."
SRC=${KWS_BUILD_DIR:-$HOME/build-tools/sherpa-onnx/build-wasm-simd-kws/install/bin/wasm}
DST=frontend/public/kws
for f in sherpa-onnx-kws.js sherpa-onnx-wasm-kws-main.js sherpa-onnx-wasm-kws-main.wasm sherpa-onnx-wasm-kws-main.data; do
  [[ -f $SRC/$f ]] || { echo "missing $SRC/$f — build the engine first (docs/WAKE_WORD_SETUP.md)" >&2; exit 1; }
  cp "$SRC/$f" "$DST/$f"
done
ls -la $DST
