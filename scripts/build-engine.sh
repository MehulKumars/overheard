#!/usr/bin/env bash
# Compile the engine to WebAssembly and put it where the site expects it.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd engine && cargo build --release --target wasm32-unknown-unknown)
out=engine/target/wasm32-unknown-unknown/release/overheard_engine.wasm
if command -v wasm-opt >/dev/null; then
  wasm-opt -O3 --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext --enable-mutable-globals --enable-multivalue --enable-reference-types "$out" -o site/engine.wasm
else
  cp "$out" site/engine.wasm
fi
printf 'site/engine.wasm: %s bytes, %s gzipped\n' "$(wc -c < site/engine.wasm)" "$(gzip -9c site/engine.wasm | wc -c)"
