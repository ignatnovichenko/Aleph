#!/usr/bin/env bash
set -euo pipefail
binary="$(readlink -f -- "$0")"
dir="$(dirname "$binary")"
# Do not share a profile, launch process or backend with an already installed Up / T3.
unset T3CODE_HOME UPCOMPUTER_HOME T3CODE_DESKTOP_USER_DATA_DIR UPCOMPUTER_DESKTOP_USER_DATA_DIR
unset ELECTRON_RUN_AS_NODE UPCOMPUTER_DEV_SERVER_URL T3CODE_DEV_SERVER_URL
if [[ -n ${ALEPH_HOME:-} ]]; then export T3CODE_HOME="$ALEPH_HOME"; fi
launcher="${XDG_DATA_HOME:-$HOME/.local/share}/aleph/current/aleph"
if [[ ! -x "$launcher" ]]; then launcher="$binary"; fi
export T3CODE_DESKTOP_LAUNCHER_PATH="$launcher" UPCOMPUTER_DESKTOP_LAUNCHER_PATH="$launcher"
# A launcher started from the app menu may lack a login-shell PATH.
export PATH="$PATH:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.bun/bin:$HOME/.local/share/pnpm:$HOME/.local/share/mise/shims:$HOME/.volta/bin:$HOME/.cargo/bin"
if ! command -v codex >/dev/null && [[ -s "$HOME/.nvm/alias/default" ]]; then
  alias_name="$(head -n 1 "$HOME/.nvm/alias/default")"
  if [[ "$alias_name" =~ ^v?[0-9]+(\.[0-9]+){0,2}$ ]]; then
    for node_dir in "$HOME"/.nvm/versions/node/v"${alias_name#v}"*; do
      if [[ -x "$node_dir/bin/codex" ]]; then export PATH="$PATH:$node_dir/bin"; break; fi
    done
  fi
fi
flags=(--class=Aleph)
if [[ "${ALEPH_X11:-0}" == 1 ]]; then
  flags+=(--ozone-platform=x11)
elif [[ -n "${WAYLAND_DISPLAY:-}" ]]; then
  flags+=(--ozone-platform=wayland --enable-features=GlobalShortcutsPortal)
fi
exec "$dir/aleph-bin" "${flags[@]}" "$@"
