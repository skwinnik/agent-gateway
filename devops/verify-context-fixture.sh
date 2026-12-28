#!/usr/bin/env bash
set -euo pipefail
[[ "$*" == "tests/fixtures/verify-storage-package.mjs --keep-context" ]]
printf '%s\n' "$*" >> "$FIXTURE_ROOT/verifier-calls"
source_root=$(mktemp -d "${TMPDIR:-/tmp}/accepted-storage-package-XXXXXX")
mkdir "$source_root/context"
printf 'accepted entry bytes' > "$source_root/context/index.mjs"
printf 'FROM scratch\n' > "$source_root/context/Dockerfile"
printf '%s\n' 'Actual pack accepted: exactly two context files, stamped revision, exact probes, isolated init/status, configured reopen and administrative acceptance'
case ${FIXTURE_SCENARIO:-valid} in
  valid) printf '%s\n' "$source_root/context" ;;
  failed) printf '%s\n' "$source_root/context"; exit 1 ;;
  spoofed) printf '%s\n' "$FIXTURE_ROOT/forged" "$source_root/context" ;;
  forged) printf '%s\n' "$FIXTURE_ROOT/forged" ;;
  extra-file) touch "$source_root/context/extra"; printf '%s\n' "$source_root/context" ;;
  linked) rm "$source_root/context/index.mjs"; ln -s "$FIXTURE_ROOT/forged" "$source_root/context/index.mjs"; printf '%s\n' "$source_root/context" ;;
esac
