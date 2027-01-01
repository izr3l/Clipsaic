// SPDX-License-Identifier: GPL-3.0-or-later
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SCHEMA_ID = 'org.gnome.shell.extensions.clipsaic.dev';
const MODIFIERS = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK |
    Gdk.ModifierType.SUPER_MASK | Gdk.ModifierType.HYPER_MASK | Gdk.ModifierType.META_MASK;
const CONFLICT_SCHEMAS = [
    'org.gnome.desktop.wm.keybindings',
    'org.gnome.shell.keybindings',
    'org.gnome.mutter.keybindings',
    'org.gnome.mutter.wayland.keybindings',
    'org.gnome.settings-daemon.plugins.media-keys',
];

export function shortcutForKey(keyval, state) {
    const modifiers = state & Gtk.accelerator_get_default_mod_mask();
    const key = Gdk.keyval_to_lower(keyval);
    if (!(modifiers & MODIFIERS) || !Gtk.accelerator_valid(key, modifiers))
        return {ok: false, reason: 'invalid'};
    // GNOME's calendar/notifications shortcut is explicitly reserved by the brief.
    if (key === Gdk.KEY_v && modifiers === Gdk.ModifierType.SUPER_MASK)
        return {ok: false, reason: 'reserved'};
    return {ok: true, accelerator: Gtk.accelerator_name(key, modifiers),
        label: Gtk.accelerator_get_label(key, modifiers)};
}

function parsedShortcut(accelerator) {
    const [valid, key, modifiers] = Gtk.accelerator_parse(accelerator);
    return valid ? {key: Gdk.keyval_to_lower(key), modifiers} : null;
}

export function conflictsWithGnome(accelerator) {
    const desired = parsedShortcut(accelerator);
    if (!desired)
        return false;
    const source = Gio.SettingsSchemaSource.get_default();
    for (const id of CONFLICT_SCHEMAS) {
        const schema = source.lookup(id, true);
        if (!schema)
            continue;
        const settings = new Gio.Settings({settings_schema: schema});
        for (const key of schema.list_keys()) {
            const value = settings.get_value(key);
            const type = value.get_type_string();
            const bindings = type === 'as' ? value.deep_unpack() : type === 's' ? [value.deep_unpack()] : [];
            for (const binding of bindings) {
                const parsed = parsedShortcut(binding);
                if (parsed?.key === desired.key && parsed.modifiers === desired.modifiers)
                    return true;
            }
        }
    }
    return false;
}

function shortcutLabel(settings) {
    const accelerators = settings.get_strv('toggle-clipsaic');
    if (accelerators.length === 0)
        return 'Disabled';
    const parsed = parsedShortcut(accelerators[0]);
    return parsed ? Gtk.accelerator_get_label(parsed.key, parsed.modifiers) : 'Invalid shortcut';
}

function switchRow(group, settings, key, title, subtitle, bindings) {
    const row = new Adw.SwitchRow({title, subtitle, use_markup: false});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    bindings.push([row, 'active']);
    group.add(row);
    return row;
}

function spinRow(group, settings, key, title, subtitle, lower, upper, step, bindings) {
    const row = new Adw.SpinRow({
        title, subtitle, use_markup: false, numeric: true, digits: 0,
        adjustment: new Gtk.Adjustment({lower, upper, step_increment: step, page_increment: step * 10}),
    });
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    bindings.push([row, 'value']);
    group.add(row);
    return row;
}

