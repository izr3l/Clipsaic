# Clipsaic — Product Specification & Codex Handoff

**Status:** Ready for implementation planning; Fedora/GNOME version to be verified locally.  
**Product name:** Clipsaic (Clipboard + Mosaic)  
**Tagline:** Everything you've copied, in one place.  
**Target:** Fedora Linux running GNOME Shell, prioritizing Wayland.  
**Product type:** Lightweight, local-first GNOME clipboard history extension.

---

## 1. Project brief

Build an original, fast, minimal clipboard manager for Fedora that automatically remembers copied items and makes them easy to retrieve without copying the original content again.

The central differentiator is a **masonry card layout**: clipboard entries appear as individual boxes of varying heights based on their content, rather than a conventional uniform list. The layout is inspired by the general idea of adaptive note cards, not an exact reproduction of Google Keep or another clipboard application. The interface must look like a cohesive, native GNOME utility with its own identity.

The extension should run unobtrusively throughout the user's desktop session. Opening, browsing, and dismissing the clipboard should be quick and should not interrupt the current workflow.

### Product principles

- **Lightweight:** no Electron, browser engine, large framework, unnecessary background services, or continual network activity.
- **Native:** integrate with GNOME and follow its light/dark appearance, scale, and keyboard conventions.
- **Visual:** adaptive masonry cards, meaningful previews, restrained typography, and smooth but subtle motion.
- **Keyboard-first:** all core operations are available without a mouse.
- **Private:** clipboard content and metadata remain local; no accounts, analytics, telemetry, advertising, or cloud synchronization.
- **Reliable:** bounded storage, safe persistence, deduplication, predictable shortcuts, and clean shutdown/reload.

## 2. Implementation environment

The user uses Fedora with GNOME and reported that `Super+V` already opens GNOME's calendar/notifications interface. Do not overwrite this shortcut or change system keybindings without an explicit user choice.

Before implementing, run these commands on the intended Fedora machine (not merely the Codex host if it differs):

```sh
cat /etc/fedora-release
echo "$XDG_CURRENT_DESKTOP"
echo "$XDG_SESSION_TYPE"
gnome-shell --version
```

Confirm the GNOME Shell major version, session type, installed tooling, and the target extension API. Wayland is the priority; X11 compatibility is desirable only if straightforward and actually tested. Do not claim cross-version or cross-desktop compatibility without verification.

### Recommended stack

| Layer | Technology |
| --- | --- |
| Integration and core logic | JavaScript using GJS (GNOME JavaScript bindings) |
| Overlay and cards | GNOME Shell St widgets and Clutter layout/input APIs |
| Preferences | GTK4 and Libadwaita, using version-compatible extension preferences APIs |
| Configuration and keybindings | GSettings schemas |
| Persistence | Bounded local JSON metadata and text; local asset files for images in a later phase |
| Distribution | Installable GNOME Shell extension ZIP; GitHub source; GNOME Extensions website when ready |

A GNOME Shell extension is preferred over a conventional standalone application because system-wide clipboard monitoring on Wayland is constrained and compositor integration matters. Do not assume standard GTK clipboard polling, wl-clipboard, X11 utilities, generic Wayland data-control, or simulated paste will work in GNOME Wayland.

Verify the actual GNOME Shell selection/clipboard APIs for the target version first. Use version-appropriate event-driven capture where possible. Prototype clipboard access and global shortcuts before investing heavily in the UI; if an API is unavailable, document limitations and propose an appropriate fallback rather than bypassing platform security.

## 3. Scope and functional requirements

### 3.1 Core: V1.0

- Automatically capture copied **plain text and URLs** across normal desktop applications, including terminal output copied to the regular clipboard.
- Monitor the normal clipboard selection, not mere text highlighting (PRIMARY selection), by default.
- Maintain clipboard history without requiring users to manually add items.
- Open or close the history using a customizable global shortcut; optionally expose a top-bar indicator.
- Default shortcut: **Super+Shift+V**. Preserve GNOME's existing Super+V binding.
- Default layout: masonry grid with two columns and variable card heights.
- Also offer a traditional list view with the selected preference persisted.
- Restore a chosen item to the system clipboard and close the overlay. Direct paste into the previous application is preferred when a verified native mechanism is available; otherwise use restore-to-clipboard, ready for ordinary paste, without pretending direct paste succeeded.
- Pin up to **5** entries; pinning keeps them independently of history retention limits.
- Unpin, delete individual items, clear unpinned history, and explicitly clear all items if desired.
- Type to search all stored text/URLs, including pinned items and full content hidden by preview truncation.
- Navigate visually using keyboard arrows; select, pin, delete, expand, and dismiss without the mouse.
- Deduplicate clipboard entries.
- Persist history and settings across logout/restart.
- Start automatically when the extension is enabled and the GNOME desktop starts.
- Include a usable pause/private mode, basic sensitive-content protection, and privacy-aware local storage from the first release.
- Provide configurable history limit and panel/view settings.

