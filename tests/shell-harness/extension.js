// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';

const PATH = '/org/gnome/Shell/Extensions/ClipsaicQA';
const APP_UUID = 'clipsaic-phase0@local.invalid';
const XML = `<node><interface name="org.gnome.Shell.Extensions.ClipsaicQA">
<method name="PushLockedMode"/>
<method name="PopLockedMode"/>
<method name="GetMode"><arg type="s" direction="out"/></method>
<method name="GetState"><arg type="s" direction="out"/></method>
<method name="PressShortcut"><arg type="b" direction="out"/></method>
<method name="PressEscape"><arg type="b" direction="out"/></method>
</interface></node>`;

// This temporary test extension intentionally survives the user-mode boundary.
// It exercises extension lifecycle policy, not ScreenShield authentication.
export default class ClipsaicQA extends Extension {
    enable() {
        if (GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1' || GLib.getenv('GSETTINGS_BACKEND') !== 'memory')
            throw new Error('QA controller requires the isolated memory-settings session');
        this._ownsMode = false;
        // Keep a headless seat keyboard available even while the app disables.
        this._keyboard = global.stage.context.get_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._object = Gio.DBusExportedObject.wrapJSObject(XML, {
            PushLockedMode: () => {
                if (Main.sessionMode.currentMode !== 'user')
                    return;
                this._ownsMode = true;
                Main.sessionMode.pushMode('unlock-dialog');
            },
            PopLockedMode: () => this._popMode(),
            GetMode: () => Main.sessionMode.currentMode,
            GetState: () => JSON.stringify(this._getState()),
            PressShortcut: () => this._emitKeys([Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_v]),
            PressEscape: () => this._emitKeys([Clutter.KEY_Escape]),
        });
        this._object.export(Gio.DBus.session, PATH);
    }

    _getState() {
        let panelCount = 0;
        let visiblePanelCount = 0;
        const inspect = actor => {
            if (actor instanceof St.Widget && actor.has_style_class_name('clipsaic-panel')) {
                panelCount++;
                if (actor.mapped)
                    visiblePanelCount++;
            }
            for (const child of actor.get_children())
                inspect(child);
        };
        inspect(Main.uiGroup);
        const extension = Main.extensionManager.lookup(APP_UUID);
        return {
            startingUp: Main.layoutManager._startingUp,
            actionMode: Main.actionMode,
            mode: Main.sessionMode.currentMode,
            locked: Main.sessionMode.isLocked,
            modalCount: Main.modalCount,
            clipsaicState: extension ? Object.keys(ExtensionState).find(name => ExtensionState[name] === extension.state) ?? 'UNKNOWN' : null,
            panelCount,
            visiblePanelCount,
            monitors: Main.layoutManager.monitors.map((monitor, index) => ({index, x: monitor.x, y: monitor.y,
                width: monitor.width, height: monitor.height})),
            scaleFactor: St.ThemeContext.get_for_stage(global.stage).scale_factor,
        };
    }

    _emitKeys(keys) {
        try {
            for (const key of keys)
                this._keyboard.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.PRESSED);
            return true;
        } catch {
            return false;
        } finally {
            for (const key of keys.reverse()) {
                try { this._keyboard?.notify_keyval(GLib.get_monotonic_time(), key, Clutter.KeyState.RELEASED); } catch { /* fixed private input only */ }
            }
        }
    }

    _popMode() {
        if (this._ownsMode && Main.sessionMode.currentMode === 'unlock-dialog')
            Main.sessionMode.popMode('unlock-dialog');
        this._ownsMode = false;
    }

    disable() {
        this._object?.unexport();
        this._object = null;
        this._popMode();
        this._keyboard = null;
    }
}
