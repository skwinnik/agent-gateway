#!/usr/bin/env bash
set -euo pipefail
context=${1:?Provide a new context directory}
[[ ! -e $context ]] || { echo 'Context must be new' >&2; exit 1; }
revision=$(git rev-parse HEAD)
[[ $revision =~ ^[a-f0-9]{40}$ ]]
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
pnpm --dir apps/gateway pack --pack-destination "$work" >/dev/null
shopt -s nullglob
archives=("$work"/*.tgz)
[[ ${#archives[@]} == 1 ]]
python3 - "${archives[0]}" "$context" "$revision" apps/gateway/package.json apps/gateway/Dockerfile <<'PY'
import json, pathlib, re, sys, tarfile
archive, destination, revision, manifest, dockerfile = sys.argv[1:]
def require(condition, message):
    if not condition:
        raise ValueError(message)

require(re.fullmatch(r'[a-f0-9]{40}', revision), 'Invalid revision')
expected = json.loads(pathlib.Path(manifest).read_text())
with tarfile.open(archive, 'r:gz') as package:
    members = package.getmembers()
    require(sorted(m.name for m in members) == ['package/dist/index.mjs', 'package/package.json'], 'Unexpected package members')
    require(all(m.isfile() for m in members), 'Expected regular files')
    require(json.load(package.extractfile('package/package.json')) == expected, 'Packed metadata mismatch')
    bundle = package.extractfile('package/dist/index.mjs').read()
context = pathlib.Path(destination)
context.mkdir(parents=True, exist_ok=False)
(context / 'index.mjs').write_bytes(bundle)
(context / 'Dockerfile').write_text(pathlib.Path(dockerfile).read_text().replace('__REVISION__', revision))
PY
