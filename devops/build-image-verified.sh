#!/usr/bin/env bash
set -euo pipefail
tool=${1:?Provide checksum-verified Buildx}
context=${2:?Provide accepted context}
archive=${3:?Provide new OCI archive path}
[[ $# -eq 3 && $tool == /* && -f $tool && -x $tool && ! -L $tool && -d $context && ! -L $context && ! -e $archive && ! -L $archive ]]
epoch=$(git show -s --format=%ct HEAD)
[[ $epoch =~ ^[0-9]+$ ]]
"$tool" create --name delivery --driver docker-container \
  --driver-opt image=moby/buildkit@sha256:60bfb07e39a6e524e78e6c4723114902c6b61ee36714493e357e39861bea753b --use
"$tool" build --platform linux/amd64 --provenance=false --sbom=false \
  --build-arg SOURCE_DATE_EPOCH="$epoch" \
  --output "type=oci,dest=$archive,rewrite-timestamp=true" "$context"