### 3.2 Enhanced functionality: V1.1

- Image history with local thumbnail previews and full data retained within explicit size/storage limits.
- File/URI references with filename, file icon, and available local metadata; do not duplicate entire file contents.
- Native auto-paste, if not already feasible in V1.0.
- Plain-text paste for items containing rich formats (text-only V1.0 items already paste as plain text).
- Content-aware detection and styling for code, URLs, images, file references, and text.
- Optional automatic expiration of unpinned items.
- Configurable application exclusions where reliable source identification is available.
- Refined sensitive-content handling and additional privacy preferences.
- More polished keyboard shortcuts, resize behavior, animations, and multi-monitor handling as needed.

### 3.3 Later: V2.0

- Reusable saved text snippets, separate from the bounded pinned clipboard items.
- Import/export of history or snippets, with clear warnings about potential sensitive content.
- Rich-text/multi-format preservation and paste.
- Other Linux desktop environments, only as separate integrations after GNOME is stable.

Do not let later features block delivery of the core clipboard workflow. No cloud sync, AI features, emoji/GIF picker, or other unrelated features are required.

## 4. Core behavior and edge cases

### Capture and history

- Default limit: 100 **unpinned** recent items, plus up to 5 pinned items.
- Treat identical content of the same type as one entry. Recopying an existing unpinned item moves it to the top, updates its last-copy time, and does not create another card.
- Recopying a pinned item updates its metadata but leaves it pinned; no duplicate appears in Recent.
- Keep the newest recent item first. Use stable IDs to preserve keyboard selection and avoid unnecessary visual reordering.
- Newly pinned content is removed from Recent and appears under Pinned. Unpinning returns it to Recent, subject to normal retention limits.
- When the fifth pin is reached, disable/decline more pins with a concise message such as “You can pin up to 5 items. Unpin one to continue.” Do not silently replace another pin.
- Eviction removes the oldest unpinned entry first.
- Avoid empty or unsupported entries. Preserve meaningful whitespace and line breaks rather than trimming actual stored content.
- Prevent feedback loops from restoring an entry to the clipboard. Reopening, selecting, or restoring cannot generate infinite capture events or duplicate content.
- Define and test what happens when the clipboard owner disappears, an application exits, the user logs out, or an item cannot be read.

### Deletion and clearing

- Individual deletion removes the selected item after an explicit action. Do not leave stale image assets in later versions.
- The normal “Clear history” action clears **unpinned** items, preserving pinned entries.
- A distinct “Clear all, including pinned” option must require clear confirmation. Make the distinction obvious.
- Deleting history does not automatically erase content already present in another application's clipboard or memory. If offering a separate “Clear system clipboard” action later, label it explicitly.
- History expiration, when enabled, affects only unpinned items by default.

### Search

- Search matches full stored content case-insensitively, with no network or external indexing service.
- Filter pinned and recent sections independently; maintain order of matches.
- Keep an empty-state message and provide a way to clear the search quickly.
- A search with no matching items must not alter or delete history.
- Prefer direct search input on opening or type-to-filter; coordinate with keyboard navigation so typing is never unexpectedly lost.

### Selection and paste

- Mouse click on a card or Enter on the focused card restores its item; action buttons must not trigger card paste.
- Save the previously focused window where the supported APIs allow.
- Close the overlay and return focus before attempting direct paste.
- Clipboard restoration must be the reliable baseline; automatic input injection is an optional, explicitly tested enhancement. Avoid privileged helper daemons, arbitrary command execution, root requirements, and unreliable X11-only shortcuts.
- Do not execute clipboard contents, interpret shell commands, or automatically open URLs.
- Terminal applications can have different paste conventions; do not blindly inject Ctrl+V into all applications. If automatic paste cannot be completed safely, leave the chosen item available for manual paste.
- Handle failed reads/writes gracefully with small, clear feedback.

## 5. User interface and design system

### 5.1 Overlay

Design a compact, floating panel over the active desktop context rather than a normal large app window. Dismiss with Escape, the same global shortcut, or clicking outside the overlay. Avoid stealing focus longer than necessary.

