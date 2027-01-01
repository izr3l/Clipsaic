#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
unset CLIPSAIC_UI_ONLY CLIPSAIC_PHASE3 CLIPSAIC_PHASE3_ONLY CLIPSAIC_RELEASE_SMOKE CLIPSAIC_DESKTOP_ONLY CLIPSAIC_PHASE4 CLIPSAIC_PHASE4_ONLY
if (($# > 1)); then
    printf 'Usage: %s [--ui-only|--phase3|--phase3-only|--desktop-only|--phase4|--phase4-only|--release-smoke]\n' "$0" >&2
    exit 2
fi
case "${1:-}" in
    '') ;;
    --ui-only) export CLIPSAIC_UI_ONLY=1 ;;
    --phase3) export CLIPSAIC_PHASE3=1 ;;
    --phase3-only) export CLIPSAIC_PHASE3=1 CLIPSAIC_PHASE3_ONLY=1 ;;
    --phase4) export CLIPSAIC_PHASE4=1 ;;
    --phase4-only) export CLIPSAIC_PHASE4=1 CLIPSAIC_PHASE4_ONLY=1 ;;
    --desktop-only) export CLIPSAIC_PHASE3=1 CLIPSAIC_PHASE3_ONLY=1 CLIPSAIC_DESKTOP_ONLY=1 ;;
    --release-smoke) export CLIPSAIC_PHASE3=1 CLIPSAIC_RELEASE_SMOKE=1 ;;
    *) printf 'Unknown integration option.\n' >&2; exit 2 ;;
esac
project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
"$project_dir/scripts/package.sh"
python3 "$project_dir/scripts/check-package.py"
export CLIPSAIC_PHASE0_PARENT_BUS=${DBUS_SESSION_BUS_ADDRESS:-none}
exec dbus-run-session --config-file="$project_dir/scripts/test-session-bus.conf" -- python3 "$project_dir/scripts/integration-runner.py"