function expirationRow(group, settings, signals, widgetSignals) {
    const choices = [
        {seconds: 0, label: 'Off'},
        {seconds: 3600, label: 'After 1 hour'},
        {seconds: 86400, label: 'After 1 day'},
        {seconds: 604800, label: 'After 7 days'},
        {seconds: 2592000, label: 'After 30 days'},
    ];
    const model = Gtk.StringList.new([]);
    const row = new Adw.ComboRow({
        title: 'Expire recent items', use_markup: false, model,
        subtitle: 'Time since last copy. Pinned items are kept. Applies to existing history; an old item may expire as soon as it is unpinned.',
    });
    let syncing = false;
    const sync = () => {
        const seconds = settings.get_uint('history-max-age');
        const selected = choices.findIndex(choice => choice.seconds === seconds);
        const labels = choices.map(choice => choice.label);
        if (selected < 0) {
            const [value, unit] = seconds % 86400 === 0 ? [seconds / 86400, 'day']
                : seconds % 3600 === 0 ? [seconds / 3600, 'hour']
                    : seconds % 60 === 0 ? [seconds / 60, 'minute'] : [seconds, 'second'];
            labels.push(`Custom: ${value} ${unit}${value === 1 ? '' : 's'}`);
        }
        syncing = true;
        try {
            // Replacing the model can notify selected before its final value.
            // Those notifications must never overwrite a custom setting.
            model.splice(0, model.get_n_items(), labels);
            row.selected = selected < 0 ? choices.length : selected;
        } finally {
            syncing = false;
        }
    };
    sync();
    widgetSignals.push([row, row.connect('notify::selected', () => {
        if (!syncing && row.selected < choices.length)
            settings.set_uint('history-max-age', choices[row.selected].seconds);
    })]);
    signals.push(settings.connect('changed::history-max-age', sync));
    group.add(row);
    return row;
}

export function captureShortcut(window, settings) {
    const dialog = new Adw.AlertDialog({
        heading: 'Change shortcut',
        body: 'Press a key combination with Control, Alt, or Super. Escape cancels.',
        close_response: 'cancel',
    });
    dialog.add_response('cancel', 'Cancel');
    const surface = window.get_surface();
    // Ask the compositor through GTK's native capture mechanism; no binding is
    // changed or simulated. The request lasts only for this explicit dialog.
    surface?.inhibit_system_shortcuts(null);
    dialog.connect('closed', () => surface?.restore_system_shortcuts());
    const controller = new Gtk.EventControllerKey();
    controller.connect('key-pressed', (_controller, keyval, _keycode, state) => {
        if (keyval === Gdk.KEY_Escape) {
            dialog.close();
            return Gdk.EVENT_STOP;
        }
        const candidate = shortcutForKey(keyval, state);
        if (!candidate.ok) {
            dialog.body = candidate.reason === 'reserved'
                ? 'Super+V belongs to GNOME notifications. Choose another combination.'
                : 'Use Control, Alt, or Super together with another key.';
            return Gdk.EVENT_STOP;
        }
        if (conflictsWithGnome(candidate.accelerator)) {
            dialog.body = 'GNOME already uses that shortcut. Choose another combination.';
            return Gdk.EVENT_STOP;
        }
        settings.set_strv('toggle-clipsaic', [candidate.accelerator]);
        dialog.close();
        return Gdk.EVENT_STOP;
    });
    dialog.add_controller(controller);
    dialog.present(window);
    return dialog;
}