- Initial width: approximately **520 logical pixels**, with screen-bound clamping and accessible scaling.
- Suggested initial height: flexible, bounded to the active monitor's usable work area, with a scrollable history region (e.g. approximately 60–70% of available monitor height on typical screens).
- Two card columns by default; use one in a genuinely narrow panel and three or more on wider panels where cards still have readable widths.
- Resize if practical in the target Shell; remember user-selected size. If the initial implementation cannot reliably support drag resizing, provide width/size controls in preferences first.
- Open on the active monitor, near the cursor or relevant work area where feasible; clamp to screen edges and avoid overlapping off-screen/top-bar regions.
- Optional top-bar icon opens the same overlay; no duplicate clipboard UI.

### 5.2 Layout structure

```text
╭────────────────────────────────────────────────────╮
│ [clipboard icon] Clipsaic       [grid/list] [gear] │
│ ╭────────────────────────────────────────────────╮ │
│ │ Search clipboard…                             │ │
│ ╰────────────────────────────────────────────────╯ │
│ Pinned                                        2/5 │
│ ╭─────────────────────╮ ╭──────────────────────╮ │
│ │ email@example.com   │ │ git add .            │ │
│ ╰─────────────────────╯ │ git commit ...       │ │
│                         ╰──────────────────────╯ │
│ Recent                         Clear history      │
│ ╭─────────────────────╮ ╭──────────────────────╮ │
│ │ Longer text preview │ │ https://example.org │ │
│ │ wraps across        │ ╰──────────────────────╯ │
│ │ multiple lines…     │ ╭──────────────────────╮ │
│ ╰─────────────────────╯ │ [image thumbnail]    │ │
│ ╭─────────────────────╮ │                      │ │
│ │ sudo dnf update     │ ╰──────────────────────╯ │
│ ╰─────────────────────╯ ╭──────────────────────╮ │
│                         │ Brief note           │ │
│                         ╰──────────────────────╯ │
│ ↑ ↓ ← → Navigate    Enter Paste    Esc Close      │
╰────────────────────────────────────────────────────╯
```

This is a schematic, not a pixel-exact template. Image cards in the example illustrate the V1.1 design. The final design should use native GNOME visual conventions and an original appearance.

### 5.3 Masonry card layout

**Do not implement a uniform grid where all rows share the height of the largest item.** The core visual requirement is a real masonry layout with vertically independent columns, consistent widths and gaps, and content-driven bounded card heights.

- Use measured card heights and a stable placement algorithm (e.g. place sorted entries into the shortest available column, break ties left to right).
- Pinned and recent sections are separate; pinned cards stay above the history.
- Preserve a stable logical reading order, focus position, and clear keyboard navigation even when masonry column heights differ.
- Recalculate layout after search, resize, pin/unpin, deletion, and changes in content measurement; avoid unnecessary reflow while typing.
- Use comfortable spacing, consistent rounded corners, clear focus outlines, and understated borders rather than heavy card chrome.
- Avoid a fixed height for all cards. Set sensible maximum **preview** heights so huge entries do not monopolize the panel.
- Show an expand/preview affordance for truncated items. Space expands or opens an accessible full-content view; Escape returns to the grid.
- Available card actions: pin/unpin, delete, expand when needed, and a context menu for additional operations.
- Secondary actions reveal on mouse hover and keyboard focus, and remain discoverable for keyboard and accessibility users.
- Use a small timestamp or relative time where helpful; the content is the primary visual focus.

### 5.4 Content-aware preview rules

| Type | Preview behavior |
| --- | --- |
| Short text | Compact card; natural line wrapping |
| Long text | Taller card with bounded preview, ellipsis/expand affordance; retain full text |
| URL | Compact, recognizable domain plus URL text; avoid loading third-party favicons (use a local cached icon or generic link icon) |
| Code | Monospaced text, preserve whitespace and line breaks; optional subtle styling |
| Image | Thumbnail with preserved aspect ratio, within bounds; avoid distortion or giant tall cards |
| File reference | File icon, filename, optional extension/size based on local metadata |
| Rich text | Plain-text preview first; rich format preservation later |

Text is never rendered as trusted markup. Escape content before displaying; never evaluate copied code, HTML or URLs. Type detection should be best-effort and must not change the original clipboard text.

### 5.5 Appearance and motion

