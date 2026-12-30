# Phase 1: history engine

## Scope and target

Phase 1 replaces the synthetic-only probe with real text/URL history. It includes bounded retention, stable IDs, exact-content deduplication, pinning, deletion, pause, settings, and private atomic persistence. A native top-bar menu provides interim controls. Masonry/list layouts, search, the preferences window, and the complete keyboard interaction specification belong to Phase 2.

The confirmed local target remains Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, and GNOME Wayland. Metadata supports Shell 51 only. The provisional UUID and schema remain `clipsaic-phase0@local.invalid` and `org.gnome.shell.extensions.clipsaic.dev`; retaining them permits an upgrade of the development installation. The selected license is GPL-3.0-or-later.

## Engine semantics

`src/core/history-store.js` contains the pure history engine, with injected clock and UUID providers for deterministic tests. Snapshots and returned items are copies, so callers cannot mutate stored records. Supported records contain `id`, `type`, `mimeType`, `content`, `createdAt`, `lastCopiedAt`, and `pinned`.

| Behavior | Implemented rule |
| --- | --- |
| Recent limit | 100 by default; configurable from 1 to 1000. Pins are counted separately. |
| Pin limit | 5; a sixth pin is declined without replacing an existing pin. |
| Deduplication | Identical content of the same type keeps one stable ID and original creation time. |
| Recopy | Update last-copy time; move a recent item first. Pinned items retain their position and do not reappear in Recent. |
| Pin/unpin | Move between sections; unpin returns the item to the front of Recent, subject to retention. |
| Eviction | Remove the oldest unpinned item first. Pins are never evicted to make room for a new capture. |
| Clearing | Clear history keeps pins; confirmed Clear all removes both sections and the saved snapshot. |
| Content | Preserve meaningful whitespace exactly. Reject empty/whitespace-only text, NUL, malformed Unicode, and oversized values. |
| Bounds | 64 KiB UTF-8 per item; 8 MiB of content across both sections. |

IDs use a bounded ASCII format compatible with the persisted schema. Timestamps are canonical ISO-8601 values. Recopy clamps a backward wall-clock adjustment to the item's existing last-copy time. Import validates records and enforces limits before replacing engine state; snapshots preserve the canonical pinned-then-recent order.

`content-types.js` classifies complete trimmed HTTP(S) addresses conservatively as URLs without changing stored text. Other content remains text. Classification does not load a URL, favicon, or remote preview.

## Capture, settings, and interim panel

`clipboard-monitor.js` uses the event-driven Meta selection adapter verified in Phase 0. It observes regular CLIPBOARD, not PRIMARY, reads bounded UTF-8 chunks asynchronously with a 1.5-second deadline, and cancels pending reads when ownership changes, recording pauses, or the extension disables. Generation checks prevent stale callbacks from updating current history. There is no initial read on enable, resume, or unlock.

The panel offers Pinned and Recent submenus with short text previews. Each item has **Restore to clipboard**, **Pin/Unpin**, and **Delete** actions. Restoration closes the panel and leaves the item ready for ordinary paste; direct paste is not implemented. The menu also exposes pause, disk-persistence and heuristic-filter switches, **Clear history (keep pins)**, and a confirmed **Clear all, including pinned…** action. Display previews are bounded and rendered as text; full original content is retained for restoration.

GSettings defaults:

| Key | Type | Default |
| --- | --- | --- |
| `toggle-clipsaic` | string array | `['<Super><Shift>v']` |
| `history-limit` | unsigned integer, 1–1000 | `100` |
| `persist-history` | boolean | `true` |
| `recording-paused` | boolean | `false` |
| `ignore-suspected-secrets` | boolean | `true` |
| `test-interface-enabled` | boolean | `false` |

The shortcut uses NORMAL and POPUP modes so the same chord can close its menu. GNOME's Super+V setting is not changed. Recording pause persists in GSettings, while new capture never backfills on resume. Turning persistence off removes the saved file but retains current engine items in memory until disable; turning it on saves current memory. A user-only lock cycle may disable the extension, so session-only entries are not restored afterward. Actual lock behavior still needs a manual desktop check.

