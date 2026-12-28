#!/usr/bin/env bash
set -euo pipefail
tool=$(basename "$0")
case "$tool" in
  pnpm)
    if [[ $* == --version ]]; then printf '%s\n' "${FIXTURE_PNPM_VERSION:-12.23.0}"; exit 0; fi
    printf '%s\n' "$*" >> "${FIXTURE_ROOT:?}/check-calls"
    [[ $* != "${FAIL_COMMAND-}" ]]
    ;;
  sha256sum)
    [[ $* == '--check --status' ]]
    IFS= read -r entry
    printf 'checksum %s\n' "$entry" >> "${FIXTURE_ROOT:?}/chronology"
    if [[ ${FIXTURE_MODE-} == download-pnpm ]]; then
      [[ $entry == "8aeb5ad2b7e71fc3f81f572fb3107449fc0ef8a9be4e4cdf51d9d4992921bb51  $FIXTURE_ROOT/output/pnpm.tgz" ]]
      cmp --silent "${FIXTURE_ARCHIVE:?}" "$FIXTURE_ROOT/output/pnpm.tgz"
    else
      [[ $entry == "9426a15411f35f635afef3f5d3bae53155c3e30d26dee430cc968e13d34be49f  $FIXTURE_ROOT/buildx" ]]
      cmp --silent "${FIXTURE_TOOL_SOURCE:?}" "$FIXTURE_ROOT/buildx"
    fi
    ;;
  node)
    [[ ${1-} == --version ]]
    printf '%s\n' "${FIXTURE_NODE_VERSION:-v24.21.0}"
    ;;
  buildx)
    printf '%s %s\n' "$0" "$1" >> "${FIXTURE_ROOT:?}/chronology"
    printf '%s\n' "$*" >> "${FIXTURE_ROOT:?}/buildx-calls"
    if [[ $1 == build ]]; then
      for argument in "$@"; do
        if [[ $argument == type=oci,dest=*,rewrite-timestamp=true ]]; then
          archive=${argument#type=oci,dest=}
          archive=${archive%,rewrite-timestamp=true}
          printf 'synthetic OCI archive' > "$archive"
        fi
      done
    fi
    ;;
  curl)
    if [[ $* == *--write-out* ]]; then
      if [[ ${FIXTURE_SCENARIO-} == bad-health-status && $* == *healthz* || ${FIXTURE_SCENARIO-} == bad-revision-status && $* == *revision* ]]; then printf 201; else printf 200; fi
    fi
    output=${!#}
    if [[ ${FIXTURE_MODE-} == download-pnpm ]]; then
      [[ $* == "--fail --silent --show-error --location --proto =https --proto-redir =https --tlsv1.2 https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.23.0.tgz -o $output" ]]
      printf 'download\n' >> "${FIXTURE_ROOT:?}/chronology"
      cp "${FIXTURE_ARCHIVE:?}" "$output"
    elif [[ ${FIXTURE_MODE-} == download-buildx ]]; then
      [[ $* == "--fail --silent --show-error --location --proto =https --proto-redir =https --tlsv1.2 https://github.com/docker/buildx/releases/download/v0.33.0/buildx-v0.33.0.linux-amd64 -o $output" ]]
      printf 'download\n' >> "${FIXTURE_ROOT:?}/chronology"
      cp "${FIXTURE_TOOL_SOURCE:?}" "$output"
    elif [[ ${FIXTURE_SCENARIO-} == termination ]]; then
      kill -TERM "$PPID"
    elif [[ ${FIXTURE_MODE-} == download-bad ]]; then
      printf 'invalid pinned binary' > "$output"
    elif [[ $* == *healthz* ]]; then
      if [[ ${FIXTURE_SCENARIO-} == bad-health ]]; then printf nope > "$output"
      elif [[ ${FIXTURE_SCENARIO-} == newline-health ]]; then printf 'ok\n' > "$output"
      else printf ok > "$output"; fi
    elif [[ $* == *revision* ]]; then
      if [[ ${FIXTURE_SCENARIO-} == bad-revision ]]; then printf '%s\n' "${SOURCE_REVISION:?}" > "$output"
      else printf '%s' "${SOURCE_REVISION:?}" > "$output"; fi
    else
      exit 1
    fi
    ;;
  regctl)
    case "$1 $2" in
      'image import')
        [[ -f $4 ]]
        if [[ ${FIXTURE_SCENARIO-} == import-swap ]]; then printf swapped > "$4"; fi
        ;;
      'manifest head') printf '%s\n' "${ACTUAL_MANIFEST:?}" ;;
      'manifest get') cat "${FIXTURE_ROOT:?}/manifest.json" ;;
      'image export')
        touch "$4"
        if [[ ${FIXTURE_SCENARIO-} == smoke-swap ]]; then printf swapped > "${FIXTURE_ROOT:?}/image.tar"; fi
        ;;
      *) exit 1 ;;
    esac
    ;;
  docker)
    case "$1 $2" in
      'load --input') [[ -f $3 ]] ;;
      'image inspect') printf '%s\n' "${CANDIDATE_ID:?}" ;;
      'image save') [[ $3 == --output && $5 == "$CANDIDATE_ID" ]]; cp "${FIXTURE_ROOT:?}/saved.tar" "$4" ;;
      'run --pull=never')
        [[ ${!#} == "$CANDIDATE_ID" ]]
        touch "${FIXTURE_ROOT:?}/ran"
        printf 'synthetic-container\n'
        ;;
      'inspect --format') printf '%s\n' "${CONTAINER_ID:?}" ;;
      'port synthetic-container') printf '127.0.0.1:12345\n' ;;
      'rm -f') touch "${FIXTURE_ROOT:?}/removed" ;;
      *) exit 1 ;;
    esac
    ;;
  *) exit 1 ;;
esac
