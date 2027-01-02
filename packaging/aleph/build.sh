#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
export VITE_ALEPH_DISTRIBUTION=1 T3CODE_WEB_SOURCEMAP=0
export APP_VERSION="${APP_VERSION:-1.0.0}"
build=$(mktemp -d "${TMPDIR:-/tmp}/aleph-build.XXXXXXXX")
trap 'rm -rf -- "$build"' EXIT
export CARGO_TARGET_DIR="$build/target"
for helper in hyprland-snap-shot resource-monitor; do
  cargo build --locked --release --manifest-path "native/$helper/Cargo.toml"
done
(
  cd native/aleph-pool
  CGO_ENABLED=0 go build -mod=readonly -tags=ts_omit_logtail -trimpath -ldflags="-s -w" -o "$build/target/release/aleph-pool" .
)
pnpm --filter t3 run build:bundle
pnpm --filter @t3tools/web run build
(
  cd apps/desktop
  node scripts/ensure-electron-runtime.mjs
  node scripts/build-preview-annotation-css.mjs
  ../../node_modules/.bin/vp pack
)
node packaging/aleph/stage.mjs "$build/app" "$APP_VERSION" "$build/target/release"
bash packaging/aleph/archive.sh "$build/app" "${ALEPH_RELEASE_DIR:-release-aleph}" "$APP_VERSION"
