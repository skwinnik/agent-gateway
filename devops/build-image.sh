#!/usr/bin/env bash
set -euo pipefail
context=${1:?Provide accepted context}
archive=${2:?Provide new OCI archive path}
tool=${3:?Provide verified Buildx destination}
curl_bin=${4:-/usr/bin/curl}
checksum_bin=${5:-/usr/bin/sha256sum}
[[ $# -le 5 && $tool == /* && -d $context && ! -L $context && ! -e $archive && ! -L $archive && ! -e $tool && ! -L $tool && $curl_bin == /* && -f $curl_bin && -x $curl_bin && ! -L $curl_bin ]]
[[ $checksum_bin == /* && -f $checksum_bin && -x $checksum_bin && ! -L $checksum_bin ]]
bash devops/prepare/age.sh 2026-03-31T15:32:35Z
"$curl_bin" --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
  https://github.com/docker/buildx/releases/download/v0.33.0/buildx-v0.33.0.linux-amd64 -o "$tool"
printf '%s  %s\n' 9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f "$tool" | "$checksum_bin" --check --status
/usr/bin/chmod +x "$tool"
/usr/bin/bash devops/build-image-verified.sh "$tool" "$context" "$archive"
