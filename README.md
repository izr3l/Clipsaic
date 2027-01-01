# Clipsaic

Everything you've copied, in one place.

Clipsaic is a local-first GNOME clipboard manager. **1.1.0 Alpha 1** adds optional history expiration to the existing text/URL manager, floating masonry overlay, full-content search, keyboard navigation, and native preferences. Cards have independently measured heights rather than uniform rows. A traditional list view is also available. See the [product handoff](Clipsaic_Codex_Handoff.md) and [Phase 4.1 notes](docs/phase-4.md).

The license is [GPL-3.0-or-later](LICENSE). The provisional UUID remains `clipsaic-phase0@local.invalid` for upgrades of the development installation; it is not the final public namespace.

## Use the clipboard

Open with **Super+Shift+V** or the optional top-bar icon. GNOME's **Super+V** binding is preserved. The overlay opens near the pointer on its monitor, stays inside the usable work area, and puts the search entry in focus.

- Search full stored text case-insensitively, including text hidden by card truncation and pinned items. Empty searches and no-match results do not change history.
- Click a card's preview or press Enter on its focused card to restore the full original text to the clipboard. Use the receiving application's ordinary Paste action afterward.
- Pin/unpin, expand, or delete with the card's separate action buttons or context menu. Right-click, Menu, or Shift+F10 opens the context menu.
- Keep up to 100 recent items by default, plus five pins. Exact content/type recopies keep their stable ID; Recent moves newest first while pins retain their position.
- Use **Clear recent** to preserve pins, or confirm **Clear all…** to remove both sections.

| Shortcut | Action |
| --- | --- |
| Super+Shift+V | Open or close the overlay |
| Arrow keys | Move between cards; Down from search enters the results |
| Enter | Restore the focused item to the clipboard |
| Ctrl+P | Pin/unpin the focused card |
| Delete | Delete the focused card |
| Space | Open the full-content preview |
| Ctrl+F | Focus search |
| Menu / Shift+F10 | Open the focused card's context menu |
| Tab / Shift+Tab | Move between actionable controls |
| Escape | Close a context menu or preview first, then the overlay |

Search keeps normal text editing; card shortcuts do not delete text or pin items while search is focused. Active IME preedit is guarded, with real input-method checks still part of desktop QA. Full original content is rendered as text, never trusted markup. There is no automatic paste, URL opening, favicon fetch, or network preview.

## Appearance and preferences

Use the preferences button in the header, or run:

```sh
gnome-extensions prefs clipsaic-phase0@local.invalid
```

Native Libadwaita pages cover General, Appearance, Shortcuts, and Privacy & Storage. Choose masonry or list, set the preferred width, show/hide the top-bar icon, adjust retention, pause capture, and control local persistence and optional secret filtering. Shortcut capture refuses plain typing, reserved Super+V, and conflicts found in known GNOME keybinding settings. Other extensions may reserve additional shortcuts.

The default width is **520 logical pixels**, configurable from **320 to 1040**. Narrow panels use one column; wider panels add columns while preserving readable card widths. Width and view choices persist. Drag resizing is not implemented; the width preference is the initial sizing control. Native light/dark surfaces and focus styles are used, and the opening fade respects reduced-motion settings.

Icon actions show their fixed action names on hover or keyboard focus. The optional top-bar indicator uses an original masonry icon and switches to a pause symbol when recording is paused.

## Build, install, and upgrade

The confirmed target is **Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, GNOME Wayland**. Metadata targets Shell 51 only. Other Shell versions, X11, and other desktops have not been tested.

There are no downloaded runtime dependencies. Packaging uses Bash, `gnome-extensions`, `glib-compile-schemas`, and `zip`. Checks use Node.js, GJS, and Python 3; isolated desktop integration also uses GTK3/GTK4, Libadwaita, and GNOME Shell. Phase 3 native application tests use installed Firefox, Python PyGObject and GTK4 VTE. Their profiles and input are temporary and synthetic. Installed Ptyxis is listed for a later desktop pass because its child launcher requires the real user systemd manager.

```sh
./scripts/check.sh
./scripts/package.sh
python3 scripts/check-package.py
```

The package is `dist/clipsaic-phase0@local.invalid.shell-extension.zip`. First installs use `./scripts/install.sh`. Upgrade an existing development installation with:

