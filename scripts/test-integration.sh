#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
"$project_dir/scripts/package.sh"
export CLIPSAIC_PHASE0_PARENT_BUS=${DBUS_SESSION_BUS_ADDRESS:-none}
exec dbus-run-session --config-file="$project_dir/scripts/test-session-bus.conf" -- python3 "$project_dir/scripts/integration-runner.py"
