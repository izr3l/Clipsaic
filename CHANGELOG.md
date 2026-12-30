# Changelog

## Unreleased — Phase 1

- Added real plain-text/URL capture and a bounded pure history engine with stable IDs, timestamps, exact-content deduplication, configurable recent retention, and five independent pins.
- Added pin/unpin, deletion, clearing with pin preservation, confirmed clear-all, native restoration, and interim native menu controls.
- Added persisted pause, optional conservative secret-format filtering, and a session-only option that removes the saved snapshot when disk persistence is disabled.
- Added versioned unencrypted JSON persistence with private permissions, atomic replacement, bounded loading, partial recovery, and protection against automatic overwrite of malformed or future-version data.
- Passed pure history/privacy/schema tests, private GJS persistence checks, and real isolated GNOME Wayland integration including complete Shell restart, session-only mode, and future-schema recovery.
- Retained the provisional Phase 0 UUID for local upgrades. Masonry/search/preferences remain Phase 2 work.

## Unreleased — Phase 0

- Established Fedora 45 / GNOME Shell and Mutter 51.2 / GJS 1.90.2 / Wayland as the local development target.
- Added an event-driven clipboard feasibility probe restricted to built-in synthetic text, multiline, and URL fixtures.
- Added a diagnostic panel, Super+Shift+V registration, pause without backfill, native clipboard restoration, and lifecycle cleanup.
- Added bounded asynchronous reads, recognition of the `x-kde-passwordManagerHint` sensitivity marker, and exclusion of Shell cache sources that lose that marker.
- Added passing fixture/MIME tests, static checks, and isolated headless GNOME Wayland integration with GTK3/GTK4 and real virtual-key shortcut dispatch.
- Added ZIP packaging, a local installer with explicit replacement, and GPL-3.0-or-later licensing.

Phase 0 did not provide clipboard history, persistence, search, pins, the masonry interface, or automatic paste. The extension UUID remains provisional and no public release has been published.