Use the installed schema directory for commands, for example:

```sh
clipsaic_schema_dir="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/clipsaic-phase0@local.invalid/schemas"
gsettings --schemadir "$clipsaic_schema_dir" get org.gnome.shell.extensions.clipsaic.dev history-limit
gsettings --schemadir "$clipsaic_schema_dir" set org.gnome.shell.extensions.clipsaic.dev history-limit 100
gsettings --schemadir "$clipsaic_schema_dir" set org.gnome.shell.extensions.clipsaic.dev recording-paused true
```

## Storage and recovery

The default file is `${XDG_DATA_HOME:-$HOME/.local/share}/clipsaic/history.json`. `persistence.js` uses an owner-controlled directory with mode 0700 and regular data file with mode 0600. It rejects symlinks, unsafe shared ancestors, unowned targets, and multiply linked data files; it repairs permissions on suitable existing owned targets. It does not deliberately create backup or quarantine files.

`history-schema.js` defines schema version 1. All content is plain, **unencrypted JSON**: permissions are not encryption. Gio replaces the destination atomically using a private file without a backup. History writes are batched at 250 ms and valid pending changes flush on normal disable. Deletion and clearing trigger prompt storage updates. No clipboard content is included in errors or logs.

Raw content is bounded to 8 MiB. Some control characters expand to six ASCII characters when JSON-escaped, so the complete serialized document is limited to `6 × 8 MiB + 1 MiB = 49 MiB`. Reads are bounded to that size, and outgoing documents are validated before writing.

| Load result | Behavior |
| --- | --- |
| Missing file | Start with an empty writable history. |
| Valid version-1 file | Load validated items, then apply configured retention. |
| Partially malformed records | Recover valid records in memory; the file reader does not rewrite the source. A subsequent engine save, including configured retention pruning during enable, may replace it with the recovered valid set. |
| Malformed root, invalid UTF-8, oversized file, or unsupported future schema | Preserve the file; do not automatically overwrite it. New captures can remain in memory, with a fixed storage-attention status. |
| Unsafe or unavailable target | Refuse unsafe access and report a fixed error state. |

Explicit **Clear all**, or deliberately switching disk persistence off, clears the saved snapshot and resets a protected-data condition when removal succeeds. Clear history retains pins and does not bypass a protected malformed/future document. An unsafe symlink is refused rather than followed or removed; repair such a path deliberately outside the extension. Uninstalling the extension leaves its user data in place.

Removal means logical deletion. It does not clear content in the system clipboard, other applications, backups, swap, snapshots, or storage remnants, and it is not a forensic-erasure guarantee.

## Privacy protections and limits

The supported `x-kde-passwordManagerHint` marker is checked before requesting text. Mutter 51.2 may reoffer cached text without the original marker after the producer exits, so every `Meta.SelectionSourceMemory` source is ignored. This also excludes Shell-generated text and Clipsaic's own restorations. The extension cannot control Mutter's own temporary cache. The exact source evidence and Phase 0 findings remain in [phase-0.md](phase-0.md).

The optional suspected-secret filter recognizes three groups:

- PEM private-key headers, including RSA, EC, DSA, OpenSSH, and encrypted private-key headers.
- Explicit `Authorization: Bearer` lines followed by at least 20 token characters.
- GitHub token prefixes `gh[pousr]_` or `github_pat_` followed by at least 20 token characters.

GitHub documents its prefixes in its [authentication reference](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github). This implementation uses conservative shape checks, not credential validation. It does not guess ordinary passwords or generic credential assignments. Valid examples in documentation can be false positives; many secrets and unmarked passwords will be missed. Disable the optional heuristic if needed, and use pause when copying sensitive data. Toggling the heuristic does not scan or purge existing items.

