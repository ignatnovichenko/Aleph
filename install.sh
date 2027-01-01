#!/usr/bin/env bash
# Aleph 0.4.1 for Omarchy Linux x86_64. Downloads nothing if run from the ZIP.
set -euo pipefail
umask 077
expected='c51aaf94d27b8913340904224120c55ef9bc0d240d38ceabbc92b29fed885526'
url='https://raw.githubusercontent.com/ignatnovichenko/Aleph/omarchy-0.4.1-x86_64'
[[ "$(uname -sm)" = "Linux x86_64" && "$EUID" != 0 ]] || {
  echo "Запустите на Linux x86_64 от обычного пользователя без sudo." >&2
  exit 1
}
for command in tar zstd sha256sum awk; do
  command -v "$command" >/dev/null || { echo "Для установки требуется $command." >&2; exit 1; }
done
src="$(cd "$(dirname -- "${BASH_SOURCE[0]:-$0}")" && pwd)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/aleph-setup.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
file="$tmp/Aleph-Omarchy-x86_64.run"
for part in 00 01 02 03 04 05; do
  path="payload/Aleph.$part"
  if [[ -f "$src/$path" ]]; then
    cat -- "$src/$path" >> "$file"
  else
    printf 'Загружаю Aleph, часть %s из 6…\n' "$((10#$part+1))"
    curl --proto '=https' --proto-redir '=https' --fail --location --show-error --silent --retry 3 "$url/$path" -o "$tmp/$part"
    cat "$tmp/$part" >> "$file"
  fi
done
read -r digest _ < <(sha256sum "$file")
[[ "$digest" = "$expected" ]] || { echo 'Архив повреждён. Установка отменена.' >&2; exit 1; }
bash "$file" "$@"
