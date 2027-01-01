# SPDX-License-Identifier: GPL-3.0-or-later
"""UI assertions inside the private compositor; public fixtures only."""
import shutil
import subprocess
import time


def run_ui_checks(call, status, wait_for, fixture, check, root, env, project):
    def column_count(value):
        rects = value['ui']['cardRects']
        return len({round(rect['x']) for rect in rects}) if len(rects) == 4 else 0

    def entry_fits(value):
        entry = value['ui']['entryBounds']
        panel = value['ui']['bounds']
        numbers = [entry.get('x'), entry.get('width'), panel.get('x'), panel.get('width')]
        return all(isinstance(number, (int, float)) for number in numbers) and entry['width'] > 0 and (
            entry['x'] >= panel['x'] and entry['x'] + entry['width'] <= panel['x'] + panel['width'] + 1)

    preferences_env = dict(env)
    preferences_env['GI_TYPELIB_PATH'] = '/usr/lib64/gnome-shell/girepository-1.0'
    result = subprocess.run(['gjs', '-m', str(project / 'scripts/test-preferences.js')],
                            env=preferences_env, text=True, capture_output=True, timeout=20)
    if result.returncode:
        failed_capture = root / 'cache/clipsaic-overlay.png'
        if failed_capture.is_file():
            shutil.copy(failed_capture, '/tmp/clipsaic-phase4-preferences-debug.png')
        raise AssertionError('Native preferences failed: ' + result.stdout + result.stderr)
    print(result.stdout.strip(), flush=True)
    preferences_capture = root / 'cache/clipsaic-overlay.png'
    if preferences_capture.is_file():
        shutil.copy(preferences_capture, project / 'docs/screenshots/phase-4-preferences.png')
    call('ClearAll')
    for index in ['0', '1', '2', '9']:
        fixture(index, '--hold-ms', '400')
    check(status()['counts']['total'] == 4, 'UI fixtures enter real history')
    call('SetLayout', 'masonry')
    call('SetPanelWidth', '520')
    call('PressShortcut')
    state = wait_for(lambda value: value['panelOpen'] and len(value['ui']['cardRects']) == 4
                     and all(isinstance(rect.get('height'), (int, float)) and rect['height'] > 0
                             for rect in value['ui']['cardRects']),
                     'Masonry cards did not allocate')
    check(state['ui']['columns'] == 2, 'default overlay has two masonry columns')
    rects = state['ui']['cardRects']
    check(len({round(rect['height']) for rect in rects}) > 1, 'actual card heights vary by content')
    columns = {}
    for rect in rects:
        columns.setdefault(round(rect['x']), []).append(rect)
    independent = False
    for column in columns.values():
        column.sort(key=lambda rect: rect['y'])
        if len(column) >= 2:
            gap = column[1]['y'] - column[0]['y'] - column[0]['height']
            independent |= 8 <= gap <= 30
    check(independent, 'each masonry column stacks against its own measured height')
    long_id = next(item['id'] for item in state['fixtureOrder'] if item['fixtureId'] == 'long')
    call('SearchTest', '0')
    state = wait_for(lambda value: value['ui']['resultIDs'] == [long_id], 'Hidden full text was not searchable')
    check(state['counts']['total'] == 4, 'search beyond truncated preview leaves history unchanged')
    call('SearchTest', '1')
    state = wait_for(lambda value: not value['ui']['resultIDs'], 'No-result search did not empty view')
    check(state['counts']['total'] == 4, 'no-result search never deletes history')
    call('SearchTest', '2')
    wait_for(lambda value: len(value['ui']['resultIDs']) == 4, 'Clearing search did not restore cards')
    call('PressUIKey', 'CtrlF')
    wait_for(lambda value: value['ui']['searchFocused'], 'Ctrl+F did not focus search')
    call('PressUIKey', 'ShiftDown')
    time.sleep(0.1)
    check(status()['ui']['searchFocused'], 'modified arrows keep search editing focus')
    call('PressUIKey', 'ShiftTab')
    wait_for(lambda value: value['ui']['actionFocused'] and value['ui']['focusCardId'] is None,
             'Shift+Tab did not reach a toolbar control before search')
    call('PressUIKey', 'Delete')
    check(status()['counts']['total'] == 4, 'Delete on a toolbar control cannot delete a card')
    call('PressUIKey', 'CtrlF')
    call('PressUIKey', 'Delete')
    check(status()['counts']['total'] == 4, 'Delete in search preserves normal editing')
    call('PressUIKey', 'Down')
    wait_for(lambda value: not value['ui']['searchFocused'], 'Down did not enter cards')
    call('PressUIKey', 'Menu')
    wait_for(lambda value: value['ui']['contextOpen'], 'Keyboard context menu did not open')
    call('PressUIKey', 'Escape')
    wait_for(lambda value: value['panelOpen'] and not value['ui']['contextOpen'], 'Context Escape dismissed the overlay')
    check(True, 'native card context menu opens and Escape closes it first')
    call('PressUIKey', 'Space')
    wait_for(lambda value: value['ui']['previewOpen'] and value['ui']['previewVisible']
             and value['ui']['previewLength'] > 800, 'Space did not render full preview')
    call('PressUIKey', 'Escape')
    wait_for(lambda value: value['panelOpen'] and not value['ui']['previewOpen'], 'Escape did not return to cards')
    check(True, 'Space previews full content and Escape returns to grid first')
    before_restores = status()['restores']
    call('PressUIKey', 'Tab')
    wait_for(lambda value: value['ui']['actionFocused'], 'Tab did not reach a card action')
    call('PressUIKey', 'Enter')
    state = wait_for(lambda value: value['counts']['pinned'] == 1, 'Keyboard pin action did not pin')
    check(state['restores'] == before_restores and state['panelOpen'], 'action activation cannot also restore or dismiss')
    call('PressUIKey', 'CtrlP')
    wait_for(lambda value: value['counts']['pinned'] == 0, 'Ctrl+P did not unpin')
    check(True, 'Ctrl+P toggles the selected pin')
    stable_id = status()['ui']['selectedId']
    call('SetLayout', 'list')
    state = wait_for(lambda value: value['ui']['mode'] == 'list' and value['ui']['columns'] == 1
                     and column_count(value) == 1, 'List view did not reflow')
    check(state['ui']['selectedId'] == stable_id, 'layout toggle preserves selection')
    call('SetLayout', 'masonry')
    call('SetPanelWidth', '320')
    narrow = wait_for(lambda value: value['ui']['columns'] == 1 and column_count(value) == 1
                      and abs(value['ui']['bounds']['width'] - 320) < 2 and entry_fits(value),
                      'Narrow panel did not finish its one-column layout')
    entry = narrow['ui']['entryBounds']
    panel = narrow['ui']['bounds']
    check(entry['x'] >= panel['x'] and entry['x'] + entry['width'] <= panel['x'] + panel['width'] + 1,
          'search entry fits the narrow panel')
    call('SetPanelWidth', '1040')
    wait_for(lambda value: value['ui']['columns'] >= 3 and column_count(value) >= 3,
             'Wide panel did not add columns')
    call('SetPanelWidth', '520')
    wait_for(lambda value: value['ui']['columns'] == 2 and column_count(value) == 2,
             'Default size did not restore two columns')
    check(True, 'width preferences adapt from one to multiple columns')
    call('SetIndicator', 'false')
    check(not status()['indicatorVisible'], 'top-bar indicator can be hidden')
    call('PressShortcut')
    wait_for(lambda value: not value['panelOpen'], 'Shortcut did not dismiss with hidden icon')
    call('PressShortcut')
    wait_for(lambda value: value['panelOpen'], 'Shortcut did not work without indicator')
    call('SetIndicator', 'true')
    check(status()['indicatorVisible'], 'indicator returns without a second clipboard UI')
    screenshot_dir = project / 'docs/screenshots'
    screenshot_dir.mkdir(exist_ok=True)
    for appearance, suffix in [('prefer-dark', 'dark'), ('prefer-light', 'light')]:
        call('SetAppearance', appearance)
        wait_for(lambda value: value['ui']['opacity'] == 255 and value['ui']['appearance'] == suffix,
                 'Appearance/opening transition did not finish')
        time.sleep(0.8)
        check(call('Snapshot') == '(true,)', 'actual overlay screenshot captured in isolated ' + suffix + ' appearance')
        source = root / 'cache/clipsaic-overlay.png'
        check(source.is_file() and source.stat().st_size > 1000, 'screenshot is a nonempty image')
        shutil.copy(source, screenshot_dir / ('phase-2-' + suffix + '.png'))
    call('PressUIKey', 'Down')
    call('PressUIKey', 'Delete')
    wait_for(lambda value: value['counts']['total'] == 3, 'Delete did not remove selected card')
    check(True, 'Delete removes focused card and keeps a usable selection')
    call('PressUIKey', 'Enter')
    wait_for(lambda value: not value['panelOpen'] and value['restores'] == before_restores + 1,
             'Enter did not restore and dismiss')
    check(True, 'Enter restores selected content and dismisses overlay')
    call('ClearAll')
    fixture('0', '--hold-ms', '400')
    call('PressShortcut')
    wait_for(lambda value: value['panelOpen'], 'Single-item overlay did not open')
    call('PressUIKey', 'Down')
    call('PressUIKey', 'Delete')
    wait_for(lambda value: value['counts']['total'] == 0 and value['ui']['searchFocused'],
             'Deleting the last card did not return focus to search')
    call('PressUIKey', 'Escape')
    wait_for(lambda value: not value['panelOpen'], 'Escape could not dismiss empty history')
    check(True, 'last-item deletion leaves usable search and Escape focus')
    print('Phase 2 native overlay integration passed.', flush=True)
