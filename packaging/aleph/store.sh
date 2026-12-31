#!/usr/bin/env bash
set -euo pipefail
umask 077
dir="$(dirname "$(readlink -f -- "$0")")"
base="${XDG_DATA_HOME:-$HOME/.local/share}/aleph/store"
mkdir -p "$base"
export ALEPH_STORE_DB="${ALEPH_STORE_DB:-$base/catalog.sqlite}" ELECTRON_RUN_AS_NODE=1
exec "$dir/aleph-bin" "$dir/resources/store/store.mjs" "$@"
