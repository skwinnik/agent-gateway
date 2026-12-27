#!/usr/bin/env bash
set -euo pipefail
out=${1:?Provide destination}
mkdir -p "$out"
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 \
  https://github.com/regclient/regclient/releases/download/v0.10.0/regctl-linux-amd64 -o "$out/regctl"
printf '%s  %s\n' b2450ad4ed69ed668ffc168d1b9e0b1371ac038e3d645eed3858791bf828909c "$out/regctl" | sha256sum --check --status
chmod +x "$out/regctl"