```sh
./scripts/install.sh --replace
```

The installer preserves the enabled state and does not restart the desktop. GNOME caches extension modules, so save your work and log out and back in to load new code. Then enable it if needed:

```sh
gnome-extensions enable clipsaic-phase0@local.invalid
gnome-extensions info clipsaic-phase0@local.invalid
```

## Privacy and storage

Clipboard history is sensitive local data. History is **unencrypted JSON** at `${XDG_DATA_HOME:-$HOME/.local/share}/clipsaic/history.json`, in a 0700 directory with a 0600 data file. Writes replace the snapshot atomically without backups. Bounds remain 64 KiB of UTF-8 content per item, 8 MiB of content overall, and a 49 MiB serialized-file allowance for worst-case JSON escaping and metadata.

Pause stops new reads and never backfills copied content on resume. Turning **Save history to disk** off removes the saved snapshot, retaining current items only until the extension disables. A user-only screen-lock lifecycle may also disable the extension, so session-only items may be lost on lock. Pause itself is saved in GSettings.

**Expire recent items** is off by default. In Privacy & Storage, optionally choose 1 hour, 1 day, 7 days or 30 days since the latest copy. Pins are kept; an old pin may expire immediately when unpinned. Expiration applies to existing history and continues while capture is paused or storage is session-only. It removes expired content from the saved snapshot when writable. While the extension is disabled, overdue history is pruned on its next enable. See [expiration details and limitations](docs/phase-4.md).

Supported sensitive-format markers are checked before requesting text. Optional conservative patterns recognize private-key PEM headers, explicit Authorization Bearer lines, and recognizable GitHub token prefixes. They can miss secrets or skip copied examples; changing the filter affects new captures, not existing history. Pause before copying sensitive material.

Shell memory-cache offers are ignored because Mutter can reoffer text without its original sensitivity marker. This also excludes Shell-generated text and Clipsaic's own restorations. Reliable source-application identity is unavailable. The extension implements no telemetry, deliberate network requests, content logging, or copied-code execution.

Malformed or future-version files are preserved instead of silently replaced. Valid records can be recovered from a partially damaged file; a later mutation or configured retention pruning can save the recovered set. Explicit **Clear all** or disabling disk persistence clears saved history when removal succeeds. See [storage and recovery details](docs/phase-1.md#storage-and-recovery).

Deletion does not clear the system clipboard or another application's memory. It is logical removal, not guaranteed forensic erasure from storage, swap, snapshots, or backups.

## Verification and removal

**Static checks and the complete history/UI and expiration suites pass** in a real isolated GNOME Wayland session. Current coverage includes native preferences, restart/recovery, pin protection, exact age boundaries, recopy refresh, expiry during preview/context/search, timer cleanup, and protected-storage behavior. The preceding RC1 also passed Firefox/VTE copy/paste and mixed 1×/2× virtual-display checks. A separate pristine-ZIP smoke test passes with no app diagnostic endpoint or runtime exception stacks. See [the current verification record](docs/phase-4.md) and [earlier performance observations](docs/phase-3.md).

These [light](docs/screenshots/phase-2-light.png) and [dark](docs/screenshots/phase-2-dark.png) screenshots show the actual implementation using synthetic fixtures in the private compositor.

Run the full isolated synthetic-data harness and pristine-package check with:

```sh
./scripts/test-integration.sh --phase4
./scripts/test-integration.sh --release-smoke
```

Physical keyboard and IME behavior, actual screen-lock authentication, installed Ptyxis, physical/fractional-scale displays, high contrast/large text, and a longer memory observation remain on the desktop checklist. The earlier RC1 100-item profile observed a 477 ms median warm open including fade/test overhead and growth in whole-Shell RSS; it does not isolate extension resource cost. See [the scope and remaining checks](docs/phase-3.md#remaining-desktop-pass). No compatibility or performance claim is made for untested setups.

To stop recording before removal, pause or disable the extension. If saved history should also be removed, use **Clear all** first; uninstalling alone leaves user data intact.

```sh
gnome-extensions disable clipsaic-phase0@local.invalid
gnome-extensions uninstall clipsaic-phase0@local.invalid
```

No GitHub or GNOME Extensions publication has been performed. See [CHANGELOG.md](CHANGELOG.md).
