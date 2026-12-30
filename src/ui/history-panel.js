// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';

// Interim native controls for the engine. Phase 2 supplies the masonry overlay.
export class HistoryPanel {
    constructor(uuid, actions) {
        this._actions = actions;
        this._dirty = true;
        this.button = new PanelMenu.Button(0.0, 'Clipsaic');
        this.button.add_child(new St.Icon({icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon'}));
        this.button.menu.addMenuItem(new PopupMenu.PopupMenuItem('Clipsaic · History engine', {reactive: false}));
        this._status = new PopupMenu.PopupMenuItem('History ready', {reactive: false});
        this.button.menu.addMenuItem(this._status);
        this._pause = new PopupMenu.PopupSwitchMenuItem('Pause recording', false);
        this._pause.connect('toggled', (_item, value) => actions.setPaused(value));
        this.button.menu.addMenuItem(this._pause);
        this._persist = new PopupMenu.PopupSwitchMenuItem('Save history to disk', true);
        this._persist.connect('toggled', (_item, value) => actions.setPersistence(value));
        this.button.menu.addMenuItem(this._persist);
        this._secrets = new PopupMenu.PopupSwitchMenuItem('Ignore recognizable secret formats', true);
        this._secrets.connect('toggled', (_item, value) => actions.setSecretFilter(value));
        this.button.menu.addMenuItem(this._secrets);
        this.button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._pins = new PopupMenu.PopupSubMenuMenuItem('Pinned (0/5)');
        this._recent = new PopupMenu.PopupSubMenuMenuItem('Recent (0)');
        this.button.menu.addMenuItem(this._pins);
        this.button.menu.addMenuItem(this._recent);
        this.button.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.button.menu.addAction('Clear history (keep pins)', () => actions.clearRecent());
        this.button.menu.addAction('Clear all, including pinned…', () => this.confirmClearAll());
        this.button.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._render();
            else
                this.historyChanged();
        });
        Main.panel.addToStatusArea(uuid, this.button);
    }

    get isOpen() { return this.button.menu.isOpen; }
    toggle() { this.button.menu.toggle(); }
    close() { this.button.menu.close(); }

    update({counts, paused, persistence, ignoreSecrets, status}) {
        this._status.label.text = status;
        this._pause.setToggleState(paused);
        this._persist.setToggleState(persistence);
        this._secrets.setToggleState(ignoreSecrets);
        this._pins.label.text = `Pinned (${counts.pinned}/5)`;
        this._recent.label.text = `Recent (${counts.recent})`;
    }

    historyChanged() {
        this._dirty = true;
        if (!this._renderId) {
            this._renderId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._renderId = 0;
                if (this.isOpen)
                    this._render();
                else {
                    this._pins.menu.removeAll();
                    this._recent.menu.removeAll();
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _render() {
        if (!this._dirty)
            return;
        this._dirty = false;
        this._pins.menu.removeAll();
        this._recent.menu.removeAll();
        const items = this._actions.getItems();
        for (const item of items) {
            const preview = Array.from(item.content.slice(0, 142).replace(/[\u0000-\u001f\u007f]/g, ' '));
            const label = preview.slice(0, 70).join('') + (preview.length > 70 ? '…' : '');
            const entry = this._makeEntry(item.id, item.pinned, label);
            (item.pinned ? this._pins : this._recent).menu.addMenuItem(entry);
        }
        if (!items.some(item => item.pinned))
            this._pins.menu.addMenuItem(new PopupMenu.PopupMenuItem('No pinned items', {reactive: false}));
        if (!items.some(item => !item.pinned))
            this._recent.menu.addMenuItem(new PopupMenu.PopupMenuItem('No recent items', {reactive: false}));
    }

    _makeEntry(id, pinned, label) {
        const entry = new PopupMenu.PopupSubMenuMenuItem(label);
        entry.menu.addAction('Restore to clipboard', () => this._actions.restore(id));
        entry.menu.addAction(pinned ? 'Unpin' : 'Pin', () => this._actions.pin(id, !pinned));
        entry.menu.addAction('Delete', () => this._actions.remove(id));
        return entry;
    }

    confirmClearAll() {
        this.close();
        if (this._clearDialog)
            return;
        const dialog = new ModalDialog.ModalDialog();
        this._clearDialog = dialog;
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: 'Clear all clipboard history?',
            description: 'This removes recent and pinned items from Clipsaic. The system clipboard is unchanged.',
        }));
        dialog.setButtons([
            {label: 'Cancel', key: Clutter.KEY_Escape, default: true, action: () => dialog.close()},
            {label: 'Clear all', action: () => { this._actions.clearAll(); dialog.close(); }},
        ]);
        dialog.connect('destroy', () => { this._clearDialog = null; });
        if (!dialog.open())
            dialog.destroy();
    }

    destroy() {
        if (this._renderId)
            GLib.Source.remove(this._renderId);
        this._renderId = 0;
        this._clearDialog?.destroy();
        this._clearDialog = null;
        this.button.destroy();
        this._actions = null;
    }
}
