# Phase 3: reliability and release candidate

The local candidate is **1.0.0 RC1**, extension version **4**, GPL-3.0-or-later. It retains the provisional UUID `clipsaic-phase0@local.invalid` and schema `org.gnome.shell.extensions.clipsaic.dev` so the existing installation can be upgraded. A final UUID and GitHub repository remain deferred. Nothing has been published.

The target is Fedora 45, GNOME Shell/Mutter 51.2, GJS 1.90.2, and Wayland. Shell metadata supports 51 only. The installable ZIP is `dist/clipsaic-phase0@local.invalid.shell-extension.zip`.

## Changes

- Cancel pending clipboard reads synchronously when GNOME enters locked session mode, independently of extension-manager disable scheduling. The asynchronous completion also checks locked mode before accepting text. Leaving locked mode does not read or backfill the clipboard, and the persisted pause preference is preserved.
- Close the overlay at the same mode boundary. Keep ordinary disable cleanup for keybindings, signals, timers, preview/context actors, and pending saves.
- Add one shared tooltip for icon actions, shown after a short hover or keyboard focus delay. Labels contain fixed action names. Scrolling, focus changes, closure, and destruction dismiss it.
- Add an original symbolic masonry icon for the optional top-bar indicator.
- Move the diagnostic D-Bus interface, synthetic fixture matching, virtual input, and screenshot controls into a test adapter. The production ZIP contains no test adapter, fixtures, or diagnostic controls. The old diagnostic schema key defaults false and has no production implementation.

## Verification

The harness launches a real, separate GNOME Wayland compositor on a private D-Bus session. Temporary XDG directories and memory-backed settings isolate history, preferences, app profiles, and displays from the user's desktop. Test input consists only of fixed public synthetic content. No actual user clipboard or saved history is inspected.

```sh
./scripts/check.sh
./scripts/test-integration.sh --phase3
./scripts/test-integration.sh --release-smoke
python3 scripts/check-package.py
```

`--phase3` runs the complete history/UI suite followed by reliability, browser/terminal, display, and profile checks. `--phase3-only` runs the new checks without repeating the older suite. `--ui-only` and `--desktop-only` are available for focused UI or desktop/profile work. Each integration invocation builds and validates a fresh ZIP.

The normal integration mode stages a test adapter around the actual production application. A separate controller survives session-mode changes, allowing cleanup to be observed after the application disables. `--release-smoke` instead loads the pristine ZIP and uses only the separate controller to send the shortcut and Escape; the app's diagnostic D-Bus endpoint must be absent.

The browser fixture uses a fresh Firefox profile and a local page with no external resources. An unusable local proxy blocks external requests. The terminal fixture uses the installed GTK4 VTE library, a real PTY and a fixed Python input comparison; pasted content is never evaluated or executed. Both fixtures use the private compositor and native copy/paste shortcuts. Installed Ptyxis was also attempted, but its child launcher failed to connect to the user systemd manager in the isolated session; Ptyxis remains a real-desktop check.

The display helper queries supported modes and scales before applying a **temporary** configuration on the private compositor. Unsupported scaling is recorded explicitly rather than forced. These virtual displays do not certify physical display hardware.

The helper follows the target version's [Mutter DisplayConfig interface](https://raw.githubusercontent.com/GNOME/mutter/51.2/data/dbus-interfaces/org.gnome.Mutter.DisplayConfig.xml); input is delivered through its [native virtual-input implementation](https://raw.githubusercontent.com/GNOME/mutter/51.2/src/backends/native/meta-virtual-input-device-native.c). These controls live only in the QA harness.

### Result record

**The full `--phase3` suite passed on 2026-12-31**, including the complete engine/UI suite, restart/recovery checks, new reliability cases, Firefox and VTE/PTY copy/paste, two virtual monitors with mixed 1×/2× scales, and profiling. Static/pure checks and native GJS persistence checks also passed.

The separate **pristine release ZIP smoke test passed**: three real virtual-key open/Escape-close cycles, no application diagnostic D-Bus interface, no extension lifecycle errors, and no Clipsaic runtime exception stacks. Archive validation checks required inputs, namespace/version/license, ZIP integrity, XML and compiled schema defaults, and exclusion of diagnostic controls. A final independent source review found no concrete release blocker.

- [Reliability and desktop results](phase-3-results.json)
- [Raw performance observations and limitations](phase-3-profile.json)
- [Pristine ZIP smoke result](phase-3-release-smoke.json)
- Actual synthetic overlay captures on [1×](screenshots/phase-3-monitor-0.png) and [2×](screenshots/phase-3-monitor-1.png) monitors; both were visually inspected. Light/dark captures in [screenshots](screenshots/) were also refreshed.

The isolated Shell emits expected missing-service diagnostics because its bus deliberately has no desktop service activation. The exception gates specifically found no Clipsaic stacks. Installed Ptyxis and the real desktop checks below remain unverified; passing virtual-display QA does not replace those checks.

### Acceptance coverage

“Covered” identifies automated assertions, not blanket certification across all desktops. See [Phase 1](phase-1.md) and [Phase 2](phase-2.md) for the earlier evidence and limitations.

