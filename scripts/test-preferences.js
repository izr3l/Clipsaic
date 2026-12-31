// SPDX-License-Identifier: GPL-3.0-or-later
// Run only inside the isolated Wayland test session. No user settings are read.
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

if (GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1' || GLib.getenv('GSETTINGS_BACKEND') !== 'memory')
    throw new Error('Preferences tests require the isolated session and memory settings backend');

// The installed preferences service normally registers these before importing prefs.js.
for (const path of [
    '/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource',
    '/usr/share/gnome-shell/gnome-shell-dbus-interfaces.gresource',
])
    Gio.resources_register(Gio.Resource.load(path));

Gtk.init();
Adw.init();
const root = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent();
const {buildPreferences, captureShortcut, shortcutForKey, conflictsWithGnome} = await import(root.get_child('prefs.js').get_uri());
const source = Gio.SettingsSchemaSource.get_default();
const schema = source.lookup('org.gnome.shell.extensions.clipsaic.dev', true);
if (!schema)
    throw new Error('The isolated session must provide the compiled Clipsaic schema');
const settings = new Gio.Settings({settings_schema: schema});
const window = new Adw.PreferencesWindow({title: 'Clipsaic — isolated preferences test'});
const controls = buildPreferences(window, settings);

function check(condition, label) {
    if (!condition)
        throw new Error(`Preferences test failed: ${label}`);
    print(`PASS ${label}`);
}

function drain() {
    const context = GLib.MainContext.default();
    while (context.pending())
        context.iteration(false);
}

window.present();
drain();
check(controls.width.value === 520 && controls.layout.selected === 0 && controls.indicator.active,
    'preferences construct with masonry defaults');
controls.width.value = 640;
controls.layout.selected = 1;
controls.indicator.active = false;
drain();
check(settings.get_uint('panel-width') === 640 && settings.get_string('layout-mode') === 'list' && !settings.get_boolean('show-indicator'),
    'appearance widgets update isolated settings');
settings.set_uint('history-limit', 42);
settings.set_boolean('recording-paused', true);
drain();
check(controls.historyLimit.value === 42 && controls.pause.active,
    'external settings updates reach preference widgets');
controls.persistence.active = false;
controls.secrets.active = false;
drain();
check(!settings.get_boolean('persist-history') && !settings.get_boolean('ignore-suspected-secrets'),
    'privacy widgets bind to isolated settings');

const chord = shortcutForKey(Gdk.KEY_V, Gdk.ModifierType.SUPER_MASK | Gdk.ModifierType.SHIFT_MASK);
check(chord.ok && chord.label.includes('V'), 'native shortcut validation normalizes key case');
check(shortcutForKey(Gdk.KEY_v, 0).reason === 'invalid' &&
    shortcutForKey(Gdk.KEY_v, Gdk.ModifierType.SUPER_MASK).reason === 'reserved',
    'plain typing and GNOME Super+V cannot become the shortcut');
check(conflictsWithGnome('<Super>v'), 'known GNOME shortcuts are detected without mutation');
settings.set_strv('toggle-clipsaic', ['<Control><Alt>F12']);
drain();
check(controls.shortcutRow.subtitle.includes('F12'), 'shortcut label follows settings');
controls.resetShortcutButton.emit('clicked');
drain();
check(settings.get_strv('toggle-clipsaic')[0] === settings.get_default_value('toggle-clipsaic').deep_unpack()[0],
    'shortcut reset restores only the Clipsaic default');
const captureDialog = captureShortcut(window, settings);
drain();
check(captureDialog.visible, 'native shortcut capture dialog opens');
captureDialog.close();
drain();

window.close();
drain();
print('Isolated native preferences checks passed.');
