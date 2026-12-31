# Phase 2: clipboard overlay and preferences

This is the Phase 2 implementation record. See [Phase 3](phase-3.md) for the current candidate, extracted test harness, desktop checks and measured performance.

## Scope and target

Phase 2 replaces the interim Phase 1 menu with a floating clipboard overlay. It adds independently sized masonry cards, list view, full-content search, card actions and context menus, full-content preview, keyboard navigation, focus restoration, an optional indicator, and native preferences. The existing history engine and storage rules remain separate from the UI.

The confirmed target remains Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, and GNOME Wayland. Metadata supports Shell 51 only. The provisional UUID `clipsaic-phase0@local.invalid` and schema `org.gnome.shell.extensions.clipsaic.dev` are retained for development upgrades. Licensing remains GPL-3.0-or-later. Other Shell versions, X11, and other desktops are not verified.

## Overlay and layout

The overlay opens with Super+Shift+V or the optional clipboard indicator. It saves the previously focused window, opens near the pointer on that monitor, clamps to its usable work area, and focuses the search entry. Escape, the same global shortcut, outside click, and the Close clipboard button dismiss it. A context menu or full-content preview closes first when Escape is used. Closing returns focus to the prior window when it still exists and the session permits it; opening from Overview preserves that context.

The preferred width is 520 logical pixels and can be set from 320 to 1040 in preferences. Height is bounded to the usable monitor area, with a scrollable history region. The pure positioning helper handles offset and negative-coordinate monitors and clamps tiny available areas. Actual multi-monitor and HiDPI behavior still needs desktop QA.

Masonry uses measured preferred card heights and the shortest available column, with left-to-right tie breaking. Pinned and Recent sections are separate. Columns have equal widths and consistent gaps, while their vertical positions advance independently: there are no shared row heights. Narrow widths use one column; the default uses two; wider widths can use more. List mode uses one ordered column. View and width preferences persist.

The original handoff permits a width preference when drag resizing is not reliable. **Drag resizing is not implemented in this phase.** The saved width preference is the sizing control.

## Cards, search, and preview

Cards display bounded literal-text previews with a compact type/domain label and copy time. Short values remain compact; multiline or wrapping values are naturally taller, with a maximum preview height. No copied HTML, code, or URL is interpreted or rendered as trusted markup. A URL is not opened or fetched.

The main preview surface restores an item. Separate sibling buttons provide Pin/Unpin, Expand full item, and Delete, so action activation does not also restore it. Secondary actions remain visible for discoverability. Right-click, Menu, or Shift+F10 opens the native context menu with Restore to clipboard, Pin/Unpin, Expand full item, and Delete.

Search matches full stored text case-insensitively, including content hidden by truncation and pinned items. Matches retain their section order. A no-match state is explicit and does not alter history. Clear search resets the filter. Search work is batched while typing, and closed overlays are not continually rebuilt.

Space or the expand action opens a separate full-content view with Back and Restore to clipboard controls. It renders the complete text in a scrollable region. Escape returns to the cards before another Escape dismisses the overlay. The engine retains the unmodified original for restoration, regardless of preview truncation.

## Keyboard and focus

| Input | Behavior |
| --- | --- |
| Super+Shift+V | Toggle the overlay without changing GNOME's Super+V binding |
| Arrow keys on cards | Move spatially in masonry, logically in list view |
| Down in search | Enter the matching cards |
| Enter on a card | Restore its full original content, close, and return focus |
| Ctrl+P | Pin/unpin the focused card |
| Delete | Delete the focused card |
| Space | Open the focused card's full-content preview |
| Ctrl+F | Return to search |
| Menu / Shift+F10 | Open the card context menu |
| Tab / Shift+Tab | Traverse actionable controls |
| Escape | Close context menu or preview first, otherwise dismiss |

Vertical masonry navigation prefers the same column and falls back through horizontally overlapping cards across sections. Horizontal navigation chooses a nearby adjacent-column card. Stable IDs preserve selection through layout and history changes; after removal, selection moves to a surviving result or focus returns to search when none remain. Focused cards are scrolled into view.

Search keeps ordinary Space, Backspace, Delete, selection, and modified-arrow editing. Card-only destructive shortcuts are not applied while search is focused. Active input-method preedit is left to the text entry. Actual IME composition across real input methods remains a manual check; the presence of guards is not a claim that every IME has been tested.

Enter and Space on an action button activate that button rather than pasting the card. The main card restoration surface and action buttons are separate. Focus outlines make selected and actionable controls visible.

## Preferences and appearance

The header Preferences button or `gnome-extensions prefs clipsaic-phase0@local.invalid` opens the native GTK4/Libadwaita window. It contains General, Appearance, Shortcuts, and Privacy & Storage pages.

| Setting | Default / allowed values |
| --- | --- |
| `layout-mode` | `masonry`; masonry or list |
| `panel-width` | 520; 320–1040 logical pixels |
| `show-indicator` | true; shortcut remains available when hidden |
| `history-limit` | 100; 1–1000 unpinned items |
| `recording-paused` | false; persisted |
| `persist-history` | true; switching off removes the saved snapshot |
| `ignore-suspected-secrets` | true; optional conservative heuristic |
| `toggle-clipsaic` | Super+Shift+V |

Shortcut capture is an explicit native dialog. It requires Control, Alt, or Super with another key, reserves Super+V for GNOME, and refuses conflicts discovered in known GNOME keybinding schemas. Other extensions can reserve combinations that this check cannot identify. Reset changes only Clipsaic's own setting.

