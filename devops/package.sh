#!/usr/bin/env bash
set -euo pipefail
context=${1:?Provide a new context directory}
[[ $# -eq 1 ]] || exit 1
[[ ! -e $context && ! -L $context ]] || { echo 'Context must be new' >&2; exit 1; }
revision=$(git rev-parse HEAD)
[[ $revision =~ ^[a-f0-9]{40}$ ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
pnpm --dir apps/gateway pack --pack-destination "$work" >/dev/null
shopt -s nullglob
archives=("$work"/*.tgz)
[[ ${#archives[@]} == 1 ]]
python3 -I devops/package.py "${archives[0]}" "$context" "$revision" apps/gateway/package.json apps/gateway/Dockerfile
