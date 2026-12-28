#!/usr/bin/env bash
set -euo pipefail
destination=${1:?Provide new accepted context directory}
[[ $# -eq 1 && $destination == /* && ! -e $destination && ! -L $destination ]]
parent=${destination%/*}
[[ -d $parent && ! -L $parent && $parent == "$(/usr/bin/realpath -e -- "$parent")" ]]
[[ $destination == "$(/usr/bin/realpath -m -- "$destination")" ]]

report=$(/usr/bin/mktemp "$parent/.verified-context.XXXXXX")
trap '/usr/bin/rm -f -- "$report"' EXIT
/usr/bin/timeout --signal=TERM --kill-after=10s 600s node tests/fixtures/verify-storage-package.mjs --keep-context > "$report"

mapfile -t output < "$report"
expected='Actual pack accepted: exactly two context files, stamped revision, exact probes, isolated init/status, configured reopen and administrative acceptance'
[[ ${#output[@]} -eq 2 && ${output[0]} == "$expected" ]]
source=${output[1]}
temp_base=$(/usr/bin/realpath -e -- "${TMPDIR:-/tmp}")
[[ $source == "$temp_base"/accepted-storage-package-??????/context ]]
[[ -d $source && ! -L $source && $source == "$(/usr/bin/realpath -e -- "$source")" ]]
source_root=${source%/*}
[[ -d $source_root && ! -L $source_root ]]
shopt -s nullglob dotglob
entries=("$source"/*)
[[ ${#entries[@]} -eq 2 && -f $source/index.mjs && ! -L $source/index.mjs && -f $source/Dockerfile && ! -L $source/Dockerfile ]]
[[ ! -e $destination && ! -L $destination ]]
/usr/bin/mv -T -- "$source" "$destination"
/usr/bin/rmdir -- "$source_root"