// Exported to let the isolated GTK test exercise real widgets and their bindings.
export function buildPreferences(window, settings) {
    window.default_width = 640;
    window.default_height = 680;
    window.search_enabled = true;
    const bindings = [];
    const signals = [];
    const widgetSignals = [];
    const controls = {};

    const general = new Adw.PreferencesPage({title: 'General', icon_name: 'preferences-system-symbolic'});
    const history = new Adw.PreferencesGroup({title: 'History'});
    controls.historyLimit = spinRow(history, settings, 'history-limit', 'Recent items',
        'Pinned items have a separate five-item limit.', 1, 1000, 1, bindings);
    controls.pause = switchRow(history, settings, 'recording-paused', 'Pause recording',
        'New copies are ignored until recording resumes.', bindings);
    general.add(history);
    window.add(general);

    const appearance = new Adw.PreferencesPage({title: 'Appearance', icon_name: 'preferences-desktop-appearance-symbolic'});
    const overlay = new Adw.PreferencesGroup({title: 'Clipboard panel'});
    controls.layout = new Adw.ComboRow({
        title: 'Layout', model: Gtk.StringList.new(['Masonry cards', 'List']), use_markup: false,
    });
    const syncLayout = () => { controls.layout.selected = settings.get_string('layout-mode') === 'list' ? 1 : 0; };
    syncLayout();
    controls.layout.connect('notify::selected', () => settings.set_string('layout-mode', controls.layout.selected === 1 ? 'list' : 'masonry'));
    signals.push(settings.connect('changed::layout-mode', syncLayout));
    overlay.add(controls.layout);
    controls.width = spinRow(overlay, settings, 'panel-width', 'Panel width',
        'Logical pixels; clamped to the available screen area.', 320, 1040, 20, bindings);
    controls.indicator = switchRow(overlay, settings, 'show-indicator', 'Show top-bar icon',
        'The global shortcut works while the icon is hidden.', bindings);
    appearance.add(overlay);
    window.add(appearance);

    const shortcuts = new Adw.PreferencesPage({title: 'Shortcuts', icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic'});
    const keyboard = new Adw.PreferencesGroup({
        title: 'Global shortcut',
        description: 'GNOME shortcuts are checked before saving. Other extensions may reserve additional combinations.',
    });
    controls.shortcutRow = new Adw.ActionRow({title: 'Open clipboard', subtitle: shortcutLabel(settings), use_markup: false});
    controls.shortcutButton = new Gtk.Button({label: 'Change…', valign: Gtk.Align.CENTER});
    controls.shortcutButton.connect('clicked', () => captureShortcut(window, settings));
    controls.shortcutRow.add_suffix(controls.shortcutButton);
    controls.shortcutRow.activatable_widget = controls.shortcutButton;
    keyboard.add(controls.shortcutRow);
    signals.push(settings.connect('changed::toggle-clipsaic', () => { controls.shortcutRow.subtitle = shortcutLabel(settings); }));
    controls.resetShortcutButton = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER});
    controls.resetShortcutButton.connect('clicked', () => {
        const accelerator = settings.get_default_value('toggle-clipsaic').deep_unpack()[0];
        if (conflictsWithGnome(accelerator))
            window.add_toast(new Adw.Toast({title: 'GNOME already uses the default shortcut.'}));
        else
            settings.reset('toggle-clipsaic');
    });
    controls.shortcutRow.add_suffix(controls.resetShortcutButton);
    shortcuts.add(keyboard);
    window.add(shortcuts);

    const privacy = new Adw.PreferencesPage({name: 'privacy', title: 'Privacy & Storage', icon_name: 'preferences-system-privacy-symbolic'});
    const recording = new Adw.PreferencesGroup({title: 'Local history'});
    controls.persistence = switchRow(recording, settings, 'persist-history', 'Save history to disk',
        'Turning this off removes the saved snapshot. Current items stay in memory until the extension disables.', bindings);
    controls.secrets = switchRow(recording, settings, 'ignore-suspected-secrets', 'Ignore recognizable secret formats',
        'Conservative patterns can miss secrets or skip copied examples. Pause before copying sensitive data.', bindings);
    controls.expiration = expirationRow(recording, settings, signals, widgetSignals);
    privacy.add(recording);
    const storage = new Adw.PreferencesGroup({title: 'Storage', description: 'History stays on this computer. Local permissions are not encryption.'});
    storage.add(new Adw.ActionRow({title: 'History file',
        subtitle: GLib.build_filenamev([GLib.get_user_data_dir(), 'clipsaic', 'history.json']),
        use_markup: false}));
    storage.add(new Adw.ActionRow({title: 'Storage limits', subtitle: '64 KiB per item · 8 MiB of clipboard content · 5 pinned items', use_markup: false}));
    privacy.add(storage);
    window.add(privacy);

    window.connect('close-request', () => {
        for (const [object, signal] of widgetSignals)
            object.disconnect(signal);
        widgetSignals.length = 0;
        for (const signal of signals)
            settings.disconnect(signal);
        signals.length = 0;
        for (const [object, property] of bindings)
            Gio.Settings.unbind(object, property);
        bindings.length = 0;
        return false;
    });
    return controls;
}

export default class ClipsaicPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        buildPreferences(window, this.getSettings(SCHEMA_ID));
    }
}