- Follow native system light/dark theme; retain readable contrast and GNOME focus states.
- Clean, premium, restrained style: neutral surfaces, subtle accents, no unnecessary explanatory copy, no excessive gradients or ornamentation.
- Prefer simple clipboard/mosaic-inspired branding (e.g. abstract staggered cards); create an original icon.
- Use concise motion: quick fade/scale for open/close, gentle card repositioning. Honor reduced-motion preferences where available and avoid layout jank.
- Use responsive layouts and native logical pixel scaling for HiDPI.
- Prefer existing symbolic GNOME icons and use accessible labels/tooltips.

## 6. Keyboard and interaction specification

| Shortcut | Behavior |
| --- | --- |
| Super + Shift + V | Global open/close |
| Up / Down / Left / Right | Navigate cards spatially in masonry view; sensible logical order in list view |
| Enter | Select/restore and, if supported, paste |
| Ctrl + P | Pin/unpin focused item |
| Delete | Delete focused card |
| Ctrl + F | Focus search input |
| Space | Expand or preview the focused card |
| Escape | Close preview first, then dismiss the panel |
| Tab / Shift + Tab | Accessible traversal of actionable controls |

Global shortcut must be configurable. Detect conflicts where the GNOME version supports it, warn rather than override, and handle failed registration gracefully. The application may expose in-panel shortcut hints but should not clutter the UI with redundant controls.

When search is focused, normal editing shortcuts (including Space, Backspace, Delete, arrow keys as appropriate) must retain their usual behavior. Use explicit focus states and account for input method editors.

## 7. Privacy and security requirements

Clipboard history can include secrets. Treat this as a sensitive local-data application from the first release.

- No external network calls, telemetry, cloud account, remote database, external favicon service, tracking or automatic URL previews.
- Save under a dedicated user-owned application/extension data directory using XDG paths; use restrictive permissions (directory 0700, data files 0600 or equivalent supported mechanisms).
- Do not store transient clipboard content in logs, notifications, debug output, crash messages, tests, or Git.
- Provide pause/private mode that stops capturing new data and clearly indicates the paused state without exposing the existing clipboard. Do not backfill content copied during a paused interval when resuming.
- Skip content marked sensitive by supported password-manager/clipboard MIME conventions wherever accessible; handle known password manager exclusions where reliable source metadata exists.
- Offer a conservative set of options for ignoring suspected secret patterns, with documented limitations and false positives. Do not claim all passwords or secrets can be identified.
- If the Shell API cannot expose MIME sensitivity markers or source application identity, document that limitation plainly and prioritize pause mode; don't claim unsupported protection works.
- Do not monitor or show the clipboard while the screen is locked where the Shell lifecycle supports preventing that behavior.
- Keep persisted history bounded by item count and defensible byte limits (especially when image support is added). Reject or skip oversized clipboard data with unobtrusive feedback.
- Atomic persistence: write a temporary file in the same private directory then replace, or use a supported atomic-write API. Validate data schema and handle malformed files without losing unrelated user data. Keep bounded, private recovery data only as necessary; clear operations must account for any such backups.
- Never pass copied content into shell execution, URL network requests, eval, untrusted markup, or filenames without safe validation.
- Local permissions are not encryption. Do not advertise encrypted history unless encryption and secure key management are actually implemented and reviewed. Encryption at rest is a possible future enhancement, not an assumed property of JSON.
- Deletion is logical removal, not a guaranteed forensic erase from SSDs, snapshots, swap, or backups. Document this distinction.

## 8. Architecture and repository layout

Keep Shell integration, domain logic, persistent storage, and UI separate enough to test and maintain. The exact module boundaries may be adapted to the confirmed GNOME version.

```text
clipsaic/
├── README.md
├── LICENSE
├── extension.js                     # enable/disable lifecycle, wiring
├── metadata.json                    # UUID, supported Shell versions
├── prefs.js                         # GTK4/Libadwaita preferences
├── stylesheet.css                   # Shell-native styling
├── schemas/
│   └── org.gnome.shell.extensions.clipsaic.gschema.xml
├── src/
│   ├── core/
│   │   ├── clipboard-monitor.js    # native capture adapter
│   │   ├── clipboard-actions.js    # restore/paste adapter
│   │   ├── history-store.js         # ordering, pinning, dedupe, limits
│   │   ├── persistence.js           # schema, atomic writes, recovery
│   │   ├── privacy.js               # pause, filtering, limits
│   │   └── content-types.js         # classification and previews
│   └── ui/
│       ├── overlay.js               # overlay, focus, open/close
│       ├── masonry-layout.js        # adaptive card placement
│       ├── card.js                  # preview and card actions
│       ├── search.js
│       └── indicator.js
├── tests/                           # history, privacy, layout logic
├── scripts/                         # build/package/install helpers
└── docs/                            # architecture and manual QA
```

