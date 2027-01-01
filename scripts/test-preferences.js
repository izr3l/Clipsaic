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
let expirationChanges = 0;
const expirationSignal = settings.connect('changed::history-max-age', () => { expirationChanges++; });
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
check(settings.get_uint('history-max-age') === 0 && controls.expiration.selected === 0 && expirationChanges === 0,
    'expiration defaults to off without preference construction changing it');
controls.expiration.selected = 2;
drain();
check(settings.get_uint('history-max-age') === 86400 && expirationChanges === 1,
    'expiration choice writes the selected one-day interval once');
controls.expiration.selected = 0;
drain();
check(settings.get_uint('history-max-age') === 0 && expirationChanges === 2,
    'expiration Off disables automatic age retention');
settings.set_uint('history-max-age', 7200);
drain();
check(settings.get_uint('history-max-age') === 7200 && controls.expiration.selected === 5 &&
    controls.expiration.model.get_n_items() === 6 && controls.expiration.model.get_string(5).includes('2 hours') &&
    expirationChanges === 3, 'external custom expiration is displayed without being rewritten');
settings.set_uint('history-max-age', 7201);
drain();
check(settings.get_uint('history-max-age') === 7201 && controls.expiration.selected === 5 &&
    controls.expiration.model.get_string(5).includes('7201 seconds') && expirationChanges === 4,
    'external custom seconds update the label without a setting feedback loop');
const customWindow = new Adw.PreferencesWindow({title: 'Clipsaic — custom expiration preferences test'});
const changesBeforeCustomBuild = expirationChanges;
const customControls = buildPreferences(customWindow, settings);
customWindow.present();
drain();
check(settings.get_uint('history-max-age') === 7201 && expirationChanges === changesBeforeCustomBuild &&
    customControls.expiration.selected === 5 && customControls.expiration.model.get_string(5).includes('7201 seconds'),
    'opening preferences preserves an existing arbitrary expiration interval');
customWindow.close();
drain();
settings.set_uint('history-max-age', 604800);
drain();
check(controls.expiration.selected === 3 && controls.expiration.model.get_n_items() === 5 &&
    customControls.expiration.selected === 5 && customControls.expiration.model.get_n_items() === 6,
    'closed preferences disconnect expiration settings updates');
customControls.expiration.selected = 1;
drain();
check(settings.get_uint('history-max-age') === 604800,
    'closed preferences disconnect expiration widget writes');
controls.expiration.selected = 0;
drain();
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
// Render the actual new Privacy page, using only this process's private settings.
settings.set_boolean('persist-history', true);
settings.set_boolean('ignore-suspected-secrets', true);
settings.set_uint('history-max-age', 86400);
window.visible_page_name = 'privacy';
window.present();
const snapshotLoop = new GLib.MainLoop(null, false);
let snapshotError = null;
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
    try {
        const result = Gio.DBus.session.call_sync('org.gnome.Shell',
            '/org/gnome/Shell/Extensions/ClipsaicPhase0',
            'org.gnome.Shell.Extensions.ClipsaicPhase0', 'SnapshotPreferences',
            null, new GLib.VariantType('(b)'), Gio.DBusCallFlags.NONE, 5000, null);
        check(result.deep_unpack()[0], 'native Privacy page screenshot captured with synthetic settings');
        check(controls.expiration.get_mapped() && controls.expiration.get_width() > 0,
            'expiration control renders on the native Privacy page');
    } catch (error) {
        snapshotError = error;
    } finally {
        snapshotLoop.quit();
    }
    return GLib.SOURCE_REMOVE;
});
snapshotLoop.run();
if (snapshotError)
    throw snapshotError;


const captureDialog = captureShortcut(window, settings);
drain();
check(captureDialog.visible, 'native shortcut capture dialog opens');
captureDialog.close();
drain();


window.close();
drain();
settings.disconnect(expirationSignal);
print('Isolated native preferences checks passed.');
