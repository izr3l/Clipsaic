// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {ClipboardMonitor} from './src/core/clipboard-monitor.js';
import {HistoryStore} from './src/core/history-store.js';
import {HistoryPersistence} from './src/core/persistence.js';
import {evaluateCapture} from './src/core/privacy.js';
import {FIXTURES, fixtureForContent} from './src/core/fixtures.js';
import {HistoryOverlay} from './src/ui/overlay.js';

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
</interface></node>`;

export default class Clipsaic extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._restores = 0;
        this._lastCapturedFixtureId = null;
        this._dirty = false;
        this._storageStatus = 'missing';
        this._lastSaveSucceeded = true;
        this._storageImportFailed = false;
        this._retentionPruned = false;
        try {
            this._store = new HistoryStore({
                historyLimit: this._settings.get_uint('history-limit'),
                createId: () => GLib.uuid_string_random(),
            });
            this._persistence = new HistoryPersistence({onError: code => {
                this._storageStatus = code;
                this._lastSaveSucceeded = false;
                this._updatePanel();
            }});
            if (this._settings.get_boolean('persist-history')) {
                const saved = this._persistence.load();
                this._storageStatus = saved.status;
                const imported = this._store.replace(saved.items);
                this._retentionPruned = imported.ok && imported.dropped > 0;
                if (!imported.ok) {
                    this._storageImportFailed = true;
                    this._storageStatus = 'import-failed';
                    this._lastSaveSucceeded = false;
                }
            } else if (!this._persistence.clear()) {
                this._lastSaveSucceeded = false;
            }
            this._panel = new HistoryOverlay(this._settings, {
                getItems: () => this._store.snapshot(),
                restore: id => this._restoreId(id),
                pin: (id, pinned) => this._pin(id, pinned),
                remove: id => this._remove(id),
                clearRecent: () => this._clearRecent(),
                clearAll: () => this._clearAll(),
                setPaused: value => this._settings.set_boolean('recording-paused', value),
                setPersistence: value => this._settings.set_boolean('persist-history', value),
                setSecretFilter: value => this._settings.set_boolean('ignore-suspected-secrets', value),
                openPreferences: () => this._openPreferences(),
            });
            this._monitor = new ClipboardMonitor({
                onChange: () => this._updatePanel(),
                onCapture: content => this._record(content),
                paused: this._settings.get_boolean('recording-paused'),
            });
            this._settingsSignal = this._settings.connect('changed', (_settings, key) => this._settingChanged(key));
            const action = Main.wm.addKeybinding('toggle-clipsaic', this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP | Shell.ActionMode.OVERVIEW, () => this._toggle());
            this._bindingRegistered = action !== Meta.KeyBindingAction.NONE;
            this._syncIndicator();
            this._enableTestInterface();
            if (this._retentionPruned)
                this._historyChanged();
            this._updatePanel();
            console.info('Clipsaic enabled');
        } catch {
            this.disable();
            throw new Error('Clipsaic could not initialize; clipboard content was not logged');
        }
    }

    disable() {
        this._testObject?.unexport();
        this._testObject = null;
        this._testKeyboard = null;
        if (this._settingsSignal)
            this._settings.disconnect(this._settingsSignal);
        this._settingsSignal = 0;
        if (this._bindingRegistered)
            Main.wm.removeKeybinding('toggle-clipsaic');
        this._bindingRegistered = false;
        this._indicator?.destroy();
        this._indicator = null;
        this._monitor?.destroy();
        this._monitor = null;
        if (this._saveId)
            GLib.Source.remove(this._saveId);
        this._saveId = 0;
        this._flush();
        this._panel?.destroy();
        this._panel = null;
        this._store = null;
        this._persistence = null;
        this._settings = null;
        console.info('Clipsaic disabled');
    }

    _record(content) {
        const policy = evaluateCapture(content, {
            ignoreSecrets: this._settings.get_boolean('ignore-suspected-secrets'),
        });
        if (!policy.allowed)
            return {ok: false, reason: policy.reason};
        const outcome = this._store.capture({type: policy.type, content});
        if (outcome.ok) {
            this._lastCapturedFixtureId = fixtureForContent(content)?.id ?? null;
            if (outcome.changed)
                this._historyChanged();
        }
        return outcome;
    }

    _historyChanged() {
        this._dirty = true;
        this._panel?.historyChanged();
        if (this._settings.get_boolean('persist-history') && !this._saveId) {
            this._saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._saveId = 0;
                this._flush();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._updatePanel();
    }

    _flush() {
        if (!this._dirty || !this._store || !this._persistence ||
            !this._settings?.get_boolean('persist-history'))
            return;
        if (this._storageImportFailed) {
            this._lastSaveSucceeded = false;
            return;
        }
        this._lastSaveSucceeded = this._persistence.save(this._store.snapshot());
        if (this._lastSaveSucceeded) {
            this._dirty = false;
            this._storageStatus = 'loaded';
        }
        this._updatePanel();
    }

    _settingChanged(key) {
        if (key === 'recording-paused')
            this._monitor.setPaused(this._settings.get_boolean(key));
        else if (key === 'history-limit') {
            this._store.setHistoryLimit(this._settings.get_uint(key));
            this._historyChanged();
        } else if (key === 'persist-history') {
            if (!this._settings.get_boolean(key)) {
                if (this._saveId)
                    GLib.Source.remove(this._saveId);
                this._saveId = 0;
                this._lastSaveSucceeded = this._persistence.clear();
                if (this._lastSaveSucceeded) {
                    this._storageStatus = 'session-only';
                    this._storageImportFailed = false;
                }
                this._dirty = false;
            } else {
                this._historyChanged();
            }
        }
        if (key === 'show-indicator')
            this._syncIndicator();
        this._panel?.settingsChanged(key);
        this._updatePanel();
    }

    _syncIndicator() {
        if (!this._settings.get_boolean('show-indicator')) {
            this._indicator?.destroy();
            this._indicator = null;
            return;
        }
        if (this._indicator)
            return;
        this._indicator = new PanelMenu.Button(0.0, 'Clipsaic clipboard history', true);
        this._indicatorIcon = new St.Icon({icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon'});
        this._indicator.add_child(this._indicatorIcon);
        const click = new Clutter.ClickGesture();
        click.set_recognize_on_press(true);
        click.connect('recognize', () => this._toggle());
        this._indicator.add_action(click);
        const keys = new Clutter.KeyController();
        keys.connect('key-press', () => {
            const [, key] = keys.get_key();
            if ([Clutter.KEY_Return, Clutter.KEY_space].includes(key)) {
                this._toggle();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._indicator.add_action(keys);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    _openPreferences() {
        const failed = () => Main.notify('Clipsaic', 'Preferences could not be opened.');
        try { this.openPreferences()?.catch(failed); } catch { failed(); }
    }

    _pin(id, pinned) {
        const result = pinned ? this._store.pin(id) : this._store.unpin(id);
        if (result.changed)
            this._historyChanged();
        if (!result.ok && result.reason === 'pin-limit')
            Main.notify('Clipsaic', 'You can pin up to 5 items. Unpin one to continue.');
        return result.ok;
    }

    _remove(id) {
        const changed = this._store.remove(id);
        if (changed) {
            this._historyChanged();
            this._flush();
        }
        return changed;
    }

    _clearRecent() {
        if (this._store.clearUnpinned()) {
            this._historyChanged();
            this._flush();
        }
    }

    _clearAll() {
        this._store.clearAll();
        if (this._saveId)
            GLib.Source.remove(this._saveId);
        this._saveId = 0;
        this._dirty = false;
        this._lastSaveSucceeded = this._persistence.clear();
        if (this._lastSaveSucceeded) {
            this._storageStatus = 'missing';
            this._storageImportFailed = false;
        }
        this._panel.historyChanged();
        this._updatePanel();
    }

    _restoreId(id) {
        const item = this._store.snapshot().find(entry => entry.id === id);
        if (!item || Main.sessionMode.isLocked)
            return false;
        try {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, item.content);
            this._restores++;
            this._panel.close();
            return true;
        } catch {
            Main.notify('Clipsaic', 'Clipboard restoration unavailable.');
            return false;
        }
    }

    _toggle() {
        if (!Main.sessionMode.isLocked)
            this._panel.toggle();
    }

    _updatePanel() {
        if (!this._panel || !this._store || !this._settings)
            return;
        const storageProblem = !['missing', 'loaded', 'session-only'].includes(this._storageStatus);
        const status = !this._bindingRegistered ? 'Shortcut unavailable; use the panel icon'
            : storageProblem ? 'Recording in memory; saved history needs attention'
                : this._monitor?.state ?? 'History ready';
        if (this._indicator) {
            const paused = this._settings.get_boolean('recording-paused');
            this._indicatorIcon.icon_name = paused ? 'media-playback-pause-symbolic' : 'edit-paste-symbolic';
            this._indicator.accessible_name = paused ? 'Clipsaic recording paused' : 'Clipsaic clipboard history';
        }
        this._panel.update({
            counts: this._store.counts,
            paused: this._settings.get_boolean('recording-paused'),
            persistence: this._settings.get_boolean('persist-history'),
            ignoreSecrets: this._settings.get_boolean('ignore-suspected-secrets'),
            status,
        });
    }

    _fixtureItem(index) {
        return FIXTURES[index] ? this._store.snapshot().find(item => item.content === FIXTURES[index].content) : null;
    }

    _enableTestInterface() {
        if (!this._settings.get_boolean('test-interface-enabled') || GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1')
            return;
        this._testKeyboard = global.stage.context.get_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._testObject = Gio.DBusExportedObject.wrapJSObject(TEST_XML, {
            GetStatus: () => JSON.stringify(this._getStatus()),
            TogglePanel: () => this._toggle(),
            PrepareTest: () => {
                Main.overview.hide();
                const titles = ['Clipsaic Phase 0 — synthetic fixture', 'Clipsaic Phase 0 — GTK3 synthetic fixture'];
                for (const actor of global.get_window_actors()) {
                    if (titles.includes(actor.meta_window.get_title()))
                        Main.activateWindow(actor.meta_window, global.display.get_current_time_roundtrip());
                }
            },
            PressShortcut: () => this._pressShortcut(),
            SetPaused: value => this._settings.set_boolean('recording-paused', value),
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
            CtrlF: [Clutter.KEY_Control_L, Clutter.KEY_f]};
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

    _takeSnapshot(invocation) {
        const reply = success => invocation.return_value(new GLib.Variant('(b)', [success]));
        const bounds = this._panel.debugState().bounds;
        if (!this._panel.isOpen || !bounds || bounds.width <= 0 || bounds.height <= 0) {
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
        return {
            enabled: true,
            startingUp: Main.layoutManager._startingUp,
            sessionLocked: Main.sessionMode.isLocked,
            actionMode: Main.actionMode,
            shortcutRegistered: this._bindingRegistered,
            panelOpen: this._panel.isOpen,
            paused: this._monitor.paused,
            pending: this._monitor.pending,
            latestFixtureId: this._lastCapturedFixtureId,
            stats: {...this._monitor.stats},
            restores: this._restores,
            ui: this._panel.debugState(),
            indicatorVisible: Boolean(this._indicator),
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
