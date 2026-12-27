#!/usr/bin/env bash
set -euo pipefail
layout=${1:?OCI layout reference required}
manifest=${2:?Manifest digest required}
revision=${3:?Full revision required}
config=${4:?Approved config digest required}
[[ $manifest =~ ^sha256:[a-f0-9]{64}$ && $config =~ ^sha256:[a-f0-9]{64}$ && $revision =~ ^[a-f0-9]{40}$ ]]
scratch=$(mktemp -d)
container=''
cleanup() {
  if [[ -n $container ]]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT
[[ $(regctl manifest head "$layout") == "$manifest" ]]
regctl image export "$layout" "$scratch/runtime.tar" --name gateway:check
docker load --input "$scratch/runtime.tar" >/dev/null
image=$(docker image inspect --format '{{.Id}}' gateway:check)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
if [[ $image != "$config" ]]; then
  docker image save --output "$scratch/candidate.tar" "$image"
  python3 - "$scratch/candidate.tar" "$config" <<'PYTHON'
import hashlib, json, sys, tarfile

with tarfile.open(sys.argv[1]) as archive:
    def regular(name):
        members = [member for member in archive.getmembers() if member.name == name]
        if len(members) != 1 or not members[0].isfile():
            sys.exit("Expected one regular archive member")
        return archive.extractfile(members[0])

    manifest = json.load(regular("manifest.json"))
    if not isinstance(manifest, list) or len(manifest) != 1:
        sys.exit("Expected one Docker image")
    config = manifest[0].get("Config")
    if not isinstance(config, str) or not config:
        sys.exit("Missing Docker config")
    with regular(config) as stream:
        actual = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    if actual != sys.argv[2]:
        sys.exit("Docker config mismatch")
PYTHON
fi
container=$(docker run --pull=never --detach --read-only --cap-drop ALL --security-opt no-new-privileges \
  --publish 127.0.0.1::8080 "$image")
container_image=$(docker inspect --format '{{.Image}}' "$container")
[[ $container_image == "$image" || $container_image == "$config" ]]
port=$(docker port "$container" 8080/tcp)
[[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]]
for attempt in {1..30}; do
  if curl --fail --silent --max-time 2 "http://$port/healthz" -o "$scratch/health"; then break; fi
  sleep 1
done
printf ok > "$scratch/expected-health"
cmp --silent "$scratch/health" "$scratch/expected-health"
curl --fail --silent --max-time 2 "http://$port/revision" -o "$scratch/revision"
printf '%s' "$revision" > "$scratch/expected-revision"
cmp --silent "$scratch/revision" "$scratch/expected-revision"
