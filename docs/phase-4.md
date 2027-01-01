# Phase 4.1: optional history expiration

This is the first incremental V1.1 enhancement, **1.1.0 Alpha 1**, extension version **5**. It adds optional expiration of recent text and URL history. It does not complete the full V1.1 feature set.

The provisional UUID `clipsaic-phase0@local.invalid`, schema `org.gnome.shell.extensions.clipsaic.dev`, and GPL-3.0-or-later license remain unchanged. The target remains Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, and Wayland. A final public namespace and GitHub repository remain deferred; nothing has been published.

## Choose a retention age

Open **Preferences → Privacy & Storage → Expire recent items**. Expiration is **Off by default**, preserving the previous count-based retention behavior until an age is selected.

| Choice | Time since the latest copy |
| --- | --- |
| Off | No age expiration |
| After 1 hour | 3,600 seconds |
| After 1 day | 86,400 seconds |
| After 7 days | 604,800 seconds |
| After 30 days | 2,592,000 seconds |

The underlying `history-max-age` setting accepts integer seconds from 0 to 31,536,000; 0 means Off. A valid custom interval configured outside the window is displayed as a **Custom** choice and retained exactly. Opening preferences or receiving an external settings update does not silently replace it with a preset.

Changing the age applies to **existing history**, not just future copies. Selecting a shorter interval can immediately remove overdue recent items. Choosing Off stops future expiration; it does not recover entries already removed.

## What expires

Age is measured from each item's stored `lastCopiedAt` timestamp. An unpinned item becomes due when the elapsed wall-clock duration reaches the selected interval. This is a duration such as 24 hours, not the next calendar-day boundary.

- **Pinned items are always kept**, subject to the existing five-pin limit. Expiration does not unpin them.
- An old pin may expire immediately when unpinned because unpinning does not invent a new copy time. The preferences subtitle explains this behavior.
- Copying a retained item again from an application refreshes its last-copy time. Merely opening the overlay or restoring an item from history does not refresh its age.
- Pause stops new capture, while expiration of existing recent items continues. Session-only history also ages while it remains in memory.
- Surviving items keep their content, IDs and order. Expiration updates byte accounting and the displayed history; a removed item cannot subsequently be restored through a stale card action.

Age cleanup occurs before applying the configured recent-count limit during load, when changing the count limit, and when unpinning. This prevents an expired, formerly pinned item at the front of Recent from causing a fresher item to be evicted first. The existing item, content-size and pin limits remain in force.

## Scheduling and lifecycle

The application checks for overdue items when loading history, before new capture and relevant item actions, before opening the overlay, and when saving. Changing the expiration preference applies the new policy immediately.

Only **one expiration timer** is scheduled per enabled extension instance. It targets the next unpinned deadline, with a maximum interval of 60 seconds between checks to notice clock changes and suspension. No age timer is scheduled when expiration is Off, history is empty, or only pinned items remain. This does not poll or reread the system clipboard.

Wall-clock corrections affect age: moving the clock forward can make an item overdue, while moving it backward delays its deadline. Future timestamps are not treated as expired. A temporarily invalid clock leaves history unchanged and retries without a busy loop. Timer delivery remains subject to GNOME's main-loop scheduling; this is not a precise deletion-time guarantee.

Disabling the extension cancels its timer and scheduled UI work. There is **no background expiration process while disabled**. A saved file can therefore retain overdue data while the extension is disabled; the next enable/load applies retention before presenting history. GNOME's user-mode lock lifecycle can also disable the extension, as documented in Phase 3. Session-only history is discarded on disable rather than retained for a later enable.

## Persistence and removal limits

The JSON history format remains **schema version 1**. The expiration preference is stored in GSettings; no new history migration or image asset directory is introduced. Existing private-directory permissions, atomic writes, bounded loading and recovery behavior remain in place.

