#!/usr/bin/env bash
set -euo pipefail
[[ $(node --version) == v24.* ]] || { echo 'Node 24 required' >&2; exit 1; }
out=${1:?Provide an empty installation directory}
mkdir -p "$out"
[[ -z $(ls -A "$out") ]] || { echo 'Destination must be empty' >&2; exit 1; }
trap 'rm -f "$out/pnpm.tgz"' EXIT
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
  https://registry.npmjs.org/@pnpm/exe.linux-x64/-/exe.linux-x64-12.23.0.tgz -o "$out/pnpm.tgz"
printf '%s  %s\n' 8aeb5ad2b7e71fc3f81f572fb3107449fc0ef8a9be4e4cdf51d9d4992921bb51 "$out/pnpm.tgz" | sha256sum --check --status
mkdir "$out/bin"
tar -xzf "$out/pnpm.tgz" -C "$out/bin" --strip-components=1 package/pnpm
chmod +x "$out/bin/pnpm"
[[ $("$out/bin/pnpm" --version) == 12.23.0 ]]
