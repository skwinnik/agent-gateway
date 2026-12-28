#!/usr/bin/env bash
set -euo pipefail
archive=${1:?Provide OCI archive}
layout=${2:?Provide new layout directory}
revision=${3:?Provide full revision}
regctl=${4:?Provide verified regctl executable}
[[ $# -eq 4 && $revision =~ ^[a-f0-9]{40}$ && ! -e $layout && ! -L $layout && -f $archive && ! -L $archive ]]
[[ $(/usr/bin/stat -c %h "$archive") == 1 ]]
[[ ! -L $regctl ]]
regctl=$(realpath "$regctl")
[[ $regctl == /* && -f $regctl && ! -L $regctl ]]
checksum=$(sha256sum "$archive" | cut -d ' ' -f 1)
[[ $checksum =~ ^[a-f0-9]{64}$ ]]
reference="ocidir://$layout:checked"
"$regctl" image import "$reference" "$archive"
manifest=$("$regctl" manifest head "$reference")
[[ $manifest =~ ^sha256:[a-f0-9]{64}$ ]]
config=$("$regctl" manifest get "$reference" --format raw-body | python3 -I devops/manifest-config.py)
[[ $config =~ ^sha256:[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status
bash devops/smoke.sh "ocidir://$layout@$manifest" "$manifest" "$revision" "$config" "$regctl"
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status
printf 'manifest=%s\nchecksum=%s\n' "$manifest" "$checksum" >> "${GITHUB_OUTPUT:?}"
