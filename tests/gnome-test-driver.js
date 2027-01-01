// SPDX-License-Identifier: GPL-3.0-or-later
// Private test adapter. Never included in the installable extension ZIP.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Clipsaic from './application.js';
import {FIXTURES, fixtureForContent} from './src/core/fixtures.js';

// Retain the provisional Phase 0 test namespace and UUID until public naming.
const TEST_PATH = '/org/gnome/Shell/Extensions/ClipsaicPhase0';
const TEST_INTERFACE = 'org.gnome.Shell.Extensions.ClipsaicPhase0';
const TEST_XML = `<node><interface name="${TEST_INTERFACE}">
<method name="GetStatus"><arg type="s" direction="out"/></method>
<method name="TogglePanel"/><method name="PrepareTest"/>
<method name="PressShortcut"><arg type="b" direction="out"/></method>
<method name="SetPaused"><arg type="b" direction="in"/></method>
<method name="SetPersistence"><arg type="b" direction="in"/></method>
<method name="RestoreFixture"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="PinFixture"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="UnpinFixture"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="DeleteFixture"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="ClearRecent"/><method name="ClearAll"/>
<method name="SearchTest"><arg type="u" direction="in"/></method>
<method name="PressUIKey"><arg type="s" direction="in"/><arg type="b" direction="out"/></method>
<method name="SetLayout"><arg type="s" direction="in"/></method>
<method name="SetPanelWidth"><arg type="u" direction="in"/></method>
<method name="SetIndicator"><arg type="b" direction="in"/></method>
<method name="SetAppearance"><arg type="s" direction="in"/></method>
<method name="Snapshot"><arg type="b" direction="out"/></method>
<method name="SeedHistory"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="FocusExternal"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="ExternalPastePassed"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="ClickOutside"><arg type="b" direction="out"/></method>
<method name="HoverPause"><arg type="b" direction="out"/></method>
<method name="MoveToMonitor"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="OpenClearAll"/>
<method name="SnapshotExternal"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="SetExpiration"><arg type="u" direction="in"/></method>
<method name="SetHistoryLimit"><arg type="u" direction="in"/></method>
<method name="SeedExpiration"><arg type="u" direction="in"/><arg type="b" direction="out"/></method>
<method name="SnapshotPreferences"><arg type="b" direction="out"/></method>
</interface></node>`;

export default class ClipsaicTestDriver extends Clipsaic {
    enable() {
        this._restores = 0;
        this._lastCapturedFixtureId = null;
        super.enable();
        this._enableTestInterface();
    }

    disable() {
        this._testObject?.unexport();
        this._testObject = null;
        this._testKeyboard = null;
        this._testPointer = null;
        super.disable();
    }

    _record(content) {
        const outcome = super._record(content);
        if (outcome.ok)
            this._lastCapturedFixtureId = fixtureForContent(content)?.id ?? null;
        return outcome;
    }

    _restoreId(id) {
        const success = super._restoreId(id);
        if (success)
            this._restores++;
        return success;
    }

    _fixtureItem(index) {
        return FIXTURES[index] ? this._store.snapshot().find(item => item.content === FIXTURES[index].content) : null;
    }

