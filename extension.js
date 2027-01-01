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
import {HistoryOverlay} from './src/ui/overlay.js';

export default class Clipsaic extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._brandIcon = new Gio.FileIcon({file: this.dir.get_child('icons').get_child('clipsaic-symbolic.svg')});
        this._dirty = false;
        this._disabling = false;
        this._expiryId = 0;
        this._storageStatus = 'missing';
        this._lastSaveSucceeded = true;
        this._storageImportFailed = false;
        this._retentionPruned = false;
        try {
            this._store = new HistoryStore({
                // Age retention runs before the user's count limit on import.
                // A formerly pinned old item can precede a fresher recent one.
                historyLimit: 1000,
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
            const expired = this._store.expire(this._settings.get_uint('history-max-age'));
            this._retentionPruned ||= expired.changed;
            const countBeforeLimit = this._store.counts.total;
            this._store.setHistoryLimit(this._settings.get_uint('history-limit'));
            this._retentionPruned ||= this._store.counts.total < countBeforeLimit;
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
            if (this._retentionPruned) {
                this._historyChanged();
                this._flush();
            } else {
                this._scheduleExpiry(expired.ok ? 0 : 60000);
            }
            this._updatePanel();
            console.info('Clipsaic enabled');
        } catch {
            this.disable();
            throw new Error('Clipsaic could not initialize; clipboard content was not logged');
        }
    }

    disable() {
        this._disabling = true;
        this._cancelExpiry();
        if (this._settingsSignal)
            this._settings.disconnect(this._settingsSignal);
        this._settingsSignal = 0;
        if (this._bindingRegistered)
            Main.wm.removeKeybinding('toggle-clipsaic');
        this._bindingRegistered = false;
        this._indicator?.destroy();
        this._indicator = null;
        this._indicatorIcon = null;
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
        this._brandIcon = null;
        console.info('Clipsaic disabled');
    }

    _record(content) {
        const policy = evaluateCapture(content, {
            ignoreSecrets: this._settings.get_boolean('ignore-suspected-secrets'),
        });
        if (!policy.allowed)
            return {ok: false, reason: policy.reason};
        this._expireHistory();
        const outcome = this._store.capture({type: policy.type, content});
        if (outcome.ok) {
            if (outcome.changed)
                this._historyChanged();
        }
        return outcome;
    }

    _historyChanged() {
        const expired = this._store.expire(this._settings.get_uint('history-max-age'));
        this._dirty = true;
        this._panel?.historyChanged();
        if (this._settings.get_boolean('persist-history') && !this._saveId) {
            this._saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._saveId = 0;
                this._flush();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._scheduleExpiry(expired.ok ? 0 : 60000);
        this._updatePanel();
    }

    _cancelExpiry() {
        if (this._expiryId)
            GLib.Source.remove(this._expiryId);
        this._expiryId = 0;
    }

    _scheduleExpiry(retryDelay = 0) {
        this._cancelExpiry();
        if (this._disabling || !this._store || !this._settings)
            return;
        const deadline = this._store.nextExpirationAt(this._settings.get_uint('history-max-age'));
        if (deadline === null)
            return;
        const now = Date.now();
        // One timer only, with a one-minute ceiling to notice wall-clock
        // changes and suspension. No work is scheduled when expiry is off or
        // only pinned items remain. Failed clocks retry without a tight loop.
        const delay = Number.isFinite(now)
            ? Math.max(1, retryDelay, Math.min(60000, Math.ceil(deadline - now))) : 60000;
        this._expiryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._expiryId = 0;
            const result = this._expireHistory();
            if (!result.changed)
                this._scheduleExpiry(result.ok ? 0 : 60000);
            return GLib.SOURCE_REMOVE;
        });
    }

    _expireHistory() {
        if (this._disabling || !this._store || !this._settings)
            return {ok: true, changed: false, dropped: 0};
        const result = this._store.expire(this._settings.get_uint('history-max-age'));
        if (result.changed) {
            this._historyChanged();
            this._flush();
        }
        return result;
    }

    _flush() {
        if (!this._store || !this._persistence ||
            !this._settings?.get_boolean('persist-history'))
            return;
        const expired = this._store.expire(this._settings.get_uint('history-max-age'));
        if (expired.changed) {
            this._dirty = true;
            this._panel?.historyChanged();
            if (!this._disabling)
                this._scheduleExpiry();
        }
        if (!this._dirty)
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
        if (key === 'history-max-age') {
            const result = this._expireHistory();
            this._scheduleExpiry(result.ok ? 0 : 60000);
        } else if (key === 'recording-paused')
            this._monitor.setPaused(this._settings.get_boolean(key));
        else if (key === 'history-limit') {
            this._store.expire(this._settings.get_uint('history-max-age'));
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
        this._indicatorIcon = new St.Icon({gicon: this._brandIcon, style_class: 'system-status-icon'});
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
        this._expireHistory();
        const result = pinned ? this._store.pin(id) : this._store.unpin(id, this._settings.get_uint('history-max-age'));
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
        this._cancelExpiry();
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
        this._expireHistory();
        const item = this._store.snapshot().find(entry => entry.id === id);
        if (!item || Main.sessionMode.isLocked)
            return false;
        try {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, item.content);
            this._panel.close();
            return true;
        } catch {
            Main.notify('Clipsaic', 'Clipboard restoration unavailable.');
            return false;
        }
    }

    _toggle() {
        if (!Main.sessionMode.isLocked) {
            this._expireHistory();
            this._panel.toggle();
        }
    }

    _updatePanel() {
        if (!this._panel || !this._store || !this._settings)
            return;
        if (Main.sessionMode.isLocked)
            this._panel.close();
        const storageProblem = !['missing', 'loaded', 'session-only'].includes(this._storageStatus);
        const status = !this._bindingRegistered ? 'Shortcut unavailable; use the panel icon'
            : storageProblem ? 'Recording in memory; saved history needs attention'
                : this._monitor?.state ?? 'History ready';
        if (this._indicator) {
            const paused = this._settings.get_boolean('recording-paused');
            if (paused)
                this._indicatorIcon.icon_name = 'media-playback-pause-symbolic';
            else
                this._indicatorIcon.gicon = this._brandIcon;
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

}
