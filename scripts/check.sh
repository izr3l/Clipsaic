#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_dir"
node --test tests/*.test.js
gjs -m scripts/test-persistence.js
while IFS= read -r -d '' source; do
    node --check "$source"
done < <(find src scripts tests -type f -name '*.js' -print0)
node --check extension.js
node --check prefs.js
glib-compile-schemas --strict --dry-run schemas
for script in scripts/*.sh; do
    bash -n "$script"
done
python3 -c 'import ast; from pathlib import Path; [ast.parse(path.read_text()) for path in Path("scripts").glob("*.py")]'
printf 'Static checks passed. Desktop integration requires the isolated GNOME test.\n'
