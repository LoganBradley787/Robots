#!/bin/sh
# Rebuilds libm.wasm. Needs emsdk 5.0.1 (the version quickjs-emscripten 0.32.0 is built with); -Oz matters (libm.c).
set -e
cd "$(dirname "$0")"
emcc -Oz --no-entry -sSTANDALONE_WASM libm.c -o libm.wasm