Expiration removes overdue recent items from memory and saves the surviving set when persistence permits. Malformed or future-version files retain the existing overwrite protection: expiration alone does not replace an unsupported document. Explicit Clear all and turning persistence off retain their existing reset/removal behavior. See the [Phase 1 storage contract](phase-1.md#storage-and-recovery).

Expiration is logical removal, **not secure erasure**. It does not clear the system clipboard, another application's memory, swap, snapshots, backups or previously copied data. History remains local, unencrypted JSON when persistence is enabled.

## Verification

Use only public synthetic fixtures for QA:

```sh
./scripts/check.sh
./scripts/test-integration.sh --phase4
./scripts/test-integration.sh --phase4-only
./scripts/test-integration.sh --release-smoke
python3 scripts/check-package.py
```

`--phase4` runs the complete history, native preferences and overlay suite before the expiration cases. `--phase4-only` runs the focused expiration cases plus native preferences. `--release-smoke` loads the pristine packaged application with an independent private keyboard controller; application diagnostics must remain absent from that ZIP.

The harness uses a separate real GNOME Wayland compositor, private D-Bus, temporary XDG directories and memory-backed settings. It does not inspect or expire the user's actual history. Core and lifecycle cases cover exact age boundaries, disabled expiration, pins, recopy, unpin, clock behavior, byte accounting, save/load ordering and timer cleanup. Native cases additionally exercise preferences/custom values, open overlays and previews, capture pause, session-only mode, disable/re-enable, saved survivors and future-file protection.

### Result record

**The full `--phase4` suite passed on 2027-01-01**, including the complete history/UI and native preferences regression suite followed by the expiration cases. Static checks and focused core/lifecycle tests also passed. The final native UI check passed and its actual Privacy page capture was visually inspected.

The **pristine Alpha 1 ZIP smoke test passed**: three native virtual-key open/Escape-close cycles, no diagnostic D-Bus endpoint, no lifecycle errors and no Clipsaic runtime exception stacks. Package validation checked both XML and compiled defaults: expiration is Off. An independent final source review found no remaining concrete P1/P2 issue.

- [Phase 4 expiration and regression results](phase-4-results.json)
- [Pristine Alpha 1 ZIP smoke result](phase-4-release-smoke.json)
- [Actual native Privacy & Storage page](screenshots/phase-4-preferences.png), shown with a synthetic one-day choice; the default is Off.

The [Phase 3 desktop and performance limitations](phase-3.md#remaining-desktop-pass) still apply. Actual authentication lock/unlock, physical keyboard and IME behavior, installed Ptyxis, physical/fractional-scale displays, large text/high contrast and a longer memory observation remain manual checks. The Phase 3 whole-Shell memory growth observation is not an extension-only measurement, and this increment does not claim to resolve it.

## Build and load

```sh
./scripts/package.sh
./scripts/install.sh --replace
```

The archive remains `dist/clipsaic-phase0@local.invalid.shell-extension.zip`. Replacement updates only the provisional extension's files and preserves its enabled state. Existing history and settings are retained; the new age setting defaults Off. On Wayland, save your work and **log out and back in** to load updated extension modules. The installer does not restart GNOME or perform that logout.

**Installed locally on 2027-01-01** with `--replace` and verified every installed file against the final ZIP. No fixtures or QA adapter were installed. GNOME’s message-tray binding remained `['<Super>v', '<Super>m']`. The new age policy was not enabled on the user’s history. No public release, user logout or desktop restart was performed. Work is on the local `phase-4-expiration` branch; no commit was created.

## Later Phase 4 increments

Image capture and local thumbnails, file/URI references, additional content styling, richer-format plain-text workflows and verified native auto-paste remain later increments. Reliable source-application exclusions remain conditional on source identification being available. Restore followed by the receiving application's ordinary Paste action remains the supported workflow.

This alpha adds expiration to the existing text/URL manager. It does not claim image/file support, complete V1.1 delivery, public stable-release readiness or support for other Shell versions/desktops.
