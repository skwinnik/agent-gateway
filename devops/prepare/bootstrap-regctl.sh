#!/usr/bin/env bash
set -euo pipefail
/usr/bin/bash "${BASH_SOURCE[0]%/*}/age.sh" 2025-11-09T00:00:00Z
out=${1:?Provide destination}
curl_bin=${2:-/usr/bin/curl}
[[ $# -le 2 && ! -e $out && ! -L $out && $curl_bin == /* && -f $curl_bin && -x $curl_bin && ! -L $curl_bin ]]
[[ $out == /* && $out == "$(/usr/bin/realpath -m "$out")" ]]
/usr/bin/mkdir "$out"
trap 'if [[ $? -ne 0 ]]; then /usr/bin/rm -rf "$out"; fi' EXIT
"$curl_bin" --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
  https://github.com/regclient/regclient/releases/download/v0.10.0/regctl-linux-amd64 -o "$out/regctl"
printf '%s  %s\n' b2450ad4ed69ed668ffc168d1b9e0b1371ac038e3d645eed3858791bf828909c "$out/regctl" | /usr/bin/sha256sum --check --status
/usr/bin/chmod +x "$out/regctl"
