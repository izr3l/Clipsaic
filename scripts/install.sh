#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
umask 077

replace=false
if (($# == 1)) && [[ "$1" == --replace ]]; then
    replace=true
elif (($# != 0)); then
    printf 'Usage: %s [--replace]\n' "$0" >&2
    printf 'Use --replace only to replace this provisional Clipsaic extension.\n' >&2
    exit 2
fi

project_dir=$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
extension_uuid=clipsaic-phase0@local.invalid
"$project_dir/scripts/package.sh"
archive="$project_dir/dist/$extension_uuid.shell-extension.zip"

install_options=(--print-uuid)
if [[ "$replace" == true ]]; then
    install_options+=(--force)
fi
gnome-extensions install "${install_options[@]}" "$archive"

printf '\nInstalled %s. The installer did not change its enabled state.\n' "$extension_uuid"
printf 'On Wayland, save your work and log out and back in to load the new files.\n'
printf 'Then enable it if needed with: gnome-extensions enable %s\n' "$extension_uuid"
