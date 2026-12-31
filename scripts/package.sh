#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
umask 077

if (($# != 0)); then
    printf 'Usage: %s\n' "$0" >&2
    exit 2
fi

project_dir=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
# This development UUID is intentionally provisional; keep metadata in sync.
extension_uuid=clipsaic-phase0@local.invalid

for tool in glib-compile-schemas gnome-extensions zip; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        printf 'Required tool is missing: %s\n' "$tool" >&2
        exit 1
    fi
done

stage_dir=$(mktemp -d "${TMPDIR:-/tmp}/clipsaic-package.XXXXXXXX")
trap 'rm -rf -- "$stage_dir"' EXIT
mkdir -- "$stage_dir/source" "$stage_dir/output"

# Explicit inputs keep project notes, tests and development scripts out of ZIPs.
for file in extension.js prefs.js metadata.json stylesheet.css LICENSE; do
    cp -- "$project_dir/$file" "$stage_dir/source/$file"
done
cp -R -- "$project_dir/src" "$project_dir/schemas" "$project_dir/icons" "$stage_dir/source/"
rm -f -- "$stage_dir/source/src/core/fixtures.js"
glib-compile-schemas --strict "$stage_dir/source/schemas"

gnome-extensions pack \
    --extra-source=src \
    --extra-source=icons \
    --extra-source=LICENSE \
    --out-dir="$stage_dir/output" \
    "$stage_dir/source"

archive="$stage_dir/output/$extension_uuid.shell-extension.zip"
if [[ ! -f "$archive" ]]; then
    printf 'Package UUID differs from the provisional UUID expected by the scripts.\n' >&2
    exit 1
fi
# The GNOME packer includes schema XML but deliberately omits the compiled cache.
# Include it at the path Extension.getSettings() uses for direct local installs.
(
    cd -- "$stage_dir/source"
    zip -q "$archive" schemas/gschemas.compiled
)
mkdir -p -- "$project_dir/dist"
cp -- "$archive" "$project_dir/dist/"
printf 'Created %s/dist/%s.shell-extension.zip\n' "$project_dir" "$extension_uuid"