Suggested item structure (schema versioning required; exact names can change):

```json
{
  "id": "stable-unique-id",
  "type": "text",
  "mimeType": "text/plain",
  "content": "example value",
  "contentHash": "hash-for-deduplication",
  "createdAt": "ISO-8601 timestamp",
  "lastCopiedAt": "ISO-8601 timestamp",
  "pinned": false
}
```

For future images, store relative local asset paths and metadata instead of huge base64 blobs in JSON. For file clipboard entries, store references/URIs and metadata rather than copying entire files. Source-application metadata may be optional/null; avoid collecting it unnecessarily.

### Configuration defaults

- Global keybinding: Super+Shift+V.
- Layout: masonry.
- Panel width: about 520 logical pixels.
- History: 100 unpinned entries.
- Pins: 5 maximum.
- Persistence: enabled by default, configurable to session-only where practical.
- Expiration: off by default; configurable in later phase.
- Pause recording: available; disabled on normal startup unless saved preference says otherwise.
- System appearance: follow GNOME.
- Top-bar indicator: optional.
- Direct paste: enable only when verified and controllable; fallback is restore-only.

Organize preferences into a small set of relevant sections (General, Appearance, Shortcuts, Privacy/Storage). Avoid excessive settings for a lightweight utility.

### Lifecycle and performance

- Use event-driven clipboard notifications if supported; avoid aggressive polling and do not continuously rebuild the panel while it is closed.
- Debounce/batch writes and expensive layout work without losing the latest history on normal shutdown.
- Cache preview calculations where helpful, dispose off-screen/unused visuals, and bound memory use. Lazy-create or virtualize cards if profiling shows it is needed.
- On disable/reload, unregister keybindings and signals; dispose actors, timers, monitors and scheduled work. Flush valid pending writes safely. No leaked callbacks or stale overlay.
- Avoid unnecessary packages and dependencies. Measure idle CPU, memory changes and overlay open latency on the target system; do not promise unsupported numerical performance.

## 9. Implementation plan

### Phase 0 — Feasibility spike
1. Verify Fedora, GNOME and Wayland versions.
2. Create a minimal extension that installs, enables, disables, and logs only non-sensitive lifecycle information.
3. Prove global shortcut registration and cleanup without modifying Super+V.
4. Verify capturing regular clipboard text from multiple apps, sensitive-format visibility, and restoring it. Confirm whether direct paste can work natively and safely; state limitations.
5. Record the tested versions and decide how to package/install the extension.

### Phase 1 — History engine
Build typed capture, bounded history, dedupe, timestamps, stable IDs, 5-pin limit, deletion, atomic persistence, privacy pause, settings and pure logic tests.

### Phase 2 — Core user experience
Build overlay, search, masonry and list layouts, card content previews, hover/focus actions, keyboard navigation, theme compliance, focus restoration and optional indicator. Confirm resize or configurable width.

### Phase 3 — Reliability and first release
Run tests and interactive QA against the target Fedora/GNOME session. Fix regressions, profile performance, polish animations, finalize preferences, README, license and installable ZIP. Include honest documented limitations.

### Phase 4 — Enhancements
Implement V1.1 scope incrementally with focused tests for each additional content type, retention policy, privacy feature and auto-paste behavior. Keep V2.0 scope separate.

## 10. Acceptance tests

Use synthetic fixture content, not personal clipboard data. Unit-test pure history/layout logic, and run manual integration tests on real GNOME Wayland; a non-GNOME headless environment does not prove desktop integration.

