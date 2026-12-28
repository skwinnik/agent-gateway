#!/usr/bin/env bash
set -euo pipefail
layout=${1:?OCI layout reference required}
manifest=${2:?Manifest digest required}
revision=${3:?Full revision required}
config=${4:?Approved config digest required}
regctl=${5:?Provide verified regctl executable}
[[ $# -eq 5 && $manifest =~ ^sha256:[a-f0-9]{64}$ && $config =~ ^sha256:[a-f0-9]{64}$ && $revision =~ ^[a-f0-9]{40}$ ]]
[[ ! -L $regctl ]]
regctl=$(realpath "$regctl")
[[ $regctl == /* && -f $regctl && ! -L $regctl ]]
scratch=$(mktemp -d)
container=''
cleanup() {
  if [[ -n $container ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 1' TERM INT
[[ $("$regctl" manifest head "$layout") == "$manifest" ]]
"$regctl" image export "$layout" "$scratch/runtime.tar" --name gateway:check
docker load --input "$scratch/runtime.tar" >/dev/null
image=$(docker image inspect --format '{{.Id}}' gateway:check)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
if [[ $image != "$config" ]]; then
  docker image save --output "$scratch/candidate.tar" "$image"
  python3 -I devops/verify-docker-config.py "$scratch/candidate.tar" "$config"
fi
container=$(docker run --pull=never --detach --read-only --cap-drop ALL --security-opt no-new-privileges \
  --publish 127.0.0.1::8080 "$image")
container_image=$(docker inspect --format '{{.Image}}' "$container")
[[ $container_image == "$image" || $container_image == "$config" ]]
port=$(docker port "$container" 8080/tcp)
[[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]]
for attempt in {1..30}; do
  if status=$(curl --fail --silent --max-time 2 --write-out '%{http_code}' "http://$port/healthz" -o "$scratch/health"); then break; fi
  sleep 1
done
[[ $status == 200 ]]
printf ok > "$scratch/expected-health"
cmp --silent "$scratch/health" "$scratch/expected-health"
status=$(curl --fail --silent --max-time 2 --write-out '%{http_code}' "http://$port/revision" -o "$scratch/revision")
[[ $status == 200 ]]
printf '%s' "$revision" > "$scratch/expected-revision"
cmp --silent "$scratch/revision" "$scratch/expected-revision"
