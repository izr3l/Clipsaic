# Changelog

## 1.1.0 Alpha 1 — Phase 4.1

- Added optional expiration of unpinned history since its latest copy, off by default. Presets cover 1 hour, 1 day, 7 days and 30 days; custom settings are preserved.
- Keep pins indefinitely. Unpinning an overdue item expires it before count retention can evict fresh recent data; loading and count-limit changes also apply age retention first.
- Added a single cancellable expiry timer, plus sweeps on load and actions. Expiration continues in paused/session-only mode and respects protected malformed/future storage.
- Preserve search and usable focus when automatic removal closes a preview or native context menu.
- Added focused engine/lifecycle tests, native preferences and expiration QA, and current-candidate package validation. This is the first incremental V1.1 enhancement; images, file references and other Phase 4 items remain pending.

## 1.0.0 RC1 — Phase 3

- Cancel in-flight clipboard reads synchronously at the locked session-mode boundary, guard asynchronous completion independently, and close the overlay immediately. Unlock never backfills.
- Add shared hover/focus action hints and an original symbolic masonry indicator icon.
- Extract diagnostics, synthetic fixtures, virtual input and screenshots into a private test adapter excluded from the installable ZIP. Add a pristine-package smoke test and archive validation.
- Add private native reliability, Firefox and native VTE/PTY copy/paste, two-monitor/scaling-capability and whole-compositor profiling checks. See the Phase 3 record for observed results and remaining desktop checks.
- Retain the provisional upgrade namespace, GPL-3.0-or-later, existing history/storage format and restore-then-paste workflow. This is a local release candidate; no public release has been published.

## Unreleased — Phase 2

- Added a floating masonry/list overlay with independently measured card heights, separate Pinned/Recent sections, full-content search, and full-text preview.
- Added card action controls, a native right-click/keyboard context menu, spatial keyboard navigation, accessible action traversal, and focus restoration.
- Added saved view/width preferences, optional top-bar indicator, native GTK4/Libadwaita preferences, and shortcut capture with reserved Super+V and known GNOME conflict checks.
- Added native light/dark styling and reduced-motion-aware opening animation. Width preferences provide sizing; drag resizing is not implemented.
- Passed layout/search/navigation tests, native preference-binding checks, and the complete isolated GNOME Wayland engine/UI suite. Verified unequal card heights, search, context menus, keyboard actions, responsive widths, and actual light/dark screenshots.
- Kept the existing private local history engine, storage recovery rules, provisional upgrade namespace, and GPL-3.0-or-later license. No public release has been published.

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
