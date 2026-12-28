#!/usr/bin/env bash
set -euo pipefail
[[ $# -eq 5 && $1 == --dir && $2 == apps/gateway && $3 == pack && $4 == --pack-destination ]]
cp "${PACKAGE_FIXTURE_ARCHIVE:?}" "$5/gateway.tgz"
