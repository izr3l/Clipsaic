#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Public text in a real terminal; pasted input is compared and never executed."""
import os
from pathlib import Path
import sys

COPY_TEXT = 'Clipsaic Phase 3 terminal fixture\n  meaningful spaces\nsecond line'
PASTE_TEXT = 'Clipsaic Phase 0 fixture: plain text'


def main():
    if (os.environ.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or
            os.environ.get('GSETTINGS_BACKEND') != 'memory'):
        print('REFUSED: terminal fixture requires the isolated memory-settings session.', file=sys.stderr)
        return 2
    cache_value = os.environ.get('XDG_CACHE_HOME')
    if not cache_value or not Path(cache_value).is_absolute() or not Path(cache_value).is_dir():
        print('REFUSED: a private cache directory is required.', file=sys.stderr)
        return 2
    # Static terminal control sequences set a recognizable title and start with
    # an empty screen; they never request clipboard access (no OSC 52).
    sys.stdout.write('\x1b]0;Clipsaic Phase 3 terminal fixture\x07\x1b[2J\x1b[H')
    sys.stdout.write(COPY_TEXT)
    sys.stdout.flush()
    ready = Path(cache_value) / 'clipsaic-terminal-ready'
    descriptor = os.open(ready, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as output:
        output.write('READY\n')
    # The normal terminal Paste command supplies the fixed single-line fixture;
    # Return completes canonical TTY input. No shell or eval receives this data.
    pasted = sys.stdin.readline(65538)
    if pasted.rstrip('\r\n') != PASTE_TEXT:
        return 1
    sentinel = Path(cache_value) / 'clipsaic-terminal-pass'
    descriptor = os.open(sentinel, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as output:
        output.write('PASS\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
