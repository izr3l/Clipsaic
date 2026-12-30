// SPDX-License-Identifier: GPL-3.0-or-later
// Synthetic-only clipboard producer/consumer for an isolated Phase 0 session.
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {FIXTURES, SENSITIVE_MIME} from '../src/core/fixtures.js';

const USAGE = 'Usage: gjs -m scripts/fixture-client.js <fixture-index> [--sensitive] [--primary] [--large] [--hold-ms milliseconds]\n' +
    '       gjs -m scripts/fixture-client.js --expect <fixture-index> [--primary]';

function parseOptions(args) {
    const options = {
        index: null,
        expect: false,
        sensitive: false,
        primary: false,
        large: false,
        holdMs: 2000,
    };

    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--expect')
            options.expect = true;
        else if (arg === '--sensitive')
            options.sensitive = true;
        else if (arg === '--primary')
            options.primary = true;
        else if (arg === '--large')
            options.large = true;
        else if (arg === '--hold-ms') {
            const value = args[++i];
            if (!value || !/^\d+$/.test(value))
                throw new Error(USAGE);
            options.holdMs = Number(value);
            if (options.holdMs < 100 || options.holdMs > 30000)
                throw new Error('Hold time must be between 100 and 30000 milliseconds.');
        } else if (/^\d+$/.test(arg) && options.index === null) {
            options.index = Number(arg);
        } else {
            throw new Error(USAGE);
        }
    }

    if (options.index === null || !FIXTURES[options.index])
        throw new Error('A valid zero-based fixture index is required.\n' + USAGE);
    if (options.expect && (options.sensitive || options.large))
        throw new Error('Expectation mode cannot produce sensitive or oversized fixtures.');
    return options;
}

function main() {
    if (GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1') {
        printerr('REFUSED: Set CLIPSAIC_PHASE0_ISOLATED=1 only inside the isolated Phase 0 test session.');
        return 2;
    }

    let options;
    try {
        options = parseOptions(ARGV);
    } catch (error) {
        printerr(error.message);
        return 2;
    }

    Gtk.init();
    const loop = new GLib.MainLoop(null, false);
    const cancellable = new Gio.Cancellable();
    const window = new Gtk.Window({
        title: 'Clipsaic Phase 0 — synthetic fixture',
        default_width: 420,
        default_height: 120,
    });
    const label = new Gtk.Label({
        label: options.expect
            ? 'Checking a synthetic clipboard fixture'
            : 'Providing a synthetic clipboard fixture',
        margin_top: 24,
        margin_bottom: 24,
        margin_start: 24,
        margin_end: 24,
    });
    window.set_child(label);

    let exitCode = 1;
    let started = false;
    let finished = false;
    let deadlineId = 0;
    let holdId = 0;
    let settleId = 0;

    function finish(code, message) {
        if (finished)
            return;
        finished = true;
        exitCode = code;
        if (message)
            print(message);
        cancellable.cancel();
        for (const sourceId of [deadlineId, holdId, settleId]) {
            if (sourceId)
                GLib.source_remove(sourceId);
        }
        deadlineId = 0;
        holdId = 0;
        settleId = 0;
        window.destroy();
        loop.quit();
    }

    function useClipboard() {
        if (finished)
            return;
        const display = window.get_display();
        const clipboard = options.primary
            ? display.get_primary_clipboard()
            : display.get_clipboard();
        const fixture = FIXTURES[options.index];

        if (options.expect) {
            clipboard.read_text_async(cancellable, (source, result) => {
                if (finished)
                    return;
                try {
                    const actual = source.read_text_finish(result);
                    const matches = actual === fixture.content;
                    finish(matches ? 0 : 1, matches ? 'PASS fixture comparison' : 'FAIL fixture comparison');
                } catch (_error) {
                    finish(1, 'FAIL fixture comparison');
                }
            });
            return;
        }

        try {
            const content = options.large ? 'X'.repeat(65537) : fixture.content;
            const providers = [Gdk.ContentProvider.new_for_bytes(
                'text/plain;charset=utf-8',
                new GLib.Bytes(new TextEncoder().encode(content)))];
            if (options.sensitive) {
                providers.push(Gdk.ContentProvider.new_for_bytes(
                    SENSITIVE_MIME,
                    new GLib.Bytes(new TextEncoder().encode('secret'))));
            }
            const provider = providers.length === 1
                ? providers[0]
                : Gdk.ContentProvider.new_union(providers);
            if (!clipboard.set_content(provider)) {
                finish(1, 'FAIL fixture publication');
                return;
            }
            print('READY fixture ownership');
            holdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, options.holdMs, () => {
                holdId = 0;
                finish(0, 'PASS fixture ownership');
                return GLib.SOURCE_REMOVE;
            });
        } catch (error) {
            // This path only constructs fixed public fixtures; it never reads
            // existing clipboard data. Keep read failures above content-free.
            finish(1, `FAIL fixture ownership: ${error.name}: ${error.message}`);
        }
    }

    window.connect('notify::is-active', () => {
        if (!window.is_active || started || finished)
            return;
        started = true;
        // A focused Wayland surface must receive a selection before reading it.
        settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            settleId = 0;
            useClipboard();
            return GLib.SOURCE_REMOVE;
        });
    });
    window.connect('close-request', () => {
        finish(1, options.expect ? 'FAIL fixture comparison' : 'FAIL fixture ownership');
        return true;
    });
    deadlineId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, options.holdMs + 6000, () => {
        deadlineId = 0;
        finish(1, options.expect ? 'FAIL fixture comparison timeout' : 'FAIL fixture focus timeout');
        return GLib.SOURCE_REMOVE;
    });
    window.present();
    loop.run();
    return exitCode;
}

imports.system.exit(main());
