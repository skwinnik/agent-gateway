#!/usr/bin/env bash
set -euo pipefail
incoming=${RUNNER_TEMP:?}/incoming
regctl=${RUNNER_TEMP:?}/regctl/regctl
regctl_digest=${1:-b2450ad4ed69ed668ffc168d1b9e0b1371ac038e3d645eed3858791bf828909c}
[[ $# -le 1 && $regctl_digest =~ ^[a-f0-9]{64}$ ]]
[[ $RUNNER_TEMP == /* && $RUNNER_TEMP == "$(/usr/bin/realpath -e "$RUNNER_TEMP")" && ! -L $RUNNER_TEMP/regctl ]]
[[ -d $incoming && ! -L $incoming && -f $incoming/image.tar && ! -L $incoming/image.tar ]]
[[ -f $regctl && ! -L $regctl && -x $regctl ]]
printf '%s  %s\n' "$regctl_digest" "$regctl" | /usr/bin/sha256sum --check --status
[[ $(/usr/bin/stat -c %h "$incoming/image.tar") == 1 && ! -e $RUNNER_TEMP/layout && ! -L $RUNNER_TEMP/layout ]]
shopt -s dotglob nullglob
entries=("$incoming"/*)
[[ ${#entries[@]} -eq 1 && ${entries[0]} == "$incoming/image.tar" ]]
[[ ${CHECKSUM:?} =~ ^[a-f0-9]{64}$ && ${MANIFEST:?} =~ ^sha256:[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$CHECKSUM" "$incoming/image.tar" | /usr/bin/sha256sum --check --status
layout="ocidir://$RUNNER_TEMP/layout:checked"
"$regctl" image import "$layout" "$incoming/image.tar"
[[ $("$regctl" manifest head "$layout") == "$MANIFEST" ]]
printf '%s  %s\n' "$CHECKSUM" "$incoming/image.tar" | /usr/bin/sha256sum --check --status
