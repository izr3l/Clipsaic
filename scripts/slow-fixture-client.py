#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Private GTK producer with a genuinely delayed native MIME transfer."""
import os
import sys
import gi

gi.require_version('Gtk', '4.0')
gi.require_version('Gdk', '4.0')
from gi.repository import Gdk, Gio, GLib, Gtk

MIME = 'text/plain;charset=utf-8'
CONTENT = b'A public synthetic note for the Phase 1 history engine.'


class SlowProvider(Gdk.ContentProvider):
    def __init__(self):
        super().__init__()
        self.jobs = {}

    def do_ref_formats(self):
        return Gdk.ContentFormats.new([MIME])

    def do_ref_storable_formats(self):
        return self.do_ref_formats()

    def do_write_mime_type_async(self, mime, stream, priority, cancellable, callback, user_data):
        cancel = cancellable or Gio.Cancellable.new()
        task = Gio.Task.new(self, cancel, callback, user_data)
        if mime != MIME:
            task.return_error(GLib.Error.new_literal(Gio.io_error_quark(), 'Unsupported synthetic format', Gio.IOErrorEnum.NOT_SUPPORTED))
            return
        print('READY delayed transfer', flush=True)

        def write_done(output, result):
            try:
                success, written = output.write_all_finish(result)
                task.return_boolean(success and written == len(CONTENT))
            except GLib.Error as error:
                task.return_error(error)

        def delayed():
            self.jobs.pop(task, None)
            if not task.return_error_if_cancelled():
                stream.write_all_async(CONTENT, priority, cancel, write_done)
            return GLib.SOURCE_REMOVE

        self.jobs[task] = (GLib.timeout_add(2000, delayed), cancel)

    def do_write_mime_type_finish(self, result):
        return result.propagate_boolean()

    def cancel_pending(self):
        for task, (timer, cancel) in list(self.jobs.items()):
            GLib.source_remove(timer)
            cancel.cancel()
            task.return_error_if_cancelled()
        self.jobs.clear()


def main():
    if os.environ.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or os.environ.get('GSETTINGS_BACKEND') != 'memory':
        print('REFUSED: delayed fixture requires the private memory-settings session.', file=sys.stderr)
        return 2
    Gtk.init()
    loop = GLib.MainLoop()
    window = Gtk.Window(title='Clipsaic Phase 3 slow fixture', default_width=420, default_height=120)
    window.set_child(Gtk.Label(label='Providing a delayed public synthetic clipboard fixture'))
    provider = SlowProvider()
    state = {'started': False, 'finished': False, 'exit': 1, 'timers': set()}

    def finish(code):
        if state['finished']:
            return
        state['finished'] = True
        state['exit'] = code
        for timer in state['timers']:
            GLib.source_remove(timer)
        state['timers'].clear()
        provider.cancel_pending()
        window.destroy()
        print('PASS slow fixture lifetime' if code == 0 else 'FAIL slow fixture lifetime', flush=True)
        loop.quit()

    def schedule(milliseconds, callback):
        def invoke():
            state['timers'].discard(timer)
            callback()
            return GLib.SOURCE_REMOVE
        timer = GLib.timeout_add(milliseconds, invoke)
        state['timers'].add(timer)

    def own_clipboard():
        if not window.get_display().get_clipboard().set_content(provider):
            finish(1)
            return
        print('READY slow fixture ownership', flush=True)
        schedule(4200, lambda: finish(0))

    def active(_window, _spec):
        if window.is_active() and not state['started']:
            state['started'] = True
            schedule(150, own_clipboard)

    window.connect('notify::is-active', active)
    window.connect('close-request', lambda _window: (finish(1), True)[1])
    schedule(8000, lambda: finish(1))
    window.present()
    loop.run()
    return state['exit']


if __name__ == '__main__':
    sys.exit(main())