| ID | Test | Expected result |
| --- | --- | --- |
| A01 | Enable extension and copy text from two apps | Both items captured once, newest first |
| A02 | Copy identical text twice | Single card; timestamp/order updated |
| A03 | Copy whitespace, multiline text, and URL | Meaningful original content preserved; suitable preview |
| A04 | Open with Super+Shift+V | Overlay opens; existing Super+V remains unchanged |
| A05 | Close with shortcut, Escape or outside click | Overlay closes appropriately and focus returns |
| A06 | Populate short and long items | Default masonry has independently sized card heights, not uniform rows |
| A07 | Resize to narrow and wide sizes; toggle list view | Layout adapts; selection remains sensible; view preference persists |
| A08 | Use arrow navigation and Enter | Visible focus moves correctly; item restored and pasted only if working direct paste |
| A09 | Search text present beyond truncated preview | Correct matching card; zero-result state is clear |
| A10 | Pin five items and attempt sixth | Explicit limit message; original pins remain unchanged |
| A11 | Add more than 100 recent items | Oldest unpinned entries evicted; all pins retained |
| A12 | Unpin and recopy pinned item | Correct movement/metadata, no duplicate |
| A13 | Delete a selected card | Only that card and associated stored data are removed |
| A14 | Clear unpinned history | Pinned cards remain |
| A15 | Cancel and then confirm clear all | Cancel preserves data; confirmation removes pinned and recent items |
| A16 | Restart GNOME session with persistence enabled | History and relevant settings restored |
| A17 | Pause recording and copy new content | No capture during pause, including on resume |
| A18 | Copy known sensitive-marked fixture | Skipped if supported; limitation documented if markers inaccessible |
| A19 | Restore existing entry several times | No self-capture loop or duplicate entries |
| A20 | Test light/dark, long text, HiDPI and multiple monitors | Legible layout, no clipping/off-screen overlay |
| A21 | Disable/re-enable repeatedly | No duplicate keybindings, signals, overlays, or stale callbacks |
| A22 | Simulate malformed data or oversized capture | No Shell crash; safe recovery/skip with appropriate feedback |
| A23 | Inspect storage permissions, logs and network behavior | Private files, no clipboard logs, no deliberate outbound traffic |
| A24 | V1.1 copy image/file reference | Correct preview and restoration; bounded disk use |
| A25 | V1.1 expire old recent items | Expiration preserves pinned content |
| A26 | V1.1 paste formatted text as plain text | Text is restored without formatting |

## 11. Release deliverables

- Complete, maintainable source code with original UI.
- Tests and a manual GNOME Wayland QA checklist/results.
- Installable extension ZIP with compiled schemas as appropriate for the target version.
- README containing setup/install, enable/disable/uninstall, shortcut configuration, screenshots from the actual implementation, tested compatibility, privacy behavior, data location and limitations.
- Development scripts for packaging and local installation where appropriate.
- Clear license selection (propose a compatible open-source license, but confirm the owner's preferred license before publishing).
- A concise changelog and GitHub-ready project structure.

Do not publish to GitHub or the GNOME Extensions website without the user's instruction. Do not overwrite existing projects or system shortcuts.

## 12. Decisions and open verification items

### Agreed direction
- Name: **Clipsaic**.
- Fedora/GNOME clipboard manager, native and lightweight.
- Adaptive masonry card view inspired by general box/note layouts, with traditional list option.
- Up to 5 pinned items, per-item deletion and history clearing.
- Global shortcut that avoids GNOME's Super+V conflict; default Super+Shift+V and customizable.
- Search, persistent history, keyboard navigation, no remote data storage, and progressive support for additional content types.

### Proposed defaults and engineering decisions
The 100-item recent limit, ~520 px width, two columns, 5-pinned separation, detailed module structure, precise retention semantics, security controls, development phases, and acceptance tests extend the design discussion into implementable defaults. They are recommendations, not measured performance claims or unchangeable constraints.

### Must be verified before implementation
- Exact Fedora release, GNOME Shell major version, and Wayland/X11 session.
- Native clipboard APIs, source and sensitivity metadata availability, and supported automatic paste mechanism.
- Whether drag resizing, precise multi-monitor placement and reduced-motion behavior are feasible with the target Shell APIs.
- Availability of the Clipsaic name: preliminary public search found no obvious exact-name software conflict, but trademark, package namespace and domain availability are not guaranteed.
- Extension UUID/namespace, license choice, and GitHub repository owner/name for eventual public distribution.

## 13. Codex working instructions

Start with Phase 0. Read any existing repository instructions and inspect the current workspace before making files. If no code exists, initialize the proposed project structure with minimal dependencies. Do not attempt to build all features at once.

Use the requirements and acceptance tests above as the source of truth. Confirm local GNOME compatibility before committing to platform-specific API choices. Explain trade-offs and flag blockers rather than replacing the agreed masonry UI or native architecture silently.

First implementation milestone: a working text/URL clipboard manager with reliable capture, restoration, pinning/deletion/search, persistence, private pause, and a two-column adaptive masonry overlay opened by the agreed shortcut. Include verification results and a runnable installer/package or documented local installation commands. Then iterate on enhancements.

The goal is not to build the most feature-heavy clipboard manager. It is to deliver a dependable, visually polished utility that the user can comfortably use every day.
