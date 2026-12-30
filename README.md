# Clipsaic

Everything you've copied, in one place.

Clipsaic is a local-first GNOME clipboard manager under development. **Phase 1 provides the text/URL history engine**, connected to native clipboard capture and a small native panel. The planned masonry overlay, search, full keyboard navigation, and preferences window arrive in Phase 2. See the [product handoff](Clipsaic_Codex_Handoff.md) and [Phase 1 implementation notes](docs/phase-1.md).

The license is [GPL-3.0-or-later](LICENSE). The provisional UUID remains `clipsaic-phase0@local.invalid` so the installed Phase 0 probe can be upgraded; it is not the final public namespace.

## Current behavior

- Capture new regular-clipboard plain text and URLs automatically, preserving meaningful whitespace. PRIMARY selection is ignored.
- Keep 100 recent items by default, plus up to 5 pins. Exact content/type duplicates retain their ID; recopying moves recent entries to the top and updates copy time. Pins retain their position.
- Restore an item to the clipboard, pin/unpin it, or delete it through the panel. Use the receiving application's ordinary Paste action afterward.
- Clear recent history while keeping pins, or confirm **Clear all, including pinned…** to remove both sections.
- Pause capture, control saved history, and toggle conservative secret-pattern filtering.

Open the panel with **Super+Shift+V** or the top-bar clipboard icon. GNOME's **Super+V** binding is preserved. Preview labels are truncated; restoration uses the full original content. There is no automatic paste, URL opening, or network preview.

## Build, install, and upgrade

The local development target is **Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, GNOME Wayland**. Metadata targets Shell 51 only. Other Shell versions, X11, and other desktops have not been tested.

The project has no downloaded runtime dependencies. Packaging uses Bash, `gnome-extensions`, `glib-compile-schemas`, and `zip`. Checks use Node.js, GJS, and Python 3; isolated desktop integration also needs GTK3/GTK4 and GNOME Shell.

```sh
./scripts/check.sh
./scripts/package.sh
```

The package is `dist/clipsaic-phase0@local.invalid.shell-extension.zip`. For a first install, run `./scripts/install.sh`. To upgrade the already installed Phase 0 probe:

```sh
./scripts/install.sh --replace
```

The installer does not restart your desktop or explicitly enable the extension. GNOME caches extension modules, so save your work and log out and back in to load new code. Then enable it if necessary:

```sh
gnome-extensions enable clipsaic-phase0@local.invalid
gnome-extensions info clipsaic-phase0@local.invalid
```

## Settings

Panel switches expose **Pause recording**, **Save history to disk**, and **Ignore recognizable secret formats**. Remaining settings can be changed with GSettings using the installed schema directory:

```sh
clipsaic_schema_dir="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/clipsaic-phase0@local.invalid/schemas"
gsettings --schemadir "$clipsaic_schema_dir" list-recursively org.gnome.shell.extensions.clipsaic.dev
gsettings --schemadir "$clipsaic_schema_dir" set org.gnome.shell.extensions.clipsaic.dev history-limit 200
```

| Key | Default and effect |
| --- | --- |
| `history-limit` | `100`; allowed range 1–1000 unpinned entries. Lowering it evicts the oldest recent entries. |
| `persist-history` | `true`; setting it to `false` removes the saved snapshot and keeps current history in memory only, until the extension is disabled. |
| `recording-paused` | `false`; saved across enable/disable and login. Resuming never backfills the current clipboard. |
| `ignore-suspected-secrets` | `true`; optional filtering of three recognizable format groups, with false positives and missed secrets possible. |
| `toggle-clipsaic` | `['<Super><Shift>v']`; customizable without changing GNOME's Super+V setting. |

For example, to pause using the same schema directory:

```sh
gsettings --schemadir "$clipsaic_schema_dir" set org.gnome.shell.extensions.clipsaic.dev recording-paused true
```

## Privacy and storage

History is stored as **unencrypted JSON** at `${XDG_DATA_HOME:-$HOME/.local/share}/clipsaic/history.json`. The data directory is 0700 and the file 0600. Writes replace the snapshot atomically without creating backups. Each item is limited to 64 KiB of UTF-8 content; all stored content together is limited to 8 MiB. The serialized file is bounded to 49 MiB to allow worst-case JSON escaping plus metadata.

Invalid or future-version documents are preserved and block automatic replacement. Valid records from a partially damaged document can be recovered in memory; a history change or configured retention pruning may save the recovered set. Explicit **Clear all** or turning disk persistence off clears the saved file. Storage problems appear as a fixed panel status. See [recovery behavior](docs/phase-1.md#storage-and-recovery).

Sensitive-marked clipboard offers are skipped before text is read. A separate optional heuristic skips private-key PEM headers, explicit Authorization Bearer token lines, and recognizable GitHub token prefixes. This does not identify every password or secret, and copied examples can be false positives. Changing the heuristic affects new captures, not existing history. Pause is the reliable control when copying sensitive material.

Shell memory-cache offers are ignored because Mutter can drop sensitivity metadata when reoffering cached text. This also excludes Shell-generated text and Clipsaic's own restorations. The extension cannot control Mutter's clipboard cache or reliably identify the source application. No deliberate network requests, telemetry, content logging, or copied-code execution are implemented.

Clearing or deleting history does not clear the system clipboard or another application's memory. Removal is logical deletion, not guaranteed forensic erasure from storage, swap, snapshots, or backups. Session-only history is lost when the extension is disabled; GNOME's user-only lock lifecycle can also cause a disable/enable cycle.

## Verification and removal

`./scripts/check.sh` passes the pure logic tests, real GJS persistence checks in private temporary directories, and syntax/schema checks. **Phase 1 also passed integration in a real isolated GNOME Wayland session**, including pinning/deletion, stable IDs across a complete Shell process restart, private saved files, session-only mode, and preservation of future-version data. Historical Phase 0 results are retained separately in [its notes](docs/phase-0.md). Physical shortcut delivery, browser/terminal behavior, screen locking, themes, HiDPI, and monitor placement still need manual desktop checks.

To run the isolated integration harness:

```sh
./scripts/test-integration.sh
```

To stop recording before removing the extension, pause it or disable it. If you also want to remove saved history, use **Clear all** first; uninstalling the extension alone intentionally leaves user data intact.

```sh
gnome-extensions disable clipsaic-phase0@local.invalid
gnome-extensions uninstall clipsaic-phase0@local.invalid
```

No public GitHub or GNOME Extensions release has been published. See [CHANGELOG.md](CHANGELOG.md).