Native popup/search classes provide light/dark foregrounds and surfaces. Cards use restrained borders and visible accent focus states. The quick opening fade obeys animation and reduced-motion settings. This phase does not promise polished card-reposition animations or measured performance.

## Privacy and lifecycle

The [Phase 1 storage and privacy contract](phase-1.md#storage-and-recovery) remains in force: 100 recent entries by default plus five pins, 64 KiB per item, 8 MiB content overall, private atomic unencrypted JSON, and malformed/future-file protection. The saved directory is 0700 and its file 0600. Turning persistence off removes the saved file while retaining current memory only until disable; user-only lock lifecycle can also disable the extension.

Sensitive markers, optional conservative secret patterns, and Shell memory-source exclusion remain active. Source-application identity is not inferred from the focused window. There are no remote previews, telemetry, copied-code execution, or deliberate network requests. Deletion remains logical removal, not forensic erasure, and does not clear the system clipboard.

Search text, card actors, and full-content preview actors are cleared when the overlay closes. Disable cancels scheduled rendering/scrolling, closes modal/context UI, unregisters signals and keybindings, removes the indicator, and flushes valid pending history writes. Existing clipboard reads retain generation/cancellation guards.

The development test interface remains behind both an explicit test setting and the isolated-session environment flag. It offers fixed synthetic queries/keys, counts, IDs, geometry, and a fixed screenshot destination under the private test cache. It is not exported in a normal installation, and arbitrary history text is not included in test status or logs.

## Verification record

The static gate is `./scripts/check.sh`. It passes pure history/privacy/schema tests, GJS persistence checks in private temporary directories, layout/search/navigation tests, JavaScript/Python/shell syntax checks, and strict schema validation.

Native GTK tests in the private session have passed preference construction, two-way settings bindings, layout/width/indicator controls, shortcut validation, the reserved Super+V rule, known-GNOME conflict checks, shortcut reset, and opening/closing the capture dialog.

A real private GNOME compositor has rendered measured card heights of **243, 121, and 159 pixels** in a masonry layout, establishing that the implementation does not force equal-height rows. This is one concrete geometry observation rather than a general visual or performance certification.

**The complete Phase 2 engine and UI integration suite passed on 2026-12-31** with `./scripts/test-integration.sh`. The harness uses the real Wayland compositor, temporary XDG directories, private D-Bus, and public synthetic fixtures. It repeats the engine's persistence/restart/recovery tests and then verifies:

- Independently measured masonry heights and column stacking, plus list layout and selected-ID preservation.
- Search beyond preview truncation, no-match safety, clear search, and normal search editing.
- Modified-arrow selection, toolbar Delete safety, Tab action traversal, action activation without restoration, Ctrl+P, deletion, and last-card focus recovery.
- Native keyboard context menu, Escape returning from a menu or full preview before dismissing the overlay, and rendered full content beyond 800 characters.
- Actual 320/520/1040-width allocations, narrow search-entry bounds, and global shortcut operation with the indicator hidden.
- Native preferences construction and two-way bindings, shortcut validation/conflict checks/reset, and capture-dialog lifecycle.
- Light/dark screenshots after appearance and opening transitions finish.
- An empty Shell extension error list and no Clipsaic runtime exception stack in the private Shell log.

The focused development command is `./scripts/test-integration.sh --ui-only`; the full command above remains the regression gate. Screenshots below are actual captures from the private compositor with synthetic clipboard content.

| Light appearance | Dark appearance |
| --- | --- |
| ![Light masonry overlay with synthetic fixtures](screenshots/phase-2-light.png) | ![Dark masonry overlay with synthetic fixtures](screenshots/phase-2-dark.png) |

Review identified and resolved issues in vertical navigation, tiny-screen clamping, modified-arrow search editing, focus after the last result, narrow search-entry sizing, native scrollable preview containers, and capture-phase keyboard routing. The resulting cases are covered by the passing checks above. These tests do not replace the physical-desktop checks in Phase 3.

A final independent read-only review found no remaining P1/P2 correctness, privacy, destructive-input, or lifecycle findings. It checked the modal/context patterns against installed GNOME 51 source without accessing personal history or changing the desktop.

## Remaining Phase 3 checks

Use synthetic data for desktop QA:

- Physical shortcuts, outside-click dismissal, all action buttons, context menus, and clear-all cancellation/confirmation.
- Real IME preedit and text selection, modified arrows, and keyboard focus after deletion, empty search results, pinning, and preview dismissal.
- Browser and terminal copy/restoration using their normal paste conventions; direct paste remains deferred.
- Screen locking during reads and while the overlay or context UI is open, with no capture or old-clipboard backfill on unlock.
- Light/dark and high-contrast appearance, HiDPI/text scaling, multiple monitors, and work-area changes.
- Idle CPU, memory, overlay latency, and long histories before claiming performance characteristics.

Image/file history, rich text, expiration, saved snippets, and other desktops remain outside this phase.

## Build, upgrade, and publication

Build with `./scripts/package.sh`. First installation uses `./scripts/install.sh`; upgrade an existing development installation with `./scripts/install.sh --replace`. The package includes native preferences and compiled schemas. No desktop restart or enabled-state change is performed by the installer.

GNOME caches extension JavaScript. Save work and log out and back in to load the new implementation in the normal Wayland session, then enable the extension if needed. Disable/re-enable with cached modules is not a source reload. No GitHub or GNOME Extensions publication has been performed.

The reviewed Phase 2 package was installed with `./scripts/install.sh --replace` on 2026-12-31. The installer preserved the enabled state; the live GNOME Super+V setting remained `['<Super>v', '<Super>m']`. No logout or desktop restart was performed.
