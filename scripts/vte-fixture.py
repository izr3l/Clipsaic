#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Native VTE terminal and real PTY, using only the fixed comparison child."""
import os
from pathlib import Path
import sys
import gi

gi.require_version('Gtk', '4.0')
gi.require_version('Gdk', '4.0')
gi.require_version('Vte', '3.91')
from gi.repository import Gdk, GLib, Gtk, Vte


def main():
    if os.environ.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or os.environ.get('GSETTINGS_BACKEND') != 'memory':
        return 2
    Gtk.init()
    loop = GLib.MainLoop()
    window = Gtk.Window(title='Clipsaic Phase 3 terminal fixture', default_width=760, default_height=480)
    terminal = Vte.Terminal()
    window.set_child(terminal)
    window.set_focus(terminal)
    result = [1]

    def key_press(_controller, keyval, _keycode, state):
        required = Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.SHIFT_MASK
        if state & required != required:
            return False
        key = Gdk.keyval_to_lower(keyval)
        if key == Gdk.KEY_a:
            terminal.select_all()
        elif key == Gdk.KEY_c:
            terminal.copy_clipboard_format(Vte.Format.TEXT)
        elif key == Gdk.KEY_v:
            terminal.paste_clipboard()
        else:
            return False
        return True

    controller = Gtk.EventControllerKey()
    controller.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
    controller.connect('key-pressed', key_press)
    window.add_controller(controller)

    def child_exited(_terminal, status):
        result[0] = os.waitstatus_to_exitcode(status)
        window.destroy()
        loop.quit()

    def spawned(_terminal, _pid, error, *_args):
        if error:
            print('FAIL private terminal child startup', file=sys.stderr)
            window.destroy()
            loop.quit()

    terminal.connect('child-exited', child_exited)
    window.connect('close-request', lambda _window: (loop.quit(), False)[1])
    window.present()
    terminal.spawn_async(pty_flags=Vte.PtyFlags.DEFAULT,
                         working_directory=os.environ['XDG_CACHE_HOME'],
                         argv=[sys.executable, str(Path(__file__).with_name('terminal-fixture.py'))],
                         envv=[f'{name}={value}' for name, value in os.environ.items()],
                         spawn_flags=GLib.SpawnFlags.DEFAULT, child_setup=None,
                         timeout=5000, cancellable=None, callback=spawned, user_data=None)
    loop.run()
    return result[0]


if __name__ == '__main__':
    sys.exit(main())
