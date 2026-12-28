#!/usr/bin/env bash
set -euo pipefail
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm build
