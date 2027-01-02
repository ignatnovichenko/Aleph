#!/usr/bin/env bash
set -euo pipefail
# No network, root permissions or owner profile required.
here=$(cd "$(dirname "$0")" && pwd)
source_dir=$(realpath "${1:?pass staged app directory}")
output="${2:?pass release directory}"
version="${3:?pass release version}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ -x "$source_dir/aleph-bin" && -f "$source_dir/resources/app/package.json" ]]
mkdir -p "$output"
output=$(realpath "$output")
name=Aleph-Omarchy-x86_64.run
temp=$(mktemp -d "$output/.creating.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
tar --numeric-owner --owner=0 --group=0 --mtime='@0' --sort=name -cf - -C "$source_dir" . | zstd -q -T3 -10 -o "$temp/app.tar.zst"
checksum=$(sha256sum "$temp/app.tar.zst")
sed -e "s/@VERSION@/$version/g" -e "s/@PAYLOAD_SHA256@/${checksum%% *}/g" "$here/install.sh.in" > "$temp/$name"
cat "$temp/app.tar.zst" >> "$temp/$name"
chmod 755 "$temp/$name"
mv -f -- "$temp/$name" "$output/$name"
(cd "$output" && sha256sum "$name" > SHA256SUMS && ls -lh "$name")