    _enableTestInterface() {
        if (!this._settings.get_boolean('test-interface-enabled') || GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1')
            return;
        this._testKeyboard = global.stage.context.get_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._testPointer = global.stage.context.get_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        this._testObject = Gio.DBusExportedObject.wrapJSObject(TEST_XML, {
            GetStatus: () => JSON.stringify(this._getStatus()),
            TogglePanel: () => this._toggle(),
            PrepareTest: () => {
                Main.overview.hide();
                const titles = ['Clipsaic Phase 0 — synthetic fixture', 'Clipsaic Phase 0 — GTK3 synthetic fixture',
                    'Clipsaic Phase 3 slow fixture'];
                for (const actor of global.get_window_actors()) {
                    if (titles.includes(actor.meta_window.get_title())) {
                        Main.activateWindow(actor.meta_window, global.display.get_current_time_roundtrip());
                        // Give this private Wayland client a fresh input serial
                        // before it publishes its fixed clipboard offer.
                        this._emitChord([Clutter.KEY_Shift_L]);
                    }
                }
            },
            PressShortcut: () => this._pressShortcut(),
            SetPaused: value => this._settings.set_boolean('recording-paused', value),
            SetExpiration: seconds => {
                if (seconds <= 31536000)
                    this._settings.set_uint('history-max-age', seconds);
            },
            SetHistoryLimit: count => {
                if (count >= 1 && count <= 1000)
                    this._settings.set_uint('history-limit', count);
            },
            SeedExpiration: index => this._seedExpiration(index),
            SetPersistence: value => this._settings.set_boolean('persist-history', value),
            RestoreFixture: index => this._restoreId(this._fixtureItem(index)?.id),
            PinFixture: index => this._pin(this._fixtureItem(index)?.id, true),
            UnpinFixture: index => this._pin(this._fixtureItem(index)?.id, false),
            DeleteFixture: index => this._remove(this._fixtureItem(index)?.id),
            ClearRecent: () => this._clearRecent(),
            ClearAll: () => this._clearAll(),
            SearchTest: index => this._panel.setSearch(['hidden search needle', 'CLIPSAIC_NO_MATCH_TEST', '', 'fixture'][index] ?? ''),
            PressUIKey: key => this._pressUIKey(key),
            SetLayout: mode => { if (['masonry', 'list'].includes(mode)) this._settings.set_string('layout-mode', mode); },
            SetPanelWidth: width => { if (width >= 320 && width <= 1040) this._settings.set_uint('panel-width', width); },
            SetIndicator: value => this._settings.set_boolean('show-indicator', value),
            SetAppearance: value => {
                if (['prefer-light', 'prefer-dark'].includes(value))
                    new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_string('color-scheme', value);
            },
            SnapshotAsync: (_params, invocation) => this._takeSnapshot(invocation),
            SeedHistory: count => this._seedHistory(count),
            FocusExternal: index => {
                const window = this._externalWindow(index);
                if (window)
                    Main.activateWindow(window, global.display.get_current_time_roundtrip());
                return Boolean(window && global.display.focus_window === window);
            },
            ExternalPastePassed: index => index === 0 && Boolean(this._externalWindow(index)?.get_title()
                .startsWith('Clipsaic Phase 3 browser PASS')),
            ClickOutside: () => this._clickOutside(),
            HoverPause: () => {
                if (!this._panel.isOpen)
                    return false;
                const button = this._panel._pauseButton;
                const [x, y] = button.get_transformed_position();
                this._testPointer.notify_absolute_motion(GLib.get_monotonic_time(), x + button.width / 2, y + button.height / 2);
                return true;
            },
            MoveToMonitor: index => {
                const monitor = Main.layoutManager.monitors[index];
                if (!monitor)
                    return false;
                this._testPointer.notify_absolute_motion(GLib.get_monotonic_time(),
                    monitor.x + monitor.width / 2, monitor.y + monitor.height / 2);
                return true;
            },
            OpenClearAll: () => this._panel.confirmClearAll(),
            SnapshotExternalAsync: (params, invocation) => {
                const window = this._externalWindow(params[0]);
                this._takeSnapshot(invocation, window?.get_frame_rect());
            },
            SnapshotPreferencesAsync: (_params, invocation) => {
                const window = global.get_window_actors().find(actor =>
                    actor.meta_window.get_title() === 'Clipsaic — isolated preferences test')?.meta_window;
                this._takeSnapshot(invocation, window?.get_frame_rect());
            },
        });
        this._testObject.export(Gio.DBus.session, TEST_PATH);
    }

    _pressShortcut() {
        return this._emitChord([Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_v]);
    }

    _pressUIKey(name) {
        const keys = {Down: [Clutter.KEY_Down], Up: [Clutter.KEY_Up], Left: [Clutter.KEY_Left],
            Right: [Clutter.KEY_Right], Enter: [Clutter.KEY_Return], Space: [Clutter.KEY_space],
            Escape: [Clutter.KEY_Escape], Tab: [Clutter.KEY_Tab], Delete: [Clutter.KEY_Delete],
            ShiftTab: [Clutter.KEY_Shift_L, Clutter.KEY_Tab], CtrlP: [Clutter.KEY_Control_L, Clutter.KEY_p],
            ShiftDown: [Clutter.KEY_Shift_L, Clutter.KEY_Down], Menu: [Clutter.KEY_Menu],
            CtrlF: [Clutter.KEY_Control_L, Clutter.KEY_f], CtrlA: [Clutter.KEY_Control_L, Clutter.KEY_a],
            CtrlC: [Clutter.KEY_Control_L, Clutter.KEY_c], CtrlV: [Clutter.KEY_Control_L, Clutter.KEY_v],
            CtrlShiftA: [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_a],
            CtrlShiftC: [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_c],
            CtrlShiftV: [Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v]};
        return keys[name] ? this._emitChord(keys[name]) : false;
    }

    _emitChord(keys) {
        try {
            for (const key of keys)
                this._testKeyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
            return true;
        } catch {
            return false;
        } finally {
            for (const key of keys.reverse()) {
                try { this._testKeyboard?.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED); } catch { /* fixed chord only */ }
            }
        }
    }

    _seedHistory(count) {
        if (count > 1000)
            return false;
        this._clearAll();
        for (let index = 0; index < count; index++) {
            const content = index % 4 === 0 ? `https://example.invalid/qa-history/${index}`
                : `Clipsaic synthetic history ${index}\n` + 'A synthetic line with meaningful spacing.\n'.repeat(1 + index % 24);
            if (!this._record(content).ok)
                return false;
        }
        return true;
    }

