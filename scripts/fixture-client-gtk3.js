// SPDX-License-Identifier: GPL-3.0-or-later
// A second toolkit clipboard producer, limited to isolated synthetic fixtures.
import Gdk from 'gi://Gdk?version=3.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';

import {FIXTURES} from '../src/core/fixtures.js';

function main() {
    if (GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1') {
        printerr('REFUSED: Set CLIPSAIC_PHASE0_ISOLATED=1 only inside the isolated Phase 0 test session.');
        return 2;
    }
    if (ARGV.length !== 1 || !/^\d+$/.test(ARGV[0]) || !FIXTURES[Number(ARGV[0])]) {
        printerr('Usage: gjs -m scripts/fixture-client-gtk3.js <zero-based-fixture-index>');
        return 2;
    }
    const fixture = FIXTURES[Number(ARGV[0])];
    Gtk.init(null);
    const loop = new GLib.MainLoop(null, false);
    const window = new Gtk.Window({
        title: 'Clipsaic Phase 0 — GTK3 synthetic fixture',
        default_width: 420,
        default_height: 120,
    });
    window.add(new Gtk.Label({label: 'Providing a synthetic GTK3 clipboard fixture'}));

    let exitCode = 1;
    let started = false;
    let finished = false;
    let deadlineId = 0;
    let settleId = 0;
    let holdId = 0;

    function finish(code, message) {
        if (finished)
            return;
        finished = true;
        exitCode = code;
        print(message);
        for (const sourceId of [deadlineId, settleId, holdId]) {
            if (sourceId)
                GLib.source_remove(sourceId);
        }
        deadlineId = 0;
        settleId = 0;
        holdId = 0;
        window.destroy();
        loop.quit();
    }

    window.connect('notify::is-active', () => {
        if (!window.is_active || started || finished)
            return;
        started = true;
        settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            settleId = 0;
            try {
                // GDK3's C GDK_SELECTION_CLIPBOARD macro is not introspected.
                const clipboardAtom = Gdk.Atom.intern('CLIPBOARD', false);
                Gtk.Clipboard.get(clipboardAtom).set_text(fixture.content, -1);
                holdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                    holdId = 0;
                    finish(0, 'PASS GTK3 fixture ownership');
                    return GLib.SOURCE_REMOVE;
                });
            } catch (_error) {
                finish(1, 'FAIL GTK3 fixture ownership');
            }
            return GLib.SOURCE_REMOVE;
        });
    });
    window.connect('delete-event', () => {
        finish(1, 'FAIL GTK3 fixture ownership');
        return true;
    });
    deadlineId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
        deadlineId = 0;
        finish(1, 'FAIL GTK3 fixture ownership');
        return GLib.SOURCE_REMOVE;
    });
    window.show_all();
    window.present();
    loop.run();
    return exitCode;
}

imports.system.exit(main());
