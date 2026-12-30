# Phase 0: GNOME Wayland feasibility

## Scope and environment

This milestone investigates native clipboard events, bounded plain-text reads, native clipboard restoration, a global shortcut, and enable/disable cleanup. It deliberately uses public synthetic fixtures rather than retaining personal clipboard history. It does not implement Phase 1's history engine or Phase 2's masonry UI.

The local target reports Fedora 45, GNOME Shell 51.2, Mutter 51.2, GJS 1.90.2, `XDG_CURRENT_DESKTOP=GNOME`, and `XDG_SESSION_TYPE=wayland`. The installed packages inspected were `gnome-shell-51.2-1.fc45.x86_64`, `mutter-51.2-1.fc45.x86_64`, and `gjs-1.90.2-1.fc45.x86_64`.

The development namespace is `clipsaic-phase0@local.invalid`; the GSettings schema is `org.gnome.shell.extensions.clipsaic.dev`. Both are provisional. The owner's selected license is GPL-3.0-or-later. There is no public repository or publication yet.

## API findings and decisions

The authoritative target-version evidence is installed locally:

- `/usr/lib64/gnome-shell/libshell-51.so`, particularly its resources `extensions/extension.js`, `extensions/sharedInternals.js`, `ui/windowManager.js`, `ui/extensionSystem.js`, `ui/sessionMode.js`, and `ui/shellDBus.js` under `/org/gnome/shell/`.
- `/usr/lib64/mutter-51/Meta-51.typelib` and the matching Clutter/Cogl typelibs.
- `/usr/lib64/gnome-shell/St-51.typelib` and `Shell-51.typelib`.

| Operation | Phase 0 implementation |
| --- | --- |
| Observe clipboard changes | `global.display.get_selection()` and `Meta.Selection::owner-changed` |
| Select the normal clipboard | Only `Meta.SelectionType.SELECTION_CLIPBOARD`; PRIMARY is ignored |
| Inspect offered formats | `Meta.SelectionSource.get_mimetypes()` |
| Read text | `Meta.SelectionSource.read_async()` / `read_finish()`, then bounded asynchronous `Gio.InputStream` reads |
| Restore plain text | `St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text)` |
| Register shortcut | `Main.wm.addKeybinding()` with `Meta.KeyBindingFlags.IGNORE_AUTOREPEAT` and `Shell.ActionMode.NORMAL \| Shell.ActionMode.POPUP` |
| Unregister shortcut | `Main.wm.removeKeybinding()` during disable |
| Lock boundary | Default user-only extension lifecycle, plus a `Main.sessionMode.isLocked` guard |

The shortcut registration result is checked against `Meta.KeyBindingAction.NONE`. Failure leaves the panel icon available and displays a fixed diagnostic message. This does not establish comprehensive conflict detection for other installed extensions.

The existing GNOME `toggle-message-tray` setting was observed as `['<Super>v', '<Super>m']`. Clipsaic registers its own `toggle-clipsaic` schema key with default `['<Super><Shift>v']` and does not write GNOME's system shortcut keys.

**Restoration is the baseline.** Phase 0 does not implement automatic paste. No safe cross-application native paste workflow has been demonstrated, so the user performs the receiving application's ordinary paste action. Terminal-specific shortcuts are not guessed. The isolated harness uses a fixed virtual-key Super+Shift+V chord solely to verify actual shortcut dispatch; this is not a paste mechanism.

GNOME Shell reads extension modules as ES modules and caches imported code. The installed `ReloadExtension` D-Bus implementation returns `NOT_SUPPORTED`; simply disabling and enabling a changed extension does not load new JavaScript. Use a fresh Shell process for development, or log out and back in for the installed Wayland session. Existing enable/disable cycles remain useful for testing lifecycle cleanup with unchanged code.

## Synthetic fixtures and panel

`src/core/fixtures.js` defines these exact values. Escapes in the table describe actual line breaks rather than literal backslash characters:

| Index | Fixture ID | Exact content represented as a JSON string |
| --- | --- | --- |
| 0 | `text` | `"Clipsaic Phase 0 fixture: plain text"` |
| 1 | `multiline` | `"Clipsaic Phase 0 fixture:\n  meaningful spaces\nsecond line\n"` |
| 2 | `url` | `"https://example.invalid/clipsaic-phase-0"` |

Fixture 1 contains two spaces before `meaningful spaces` and a final newline. Matching is exact: trimming or adding whitespace changes the value and the probe discards it. Type detection and deduplication are future work.

The panel contains a fixed status message, **Pause recording**, and **Restore last synthetic fixture**. It stores only the last recognized fixture ID, not text supplied by the clipboard. Restoring uses the corresponding built-in fixture constant. The panel closes after restoration. It has no search, card previews, pins, delete action, or persisted history.

