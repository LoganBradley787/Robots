#!/usr/bin/env bash
# Runs a command (hopper.toml's install and run) with a pinned Node and pnpm on PATH. Robots brings its own: both are
# fetched once per machine into hopper's per-project cache ($XDG_CACHE_HOME), nothing is installed system-wide.
# Usage: bash scripts/hopper-env.sh <command> [args...]
set -euo pipefail

NODE_VERSION=24.21.0 # the Node squad-ubuntu has; package.json wants >=24
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PNPM_VERSION="$(sed -n 's/.*"packageManager": *"pnpm@\([^"+]*\).*/\1/p' "$root/package.json")"
[ -n "$PNPM_VERSION" ] || { echo "hopper-env: no pnpm version in package.json packageManager" >&2; exit 1; }

case "$(uname -m)" in
  x86_64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "hopper-env: no Node build for $(uname -m)" >&2; exit 1 ;;
esac

cache="${XDG_CACHE_HOME:-$HOME/.cache}/robots-node"
node_dir="$cache/v$NODE_VERSION-linux-$arch"
pnpm_dir="$cache/pnpm-$PNPM_VERSION"

fetch() { # url file
  if command -v curl >/dev/null; then curl -fsSL --retry 3 -o "$2" "$1"; else wget -q -O "$2" "$1"; fi
}

if [ ! -x "$node_dir/bin/node" ] || [ ! -x "$pnpm_dir/node_modules/.bin/pnpm" ]; then
  mkdir -p "$cache"
  # Several jobs start at once on a machine: one fetches, the others wait here, then find it done.
  exec 9>"$cache/lock"
  flock 9
  if [ ! -x "$node_dir/bin/node" ]; then
    tmp="$(mktemp -d "$cache/tmp-node.XXXXXX")"
    name="node-v$NODE_VERSION-linux-$arch"
    echo "hopper-env: fetching $name" >&2
    fetch "https://nodejs.org/dist/v$NODE_VERSION/$name.tar.xz" "$tmp/$name.tar.xz"
    fetch "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
    (cd "$tmp" && grep "  $name.tar.xz\$" SHASUMS256.txt | sha256sum -c --quiet -)
    tar -xJf "$tmp/$name.tar.xz" -C "$tmp"
    rm -rf "$node_dir"
    mv "$tmp/$name" "$node_dir"
    rm -rf "$tmp"
  fi
  if [ ! -x "$pnpm_dir/node_modules/.bin/pnpm" ]; then
    tmp="$(mktemp -d "$cache/tmp-pnpm.XXXXXX")"
    echo "hopper-env: fetching pnpm $PNPM_VERSION" >&2
    PATH="$node_dir/bin:$PATH" npm install --prefix "$tmp" --no-audit --no-fund --loglevel=error "pnpm@$PNPM_VERSION" >&2
    rm -rf "$pnpm_dir"
    mv "$tmp" "$pnpm_dir"
  fi
  exec 9>&- # let go of the lock before the real command runs
fi

export PATH="$node_dir/bin:$pnpm_dir/node_modules/.bin:$PATH"
exec "$@"