    _seedExpiration(index) {
        if (![0, 1, 2, 3].includes(index) || this._settings.get_uint('history-max-age') !== 0)
            return false;
        this._clearAll();
        const old = new Date(Date.now() - 7200000).toISOString();
        const fresh = new Date().toISOString();
        const record = (fixtureIndex, pinned, timestamp) => ({
            id: GLib.uuid_string_random(), type: fixtureIndex === 2 ? 'url' : 'text',
            mimeType: 'text/plain', content: FIXTURES[fixtureIndex].content,
            createdAt: timestamp, lastCopiedAt: timestamp, pinned,
        });
        const cases = [
            [record(1, true, old), record(2, false, fresh), record(0, false, old)],
            [record(0, false, old)],
            [record(0, true, old)],
            [record(0, false, fresh)],
        ];
        const result = this._store.replace(cases[index]);
        if (result.ok) {
            this._historyChanged();
            this._flush();
        }
        return result.ok;
    }

    _externalWindow(index) {
        const prefixes = ['Clipsaic Phase 3 browser', 'Clipsaic Phase 3 terminal fixture'];
        if (!prefixes[index])
            return null;
        return global.get_window_actors().map(actor => actor.meta_window)
            .find(window => window.get_title()?.startsWith(prefixes[index])) ?? null;
    }

    _clickOutside() {
        if (!this._panel.isOpen)
            return false;
        const bounds = this._panel.debugState().bounds;
        this._testPointer.notify_absolute_motion(GLib.get_monotonic_time(), Math.max(1, bounds.x - 8), bounds.y + 8);
        this._testPointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        this._testPointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        return true;
    }

    _takeSnapshot(invocation, externalBounds = null) {
        const reply = success => invocation.return_value(new GLib.Variant('(b)', [success]));
        const bounds = externalBounds ?? this._panel.debugState().bounds;
        if ((!externalBounds && !this._panel.isOpen) || !bounds || bounds.width <= 0 || bounds.height <= 0) {
            reply(false);
            return;
        }
        let stream;
        try {
            const file = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_cache_dir(), 'clipsaic-overlay.png']));
            stream = file.replace(null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            const screenshot = new Shell.Screenshot();
            screenshot.screenshot_area(Math.round(bounds.x), Math.round(bounds.y), Math.round(bounds.width), Math.round(bounds.height),
                stream, (object, result) => {
                    try {
                        object.screenshot_area_finish(result);
                        stream.close(null);
                        reply(true);
                    } catch {
                        try { stream.close(null); } catch { /* isolated test file only */ }
                        reply(false);
                    }
                });
        } catch {
            try { stream?.close(null); } catch { /* isolated test file only */ }
            reply(false);
        }
    }

    _getStatus() {
        const terminalText = FIXTURES.find(fixture => fixture.id === 'terminal').content;
        const latest = this._store.snapshot()[0]?.content ?? '';
        const leadingLines = latest.match(/^\n*/)[0].length;
        const trailingLines = latest.match(/\n*$/)[0].length;
        const terminalMatches = leadingLines <= 200 && trailingLines <= 200
            && latest.slice(leadingLines, latest.length - trailingLines) === terminalText;
        return {
            enabled: true,
            startingUp: Main.layoutManager._startingUp,
            sessionLocked: Main.sessionMode.isLocked,
            actionMode: Main.actionMode,
            shortcutRegistered: this._bindingRegistered,
            panelOpen: this._panel.isOpen,
            pointer: global.get_pointer().slice(0, 2),
            pauseHint: {hover: this._panel._pauseButton.hover,
                position: this._panel._pauseButton.get_transformed_position(),
                size: this._panel._pauseButton.get_transformed_size(),
                mapped: this._panel._pauseButton.mapped,
                timer: Boolean(this._panel._tooltipId)},
            paused: this._monitor.paused,
            expirationSeconds: this._settings.get_uint('history-max-age'),
            expiryScheduled: Boolean(this._expiryId),
            pending: this._monitor.pending,
            latestFixtureId: this._lastCapturedFixtureId,
            // VTE Select All includes empty screen rows. Check the complete
            // meaningful fixture verbatim and allow only bounded blank edge rows;
            // the application's stored content is never normalized.
            terminalSelectionMatches: terminalMatches,
            terminalLeadingNewlines: terminalMatches ? leadingLines : null,
            terminalTrailingNewlines: terminalMatches ? trailingLines : null,
            stats: {...this._monitor.stats},
            restores: this._restores,
            ui: this._panel.debugState(),
            indicatorVisible: Boolean(this._indicator),
            modalCount: Main.modalCount,
            monitors: Main.layoutManager.monitors.map((monitor, index) => ({x: monitor.x, y: monitor.y,
                width: monitor.width, height: monitor.height, scaleFactor: global.display.get_monitor_scale(index)})),
            scaleFactor: St.ThemeContext.get_for_stage(global.stage).scale_factor,
            counts: this._store.counts,
            storageStatus: this._storageStatus,
            lastSaveSucceeded: this._lastSaveSucceeded,
            fixtureOrder: this._store.snapshot().flatMap(item => {
                const fixture = fixtureForContent(item.content);
                return fixture ? [{fixtureId: fixture.id, id: item.id, pinned: item.pinned}] : [];
            }),
        };
    }
}
