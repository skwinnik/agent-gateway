#!/usr/bin/env bash
set -euo pipefail
[[ ${EVENT:?} == push && ${REF:?} == refs/heads/main && ${RESULT:?} == success ]]
[[ ${SOURCE:?} =~ ^[a-f0-9]{40}$ && $SOURCE == "${EXPECTED_SOURCE:?}" ]]
[[ ${RUN:?} =~ ^[1-9][0-9]*$ && $RUN == "${EXPECTED_RUN:?}" ]]
[[ ${ATTEMPT:?} =~ ^[1-9][0-9]*$ && $ATTEMPT == "${EXPECTED_ATTEMPT:?}" ]]
[[ ${ARTIFACT:?} =~ ^[1-9][0-9]*$ && ${CHECKSUM:?} =~ ^[a-f0-9]{64}$ ]]
[[ ${MANIFEST:?} =~ ^sha256:[a-f0-9]{64}$ ]]
