#!/usr/bin/env bash
set -euo pipefail
node_bin=$(/usr/bin/realpath "$(command -v node)")
[[ $node_bin == /* && -f $node_bin && -x $node_bin && $("$node_bin" --version) == v24.* ]] || { echo 'Node 24 required' >&2; exit 1; }
bash devops/prepare/age.sh 2026-11-22T00:00:00Z
out=${1:?Provide an empty installation directory}
curl_bin=${2:-/usr/bin/curl}
checksum_bin=${3:-/usr/bin/sha256sum}
[[ $# -le 3 && ! -e $out && ! -L $out && $out == /* && $out == "$(/usr/bin/realpath -m "$out")" ]]
for tool in "$curl_bin" "$checksum_bin"; do
  [[ $tool == /* && -f $tool && -x $tool && ! -L $tool ]]
done
/usr/bin/mkdir "$out"
cleanup() {
  if [[ $1 -ne 0 ]]; then /usr/bin/rm -rf "$out"; else /usr/bin/rm -f "$out/pnpm.tgz"; fi
}
trap 'cleanup $?' EXIT
trap 'exit 1' TERM INT
"$curl_bin" --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
  https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.23.0.tgz -o "$out/pnpm.tgz"
printf '%s  %s\n' 8aeb5ad2b7e71fc3f81f572fb3107449fc0ef8a9be4e4cdf51d9d4992921bb51 "$out/pnpm.tgz" | "$checksum_bin" --check --status
/usr/bin/mkdir "$out/bin"
/usr/bin/tar -xzf "$out/pnpm.tgz" -C "$out/bin" --strip-components=1 package/pnpm
/usr/bin/chmod +x "$out/bin/pnpm"
[[ $("$out/bin/pnpm" --version) == 12.23.0 ]]
if [[ -n ${GITHUB_PATH-} ]]; then printf '%s\n' "$out/bin" >> "$GITHUB_PATH"; fi
