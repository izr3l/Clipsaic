# Clipsaic

Everything you've copied, in one place.

Clipsaic is a local-first GNOME clipboard manager. **Phase 2 adds a floating masonry overlay, full-content search, keyboard navigation, and native preferences** to the tested text/URL history engine. Cards have independently measured heights rather than uniform rows. A traditional list view is also available. See the [product handoff](Clipsaic_Codex_Handoff.md) and [Phase 2 notes](docs/phase-2.md).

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

## Build, install, and upgrade

The confirmed target is **Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, GNOME Wayland**. Metadata targets Shell 51 only. Other Shell versions, X11, and other desktops have not been tested.

There are no downloaded runtime dependencies. Packaging uses Bash, `gnome-extensions`, `glib-compile-schemas`, and `zip`. Checks use Node.js, GJS, and Python 3; isolated desktop integration also uses GTK3/GTK4, Libadwaita, and GNOME Shell.

```sh
./scripts/check.sh
./scripts/package.sh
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

Supported sensitive-format markers are checked before requesting text. Optional conservative patterns recognize private-key PEM headers, explicit Authorization Bearer lines, and recognizable GitHub token prefixes. They can miss secrets or skip copied examples; changing the filter affects new captures, not existing history. Pause before copying sensitive material.

Shell memory-cache offers are ignored because Mutter can reoffer text without its original sensitivity marker. This also excludes Shell-generated text and Clipsaic's own restorations. Reliable source-application identity is unavailable. The extension implements no telemetry, deliberate network requests, content logging, or copied-code execution.

Malformed or future-version files are preserved instead of silently replaced. Valid records can be recovered from a partially damaged file; a later mutation or configured retention pruning can save the recovered set. Explicit **Clear all** or disabling disk persistence clears saved history when removal succeeds. See [storage and recovery details](docs/phase-1.md#storage-and-recovery).

Deletion does not clear the system clipboard or another application's memory. It is logical removal, not guaranteed forensic erasure from storage, swap, snapshots, or backups.

## Verification and removal

**Static checks and the complete engine/UI integration suite pass** in a real isolated GNOME Wayland session. Coverage includes measured independent masonry heights, full-content search, native keyboard actions and context menus, full previews, responsive widths, preferences bindings, restart persistence, and storage recovery. The private Shell log has no Clipsaic runtime exception stacks. See [the verification record](docs/phase-2.md#verification-record).

These [light](docs/screenshots/phase-2-light.png) and [dark](docs/screenshots/phase-2-dark.png) screenshots show the actual implementation using synthetic fixtures in the private compositor.

Run the isolated synthetic-data harness with:

```sh
./scripts/test-integration.sh
```

Physical keyboard delivery, real IME behavior, browser/terminal workflows, screen locking, HiDPI, multiple monitors, and performance still need the Phase 3 desktop checks. No compatibility or performance claim is made for untested setups.

To stop recording before removal, pause or disable the extension. If saved history should also be removed, use **Clear all** first; uninstalling alone leaves user data intact.

```sh
gnome-extensions disable clipsaic-phase0@local.invalid
gnome-extensions uninstall clipsaic-phase0@local.invalid
```

No GitHub or GNOME Extensions publication has been performed. See [CHANGELOG.md](CHANGELOG.md).