Reliable application identity is unavailable through the target clipboard API, so application exclusions are not claimed. The extension opts into only GNOME's normal user session and checks the locked state before reads and restoration. It does not implement network activity, telemetry, remote previews, arbitrary commands, trusted-markup rendering, or automatic opening of copied URLs.

The isolated-test D-Bus interface retains its development namespace. It requires both the test setting and the isolated-session environment flag. Its fixture-index operations expose counts and public fixture metadata, not arbitrary history contents. Normal installations do not export it.

## Verification record

`./scripts/check.sh` passes on the target machine. It runs Node's pure history/privacy/schema tests, GJS persistence tests using only private temporary directories, JavaScript/Python/shell syntax checks, and strict schema validation. Coverage includes deduplication, stable IDs, pin and history limits, ordering, exact whitespace, UTF-8 bounds, defensive import, snapshot isolation, secret-filter options, schema recovery, atomic roundtrips, permissions, protected future/malformed files, and unsafe-link refusal.

**Phase 1 integration passed on 2026-12-30** with `./scripts/test-integration.sh`: a private bus, temporary XDG directories, real Mutter Wayland compositor, and synthetic GTK3/GTK4 clients. No personal clipboard contents or normal history files were used. Observed results:

| Check | Result |
| --- | --- |
| Actual virtual-key shortcut opening/closing and unchanged Super+V | Pass |
| Plain text, exact multiline whitespace, URLs, and additional general text | Pass |
| GTK3/GTK4 recopy deduplication | Pass |
| PRIMARY, sensitive markers, suspected-secret and empty fixtures excluded | Pass |
| Oversized capture rejected; pause/resume without backfill | Pass |
| Native restoration read back by another client; no feedback loop | Pass |
| Pinned recopy preserves ID, five-pin maximum, sixth declined unchanged | Pass |
| Unpin, individual deletion, and clearing Recent while keeping pins | Pass |
| Populated interim menu opening/closing | Pass |
| Versioned saved snapshot with exact IDs and 0600/0700 permissions | Pass |
| Three disable/re-enable cycles with one capture handler and no backfill | Pass |
| History and stable IDs retained across a complete Shell process restart | Pass |
| Session-only mode removes disk data and loses memory at disable | Pass |
| Clear all removes disk/memory data without a delayed write restoring it | Pass |
| Future schema preserved while new data stays in memory; explicit reset restores saving | Pass |
| Shell extension error list empty | Pass |

Independent reviews found and resolved import-validation, Unicode/ID consistency, JSON expansion, and closed-menu content-retention issues. Final review found no remaining blockers. This is an engine integration result; physical desktop checks below remain separate.

Manual checks still required use synthetic clipboard data:

- Physical shortcut open/close, Escape/outside dismissal, and unchanged physical Super+V behavior.
- Browser and terminal copy/restoration with exact whitespace and their normal paste conventions.
- Panel pin/unpin/delete, five-pin warning, both clearing paths and clear-all cancellation/confirmation.
- Persistence across a real login, pause surviving disable/re-enable, and session-only behavior.
- Screen lock during reads and while the panel is open; no locked-session capture or resume backfill.
- Light/dark appearance, HiDPI, monitor placement, and performance profiling.

## Installation and next phase

Build with `./scripts/package.sh`; first installs use `./scripts/install.sh`. Upgrade the installed Phase 0 development extension with `./scripts/install.sh --replace`. The UUID is unchanged. GNOME caches JavaScript modules, so a logout/login is required to use the new implementation in the normal Wayland desktop. The scripts do not restart the desktop or explicitly enable the extension. No public publication has been performed.

The verified Phase 1 package was installed locally with `./scripts/install.sh --replace` on 2026-12-30. Installation preserved the enabled state and the live GNOME `toggle-message-tray` setting remained `['<Super>v', '<Super>m']`. The current desktop was not restarted; a fresh login remains necessary to load the updated modules.

Phase 2 can now build the masonry/list overlay and search over the pure history engine without putting persistence rules inside the UI. The complete card navigation and preferences interface remain separate work.