The GTK3/GTK4 helpers are guarded by `CLIPSAIC_PHASE0_ISOLATED=1` and are intended only inside the private test session established by the integration launcher. Do not set this variable to bypass that guard on the normal desktop. The runner uses commands of this form with its isolated environment:

```sh
gjs -m scripts/fixture-client.js 0 --hold-ms 400
gjs -m scripts/fixture-client.js 1 --hold-ms 400
gjs -m scripts/fixture-client.js 2 --hold-ms 400
gjs -m scripts/fixture-client.js 0 --primary --hold-ms 400
gjs -m scripts/fixture-client.js 0 --sensitive --hold-ms 400
gjs -m scripts/fixture-client.js 0 --large --hold-ms 400
gjs -m scripts/fixture-client.js --expect 1
gjs -m scripts/fixture-client-gtk3.js 1
```

`--sensitive` adds the synthetic marker; `--large` offers 65,537 ASCII bytes. The helper displays a focused Wayland surface, offers fixtures, or compares received text against a built-in fixture. Its output reports fixed PASS/FAIL messages rather than clipboard text.

## Privacy, boundaries, and lifecycle

- No startup read occurs. Enabling, unlocking, or resuming does not backfill the existing clipboard.
- Changing owners, pausing, or disabling cancels the current read and invalidates its generation. Late callbacks cannot replace current state. Disable disconnects the selection signal, removes the keybinding and panel, and unexports the optional test interface.
- Text reads have a 64 KiB bound and a 1.5-second deadline. Oversized, unsupported, malformed UTF-8, unavailable, and timed-out offers receive fixed diagnostic states. Arbitrary clipboard text exists transiently during matching and is not retained afterward.
- `x-kde-passwordManagerHint` in offered MIME types causes an early skip. The marker's payload is not read. This is one convention, not a guarantee that passwords or secrets can be identified. Source-application exclusions and suspected-secret pattern filters are not implemented.
- **Verified cache edge case:** Mutter 51.2 caches one preferred text/image format and reoffers it as `Meta.SelectionSourceMemory` when its owner exits. The original sensitivity marker is not preserved. The probe ignores every memory-source offer before requesting text, preventing capture after a sensitive producer exits and preventing self-restoration capture. This deliberately excludes Shell-generated text too. It cannot prevent Mutter itself from temporarily caching the bytes. The behavior is confirmed by the [exact Mutter 51.2 implementation](https://raw.githubusercontent.com/GNOME/mutter/51.2/src/core/meta-clipboard-manager.c) and the synthetic owner-exit integration test.
- Counters, status text, and a matching fixture ID are held in memory. Disable clears the monitor. Pause is not persisted in this feasibility probe.
- No clipboard data directory, history JSON, recovery backup, or image asset is created. Storage permissions and atomic history persistence belong to Phase 1. The ZIP and temporary test workspace contain public source and fixtures only.
- Logging uses fixed lifecycle or diagnostic messages. Clipboard contents and content-bearing exception messages are not logged. URLs and copied code are neither executed nor opened.
- The test-only interface at `/org/gnome/Shell/Extensions/ClipsaicPhase0` is disabled by default. It requires both the test setting and isolated environment flag. It provides status, panel toggling, pause control, restoration by built-in fixture index, Overview dismissal, and a fixed virtual shortcut chord. It accepts no arbitrary text, keys, or code.

Deletion and encrypted storage are not implemented because this milestone has no persistent history. Future history removal will be logical deletion, not a forensic erase guarantee.

## Verification record

Packaging has been exercised: the ZIP contains the runtime sources, license, XML schema, and `schemas/gschemas.compiled`. Extracting it into a temporary directory and loading its schema with `Gio.SettingsSchemaSource.new_from_directory()` successfully created `Gio.Settings` for `org.gnome.shell.extensions.clipsaic.dev`. Bash syntax checks passed for the packaging and installer scripts.

The complete static gate is `./scripts/check.sh`. It runs the fixture/MIME unit tests, JavaScript and Python syntax checks, schema validation, and shell syntax checks. **Passed on 2026-12-30.** Syntax checks do not prove that Shell APIs or UI behavior work.

The integration command is `./scripts/test-integration.sh`. **Passed on 2026-12-30**, with these observed results:

| Check | Result |
| --- | --- |
| Super+Shift+V registration and actual virtual-key open/close, including closing in POPUP mode | Pass |
| Exact plain-text, multiline/whitespace, and URL capture from GTK4 | Pass |
| Capture from a second application/toolkit using GTK3 | Pass |
| PRIMARY owner events observed and excluded | Pass |
| Sensitive marker visible and skipped, including after producer exits | Pass |
| 65,537-byte capture rejected at the 64 KiB boundary | Pass |
| Pause across a live clipboard owner; resume does not backfill | Pass |
| St.Clipboard restoration read back by a GTK4 application | Pass |
| No repeating capture loop after restoration | Pass |
| Three disable/re-enable cycles; no startup backfill, one capture handler each time | Pass |
| Super+V binding unchanged; Shell extension error list empty | Pass |

A separate read-only review identified and resolved two issues before the final run: allowing shortcut dismissal in POPUP mode and keeping the paused producer alive across resume. The final review reported no blockers.

The last headless harness issue was loss of its only keyboard device when the extension was disabled. The opt-in test instance now creates its virtual keyboard on every enable, releases it on disable, and explicitly focuses only the known synthetic test windows with a fresh compositor timestamp. The final run verified capture after each of three re-enable cycles.

The runner starts a real GNOME Shell/Mutter headless Wayland compositor with a virtual 1280×800 monitor, a private D-Bus session without service auto-activation, temporary XDG directories, and in-memory GSettings with test-only overrides. GTK3/GTK4 fixture clients use that compositor's clipboard. It does not install into or restart the normal desktop. Expected missing-calendar/portal-service diagnostics can occur because the test deliberately omits auxiliary services; the extension error list is checked separately. Headless integration exercises actual compositor APIs but does not establish everyday desktop application behavior or visual quality.

Virtual shortcut delivery establishes the compositor keybinding path, while physical keyboard delivery still needs a manual check. Successful GTK fixture transfer does not establish browser and terminal clipboard behavior.

The reviewed package was installed successfully into this user's extension directory on 2026-12-30 using `./scripts/install.sh`, without replacement or automatic enabling. The live desktop's `toggle-message-tray` setting remained `['<Super>v', '<Super>m']`. A fresh login is still required before this new UUID can be enabled in the normal GNOME session. No logout or Shell restart was performed.

## Manual desktop checks still required

Use only the synthetic fixtures during these checks:

- Install and load in a fresh GNOME Wayland session; verify enable, disable, and repeated re-enable without stale panel icons or shortcut callbacks.
- Press physical Super+Shift+V to open/close; check that physical Super+V still opens GNOME's notification/calendar interface. Check Escape and outside-click dismissal.
- Copy fixture 0 from a browser and a terminal using their regular Copy actions. Confirm matching status and restoration into each application using its normal Paste action.
- Copy the multiline fixture with its spaces and final newline intact; confirm exact restored content. Merely highlight text and verify PRIMARY does not become a recognized fixture.
- Pause, copy a different fixture, resume, and verify no backfill. Copy again and verify recognition resumes.
- Lock the screen during a pending transfer and while the panel is open; verify the extension does not remain visible or capture while locked, and does not read old clipboard contents on unlock.
- Exercise applications disappearing during reads, clipboard ownership loss, oversized content, and unsupported formats without Shell errors.
- Check light/dark themes, HiDPI, and more than one monitor. Confirm the diagnostic menu remains usable; placement and appearance are not yet certified.

Full history acceptance tests in the handoff remain out of scope until their implementation phases. Idle CPU, memory impact, and open latency have not been profiled.

## Architecture and next phases

`extension.js` owns lifecycle, diagnostic panel, shortcut, restoration, and the optional fixture-only test interface. `src/core/clipboard-monitor.js` owns event-driven reads, cancellation, bounds, pause, and fixed diagnostic states. `src/core/fixtures.js` contains public fixtures and MIME selection. `scripts/` provides packaging, installation, static checks, and the isolated GTK3/GTK4 integration harness.

Phase 1 adds the bounded history engine, deduplication, stable IDs, pin limits, privacy preferences, and private atomic persistence. Phase 2 adds the masonry/list overlay, full-content search, keyboard navigation, and preferences. Those features should reuse the confirmed native adapter rather than expanding this diagnostic panel into the product UI.

## Primary references

- [GNOME JavaScript: extension anatomy and session modes](https://gjs.guide/extensions/overview/anatomy.html)
- [GNOME JavaScript: creating and testing an extension](https://gjs.guide/extensions/development/creating.html)
- [GNOME JavaScript: extension review and cleanup guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
- [GNOME 45 developer notes: ES-module extension transition](https://release.gnome.org/45/developers/)
- [Mutter API reference: Selection](https://mutter.gnome.org/meta/class.Selection.html)
- [Mutter API reference: SelectionSource](https://mutter.gnome.org/meta/class.SelectionSource.html)
- [GNOME Shell St API reference: Clipboard](https://gnome.pages.gitlab.gnome.org/gnome-shell/st/class.Clipboard.html)

These upstream references explain the API families and workflow. Installed version-51 resources remain the authority for this target; current online API references may advance independently.