| Handoff ID | Coverage / remaining check |
| --- | --- |
| A01–A03 | GTK3/GTK4 capture, exact deduplication, meaningful spaces, multiline and URL fixtures; Firefox and native VTE/PTY checks added in this phase; installed Ptyxis remains manual. |
| A04–A05 | Native virtual-key shortcut and Escape, preserved Super+V setting, outside click, and focus behavior. Physical keyboard pass remains manual. |
| A06–A09 | Actual unequal masonry allocations, narrow/wide and list layouts, selection, native navigation/restoration, full-text search and no-match state. |
| A10–A12 | Five-pin limit and sixth-pin rejection, bounded retention with pin preservation, stable IDs and pinned recopy/unpin. Retention bounds also have pure tests. |
| A13–A15 | Single deletion, clear-recent pin preservation, last-item focus, and native cancel/confirm of clear all. |
| A16 | Complete private Shell process restart restores history and IDs. Full user logout/login and physical session restoration remain manual. |
| A17–A19 | Pause without backfill, supported sensitive marker, bounded reads, native restoration, and no repeating self-capture. Delayed-source tests extend cancellation coverage. |
| A20 | Native light/dark screenshots and long-text preview. Two virtual monitors and scale capabilities checked in Phase 3; physical displays, fractional scale, large text and real IME remain manual. |
| A21 | Repeated enable/disable, context/preview cleanup, shortcut re-registration, late read cancellation and native session-mode boundary. |
| A22 | Oversized capture/file limits, malformed UTF-8/JSON, partial recovery, future schema protection, symlink refusal, and fixed error reporting. |
| A23 | 0700/0600 storage, package boundary, exception-log gate, and source inspection for absence of content logging, telemetry and deliberate outbound application traffic. No packet-capture certification is claimed. |
| A24–A26 | V1.1 image/file support, expiration and formatted-to-plain-text workflows are outside this release. |

## Performance method

The profile uses 100 synthetic text/URL entries, masonry layout and width 520. It observes ten warm shortcut-to-ready opens, plus twenty further open/close cleanup cycles. “Ready” requires final opacity and 100 finite positive card allocations; latency includes D-Bus subprocess/poll overhead and the normal opening fade.

CPU is sampled from whole-Shell process ticks over three five-second quiet windows: extension disabled, enabled with the overlay closed, and closed after repeated cycles. RSS is also whole-process memory, including compositor, allocator, fonts, renderer, test controller and diagnostic caches. It is **not** an isolated extension memory measurement. No forced garbage collection is used. Short samples cannot establish zero idle cost or prove the absence of every leak.

Observed on this machine's Intel Core i5-6200U after the mixed-scale display checks, with the pointer on the 2× virtual monitor:

| Observation | Result |
| --- | --- |
| Ten warm 100-item opens, median | 476.7 ms |
| Warm-open p95 (maximum of ten) | 550.0 ms |
| Whole-Shell CPU, disabled / enabled closed / after cycles | 2.2% / 1.4% / 0.2% of one core, five seconds each |
| Whole-Shell RSS, disabled baseline / warm closed / after cycles | 268.5 / 282.3 / 346.9 MiB |
| Open/close cycles including warmup | 31 |
| Retained cards, previews, context menus, tooltips or app modal grabs after close | None observed |

Whole-Shell RSS increased by about **64.6 MiB** from warm closed state through the timed and cleanup cycles. This includes compositor/renderer and allocation caches as well as the QA controller; it does not isolate extension memory or establish a leak. A longer real-session observation remains useful before making performance claims. The lifetime peak in the raw report also includes earlier QA activity. Lower CPU in the later short windows is sample variation, not evidence that enabling the extension reduces CPU.

## Remaining desktop pass

Before treating this candidate as a public stable release, verify these on the actual user session with synthetic content:

1. After saving work, log out/in to load the installed candidate. Confirm shortcut/indicator behavior, receiving-app focus and ordinary paste with a physical keyboard.
2. Test actual screen lock/authentication and unlock. Confirm the overlay disappears, paused state is retained, capture resumes only on a new copy, and no text copied while locked appears afterward. Session-only history may be discarded because GNOME disables this user-mode extension on lock.
3. Exercise the input methods in use: compose, confirm/cancel preedit, edit search with arrows/Delete, and dismiss/reopen. Test large-text/accessibility settings and physical displays, including fractional/mixed scaling if used.
4. Observe a longer ordinary session for memory growth and responsiveness. Test copy and paste in installed Ptyxis. Its isolated launch failed because the private session has no user systemd manager. Open preferences through the real GNOME Extensions service, check the chosen shortcut against other installed extensions, and review the visual results on the user's theme.

The automated locked-mode test pushes and pops GNOME's native `unlock-dialog` session mode. It deliberately does **not** invoke ScreenShield, authentication, or logind locking; those operations can affect the real login session even from a private compositor.

## Install and scope

```sh
./scripts/install.sh --replace
```

The installer replaces only the provisional Clipsaic extension, preserves enabled state, and does not restart GNOME. On Wayland, a later logout/login is required to load updated modules. Existing local history and preferences are retained.

**Installed locally on 2026-12-31** with `--replace`. Every installed file was compared byte-for-byte with the final ZIP; no fixture module or QA adapter was installed. Archive validation passed again after installation. GNOME's message-tray binding remained `['<Super>v', '<Super>m']`. No user logout, desktop restart, screen lock or publication was performed.

The candidate supports plain text and URLs, restore followed by the receiving app's ordinary paste, configurable width, masonry/list, five pins, and local unencrypted persistence. Automatic paste, drag resizing, rich content, expiration and broad Shell-version support are not implemented. Existing privacy and recovery limitations in the README remain in force.
