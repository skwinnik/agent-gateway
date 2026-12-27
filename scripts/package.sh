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
def unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Duplicate JSON key')
        result[key] = value
    return result

def invalid_constant(value):
    raise ValueError('Invalid JSON constant')

def read_json(text):
    return json.loads(text, object_pairs_hook=unique_object, parse_constant=invalid_constant)

def equal(actual, expected):
    if type(actual) is not type(expected):
        return False
    if isinstance(expected, dict):
        return actual.keys() == expected.keys() and all(equal(actual[k], v) for k, v in expected.items())
    if isinstance(expected, list):
        return len(actual) == len(expected) and all(equal(a, b) for a, b in zip(actual, expected))
    return actual == expected

expected = read_json(pathlib.Path(manifest).read_text())
shared = read_json(pathlib.Path('packages/gateway-probes/package.json').read_text())
require(shared['name'] == '@agent-gateway/gateway-probes', 'Unexpected shared package')
require(isinstance(shared['version'], str) and re.fullmatch(r'0|[1-9][0-9]*', shared['version'].split('.')[0])
        and re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', shared['version']), 'Invalid shared version')
# Pinned pnpm rewrites only this workspace development dependency in the real pack.
for field in ('dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'):
    for name, version in expected.get(field, {}).items():
        if isinstance(version, str) and version.startswith('workspace:'):
            require(field == 'devDependencies' and name == shared['name'] and version == 'workspace:*',
                    'Unexpected workspace dependency')
            expected[field][name] = shared['version']
with tarfile.open(archive, 'r:gz') as package:
    members = package.getmembers()
    require(sorted(m.name for m in members) == ['package/dist/index.mjs', 'package/package.json'], 'Unexpected package members')
    require(all(m.isfile() for m in members), 'Expected regular files')
    require(equal(read_json(package.extractfile('package/package.json').read().decode('utf-8')), expected), 'Packed metadata mismatch')
    bundle = package.extractfile('package/dist/index.mjs').read()
context = pathlib.Path(destination)
context.mkdir(parents=True, exist_ok=False)
(context / 'index.mjs').write_bytes(bundle)
(context / 'Dockerfile').write_text(pathlib.Path(dockerfile).read_text().replace('__REVISION__', revision))
PY
