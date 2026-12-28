#!/usr/bin/env bash
set -euo pipefail
released=${1:?Provide reviewed release timestamp}
[[ $# -eq 1 && $released =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]
epoch=$(/usr/bin/date -u -d "$released" +%s)
now=$(/usr/bin/date -u +%s)
[[ $epoch =~ ^[0-9]+$ && $now =~ ^[0-9]+$ && $((now - epoch)) -ge 86400 ]]
