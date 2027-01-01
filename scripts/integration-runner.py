#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Real Shell/Wayland integration, isolated from the user's bus and clipboard."""
import ast
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import select
import shutil
import subprocess
import tempfile
import time
import zipfile
from importlib.util import spec_from_file_location, module_from_spec

PROJECT = Path(__file__).resolve().parent.parent
UUID = 'clipsaic-phase0@local.invalid'
CONTROLLER_UUID = 'clipsaic-qa-controller@local.invalid'
PATH = '/org/gnome/Shell/Extensions/ClipsaicPhase0'
INTERFACE = 'org.gnome.Shell.Extensions.ClipsaicPhase0'


def main():
    # This runner must have a NEW bus created by our launcher, never the desktop bus.
    parent_bus = os.environ.get('CLIPSAIC_PHASE0_PARENT_BUS')
    if parent_bus is None or os.environ.get('DBUS_SESSION_BUS_ADDRESS', parent_bus) == parent_bus:
        raise RuntimeError('Use scripts/test-integration.sh (requires a private dbus-run-session).')
    phase3 = os.environ.get('CLIPSAIC_PHASE3') == '1'
    phase4 = os.environ.get('CLIPSAIC_PHASE4') == '1'
    release_smoke = os.environ.get('CLIPSAIC_RELEASE_SMOKE') == '1'
    with tempfile.TemporaryDirectory(prefix='clipsaic-qa-') as directory:
        root = Path(directory)
        env = os.environ.copy()
        for name, child in [('XDG_DATA_HOME', 'data'), ('XDG_CONFIG_HOME', 'config'),
                            ('XDG_CACHE_HOME', 'cache'), ('XDG_RUNTIME_DIR', 'runtime'),
                            ('GSETTINGS_SCHEMA_DIR', 'schemas')]:
            folder = root / child
            folder.mkdir(mode=0o700)
            env[name] = str(folder)
        env.update(GSETTINGS_BACKEND='memory', CLIPSAIC_PHASE0_ISOLATED='1',
                   WAYLAND_DISPLAY='clipsaic-test', XDG_SESSION_TYPE='wayland',
                   XDG_CURRENT_DESKTOP='GNOME', LIBGL_ALWAYS_SOFTWARE='1',
                   GNOME_SHELL_SESSION_MODE='user', GTK_A11Y='none')
        env.pop('DISPLAY', None)
        env.pop('GNOME_SETUP_DISPLAY', None)
        extension_dir = root / 'data/gnome-shell/extensions' / UUID
        extension_dir.mkdir(parents=True)
        with zipfile.ZipFile(PROJECT / f'dist/{UUID}.shell-extension.zip') as archive:
            archive.extractall(extension_dir)
        if not release_smoke:
            shutil.copy(extension_dir / 'extension.js', extension_dir / 'application.js')
            shutil.copy(PROJECT / 'tests/gnome-test-driver.js', extension_dir / 'qa-driver.js')
            shutil.copy(PROJECT / 'src/core/fixtures.js', extension_dir / 'src/core/fixtures.js')
            (extension_dir / 'extension.js').write_text("export {default} from './qa-driver.js';\n")
        enabled = [UUID]
        if phase3:
            controller_dir = root / 'data/gnome-shell/extensions' / CONTROLLER_UUID
            shutil.copytree(PROJECT / 'tests/shell-harness', controller_dir)
            enabled.insert(0, CONTROLLER_UUID)
        # Extension.getSettings() prefers the package's own schema source.
        if not release_smoke:
            (extension_dir / 'schemas/99-clipsaic-test.gschema.override').write_text(
                '[org.gnome.shell.extensions.clipsaic.dev]\ntest-interface-enabled=true\n')
        subprocess.run(['glib-compile-schemas', '--strict', str(extension_dir / 'schemas')], check=True, env=env)
        schema_dir = root / 'schemas'
        shutil.copy('/usr/share/glib-2.0/schemas/org.gnome.shell.gschema.xml', schema_dir)
        shutil.copy(PROJECT / 'schemas/org.gnome.shell.extensions.clipsaic.dev.gschema.xml', schema_dir)
        (schema_dir / '99-clipsaic-test.gschema.override').write_text(
            f"[org.gnome.shell]\nenabled-extensions={enabled!r}\nwelcome-dialog-last-shown-version='51.2'\n"
            + ('' if release_smoke else '[org.gnome.shell.extensions.clipsaic.dev]\ntest-interface-enabled=true\n'))
        subprocess.run(['glib-compile-schemas', '--strict', str(schema_dir)], check=True, env=env)
        log_path = root / 'shell.log'
        with log_path.open('w+') as log:
            shell_args = [
                'gnome-shell', '--headless', '--virtual-monitor=1280x800',
                '--wayland-display=clipsaic-test', '--no-x11',
            ]
            if phase3:
                shell_args.append('--virtual-monitor=2560x1440')
            shell = subprocess.Popen(shell_args, env=env, stdout=log, stderr=subprocess.STDOUT)

            def call(method, *args, interface=INTERFACE, path=PATH):
                result = subprocess.run([
                    'gdbus', 'call', '--session', '--dest', 'org.gnome.Shell',
                    '--object-path', path, '--method', f'{interface}.{method}', *args,
                ], env=env, text=True, capture_output=True, timeout=5)
                if result.returncode:
                    raise RuntimeError(f'D-Bus method unavailable: {method}')
                return result.stdout.strip()

            def status():
                return json.loads(ast.literal_eval(call('GetStatus'))[0])

            def wait_for(predicate, message, timeout=10):
                deadline = time.monotonic() + timeout
                while time.monotonic() < deadline:
                    if shell.poll() is not None:
                        raise RuntimeError('Isolated Shell exited before verification')
                    try:
                        value = status()
                        if predicate(value):
                            return value
                    except RuntimeError:
                        pass
                    time.sleep(0.1)
                raise AssertionError(message)

            def fixture(*args):
                client = subprocess.Popen([
                    'gjs', '-m', str(PROJECT / 'scripts/fixture-client.js'), *args,
                ], env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    deadline = time.monotonic() + 12
                    while client.poll() is None and time.monotonic() < deadline:
                        # No launcher token exists for these independent clients.
                        # Explicitly focus only fixed synthetic windows in this test Shell.
                        call('PrepareTest')
                        time.sleep(0.1)
                    output, errors = client.communicate(timeout=1)
                    if client.returncode:
                        raise AssertionError(f'Fixture client failed: {output.strip()} {errors.strip()}')
                finally:
                    if client.poll() is None:
                        client.terminate()
                        client.wait(timeout=3)

            def check(condition, message):
                if not condition:
                    raise AssertionError(message)
                print(f'PASS {message}', flush=True)

            def ui_checks():
                ui_spec = spec_from_file_location('clipsaic_ui_integration', PROJECT / 'scripts/ui-integration.py')
                ui_module = module_from_spec(ui_spec)
                ui_spec.loader.exec_module(ui_module)
                ui_module.run_ui_checks(call, status, wait_for, fixture, check, root, env, PROJECT)
                check(call('GetExtensionErrors', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell') == '(@as [],)',
                      'overlay and engine leave no Shell extension errors')
                log.flush()
                log.seek(0)
                private_log = log.read()
                log.seek(0, os.SEEK_END)
                check(all(f'/{UUID}/{name}' not in private_log for name in ['src/', 'extension.js:', 'application.js:', 'qa-driver.js:']),
                      'private Shell log has no Clipsaic runtime exception stack')

            def phase3_checks():
                report = {'recordedAtUTC': datetime.now(timezone.utc).isoformat(timespec='seconds')}
                sections = ['desktop', 'profile'] if os.environ.get('CLIPSAIC_DESKTOP_ONLY') == '1' else ['reliability', 'desktop', 'profile']
                for name in sections:
                    spec = spec_from_file_location(f'clipsaic_{name}_integration', PROJECT / f'scripts/{name}-integration.py')
                    module = module_from_spec(spec)
                    spec.loader.exec_module(module)
                    arguments = [call, status, wait_for]
                    if name != 'profile':
                        arguments.append(fixture)
                    arguments.extend([check, root, env, PROJECT])
                    if name == 'profile':
                        arguments.append(shell)
                    report[name] = getattr(module, f'run_{name}_checks')(*arguments)
                check(call('GetExtensionErrors', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell') == '(@as [],)',
                      'Phase 3 leaves no extension lifecycle errors')
                log.flush()
                log.seek(0)
                private_log = log.read()
                log.seek(0, os.SEEK_END)
                check(all(f'/{UUID}/{name}' not in private_log for name in
                          ['src/', 'extension.js:', 'application.js:', 'qa-driver.js:']),
                      'Phase 3 leaves no Clipsaic runtime exception stack')
                (PROJECT / 'docs/phase-3-results.json').write_text(json.dumps(report, indent=2) + '\n')
                print('Phase 3 isolated desktop checks passed.', flush=True)

            def phase4_checks():
                if os.environ.get('CLIPSAIC_PHASE4_ONLY') == '1':
                    preferences_env = dict(env, GI_TYPELIB_PATH='/usr/lib64/gnome-shell/girepository-1.0')
                    subprocess.run(['gjs', '-m', str(PROJECT / 'scripts/test-preferences.js')],
                                   env=preferences_env, check=True, timeout=25)
                    shutil.copy(root / 'cache/clipsaic-overlay.png', PROJECT / 'docs/screenshots/phase-4-preferences.png')
                spec = spec_from_file_location('clipsaic_expiration_integration', PROJECT / 'scripts/expiration-integration.py')
                module = module_from_spec(spec)
                spec.loader.exec_module(module)
                results = module.run_expiration_checks(call, status, wait_for, fixture, check, root, env, PROJECT)
                check(call('GetExtensionErrors', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell') == '(@as [],)',
                      'expiration leaves no extension lifecycle errors')
                log.flush()
                log.seek(0)
                private_log = log.read()
                log.seek(0, os.SEEK_END)
                check(all(f'/{UUID}/{name}' not in private_log for name in
                          ['src/', 'extension.js:', 'application.js:', 'qa-driver.js:']),
                      'expiration leaves no Clipsaic runtime exception stack')
                report = {'recordedAtUTC': datetime.now(timezone.utc).isoformat(timespec='seconds'),
                          'metadata': json.loads((PROJECT / 'metadata.json').read_text()),
                          'engineAndUIIncluded': os.environ.get('CLIPSAIC_PHASE4_ONLY') != '1',
                          'expiration': results}
                (PROJECT / 'docs/phase-4-results.json').write_text(json.dumps(report, indent=2) + '\n')

            def release_checks():
                qa_path = '/org/gnome/Shell/Extensions/ClipsaicQA'
                qa_interface = 'org.gnome.Shell.Extensions.ClipsaicQA'
                def qa(method):
                    return call(method, interface=qa_interface, path=qa_path)
                def wait_qa(predicate, message):
                    deadline = time.monotonic() + 25
                    while time.monotonic() < deadline:
                        try:
                            value = json.loads(ast.literal_eval(qa('GetState'))[0])
                            if predicate(value):
                                return value
                        except RuntimeError:
                            pass
                        time.sleep(0.1)
                    raise AssertionError(message)
                wait_qa(lambda value: value['clipsaicState'] == 'ACTIVE' and value['panelCount'] == 1 and not value['startingUp'],
                        'Pristine release did not enable')
                qa('PressEscape')
                wait_qa(lambda value: value['modalCount'] == 0 and value['actionMode'] == 1, 'Overview did not close for release smoke')
                for _ in range(3):
                    check(qa('PressShortcut') == '(true,)', 'independent keyboard sends release shortcut')
                    wait_qa(lambda value: value['visiblePanelCount'] == 1 and value['modalCount'] == 1,
                            'Pristine release overlay did not open')
                    qa('PressEscape')
                    wait_qa(lambda value: value['visiblePanelCount'] == 0 and value['modalCount'] == 0,
                            'Pristine release overlay did not close cleanly')
                try:
                    status()
                except RuntimeError:
                    check(True, 'pristine production package exposes no diagnostic D-Bus interface')
                else:
                    raise AssertionError('Production diagnostics were exported')
                check(call('GetExtensionErrors', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell') == '(@as [],)',
                      'pristine release reports no lifecycle errors')
                log.flush()
                log.seek(0)
                private_log = log.read()
                log.seek(0, os.SEEK_END)
                check(f'/{UUID}/src/' not in private_log and f'/{UUID}/extension.js:' not in private_log,
                      'pristine release leaves no runtime exception stack')
                report = {'recordedAtUTC': datetime.now(timezone.utc).isoformat(timespec='seconds'),
                          'pristinePackage': True, 'shortcutOpenEscapeCloseCycles': 3,
                          'diagnosticInterfaceAbsent': True, 'extensionErrors': []}
                report['metadata'] = json.loads((PROJECT / 'metadata.json').read_text())
                phase = 3 if report['metadata']['version'] == 4 else 4
                (PROJECT / f'docs/phase-{phase}-release-smoke.json').write_text(json.dumps(report, indent=2) + '\n')
                print('Pristine release smoke passed.', flush=True)

            try:
                if release_smoke:
                    release_checks()
                    return
                state = wait_for(lambda value: value['enabled'] and not value['startingUp'],
                                 'Extension did not enable after Shell startup', timeout=20)
                check(state['shortcutRegistered'], 'Super+Shift+V registered')
                call('PrepareTest')
                wait_for(lambda value: value['actionMode'] == 1, 'Shell did not leave Overview')
                check(call('PressShortcut') == '(true,)', 'test chord delivered')
                wait_for(lambda value: value['panelOpen'], 'Panel did not open')
                call('PressShortcut')
                wait_for(lambda value: not value['panelOpen'], 'Panel did not close')
                check(True, 'Super+Shift+V opens and closes the native overlay')
                if os.environ.get('CLIPSAIC_UI_ONLY') == '1':
                    ui_checks()
                    return
                if os.environ.get('CLIPSAIC_PHASE3_ONLY') == '1':
                    phase3_checks()
                    return
                if os.environ.get('CLIPSAIC_PHASE4_ONLY') == '1':
                    phase4_checks()
                    return
                for index, fixture_id in [('0', 'text'), ('1', 'multiline'), ('2', 'url')]:
                    fixture(index, '--hold-ms', '400')
                    wait_for(lambda value: value['latestFixtureId'] == fixture_id,
                             f'{fixture_id} was not captured')
                check(True, 'plain text, exact whitespace and URL captured from GTK4 clients')
                before = status()
                result = subprocess.run([
                    'gjs', '-m', str(PROJECT / 'scripts/fixture-client-gtk3.js'), '1',
                ], env=env, text=True, capture_output=True, timeout=8)
                check(result.returncode == 0, 'GTK3 fixture client completed')
                after = wait_for(lambda value: value['latestFixtureId'] == 'multiline', 'GTK3 fixture not captured')
                check(after['stats']['accepted'] > before['stats']['accepted'], 'clipboard captured from a second toolkit (GTK3)')
                check(after['counts']['total'] == 3, 'recopy deduplicates history across toolkit clients')
                fixture('3', '--hold-ms', '400')
                after = wait_for(lambda value: value['latestFixtureId'] == 'note', 'Additional history fixture not captured')
                check(after['counts']['total'] == 4, 'non-Phase-0 text enters the history engine')
                before = after
                fixture('7', '--hold-ms', '400')
                fixture('8', '--hold-ms', '400')
                after = status()
                check(after['stats']['filteredSkipped'] >= before['stats']['filteredSkipped'] + 2
                      and after['counts']['total'] == before['counts']['total'],
                      'suspected-secret and whitespace fixtures do not enter history')
                before = status()
                fixture('0', '--primary', '--hold-ms', '400')
                after = status()
                check(after['stats']['accepted'] == before['stats']['accepted']
                      and after['stats']['primaryIgnored'] > before['stats']['primaryIgnored'],
                      'PRIMARY selection does not capture')
                before = after
                fixture('0', '--sensitive', '--hold-ms', '400')
                after = status()
                check(after['stats']['sensitiveSkipped'] > before['stats']['sensitiveSkipped']
                      and after['stats']['accepted'] == before['stats']['accepted'],
                      'sensitivity marker visible and skipped before text read')
                before = after
                fixture('0', '--large', '--hold-ms', '400')
                after = status()
                check(after['stats']['oversizedSkipped'] > before['stats']['oversizedSkipped'], 'capture larger than 64 KiB skipped')
                call('SetPaused', 'true')
                before = status()
                producer = subprocess.Popen([
                    'gjs', '-m', str(PROJECT / 'scripts/fixture-client.js'), '0', '--hold-ms', '2500',
                ], env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    deadline = time.monotonic() + 5
                    ready = []
                    while not ready and time.monotonic() < deadline:
                        call('PrepareTest')
                        ready, _, _ = select.select([producer.stdout], [], [], 0.1)
                    check(bool(ready) and producer.stdout.readline().strip() == 'READY fixture ownership',
                          'paused fixture owns the clipboard before resume')
                    check(producer.poll() is None, 'paused producer stays alive across resume')
                    call('SetPaused', 'false')
                    time.sleep(0.3)
                    after = status()
                    check(after['stats']['accepted'] == before['stats']['accepted'], 'pause and resume do not backfill')
                    output, errors = producer.communicate(timeout=7)
                    check(producer.returncode == 0, 'paused fixture producer completed')
                finally:
                    if producer.poll() is None:
                        producer.terminate()
                        producer.wait(timeout=3)
                call('RestoreFixture', '1')
                fixture('--expect', '1')
                check(True, 'native clipboard restoration is readable by GTK4')
                time.sleep(0.2)
                before = status()
                time.sleep(0.3)
                check(status()['stats']['accepted'] == before['stats']['accepted'], 'restoration causes no repeating capture loop')

                check(call('PinFixture', '0') == '(true,)', 'history entry can be pinned')
                pinned_before = next(item for item in status()['fixtureOrder'] if item['fixtureId'] == 'text')
                fixture('0', '--hold-ms', '400')
                state = wait_for(lambda value: value['latestFixtureId'] == 'text', 'Pinned fixture was not recopied')
                pinned_after = next(item for item in state['fixtureOrder'] if item['fixtureId'] == 'text')
                check(pinned_after['id'] == pinned_before['id'] and pinned_after['pinned']
                      and state['counts']['pinned'] == 1 and state['counts']['recent'] == 3
                      and state['counts']['total'] == 4,
                      'pinned recopy retains its stable ID without a recent duplicate')
                for index, fixture_id in [('4', 'four'), ('5', 'five'), ('6', 'six')]:
                    fixture(index, '--hold-ms', '400')
                    wait_for(lambda value: value['latestFixtureId'] == fixture_id,
                             'Additional pin-limit fixture was not captured')
                for index in ['1', '2', '3', '4']:
                    check(call('PinFixture', index) == '(true,)', 'additional history entry can be pinned')
                before = status()
                check(before['counts']['pinned'] == 5, 'five independent history entries remain pinned')
                check(call('PinFixture', '5') == '(false,)', 'sixth pin is declined')
                check(status()['fixtureOrder'] == before['fixtureOrder'], 'sixth pin does not replace existing pins')
                check(call('UnpinFixture', '4') == '(true,)', 'pinned entry returns to recent history')
                check(status()['counts']['pinned'] == 4, 'unpin preserves the other four pins')
                check(call('DeleteFixture', '6') == '(true,)', 'individual recent entry can be deleted')
                check(not any(item['fixtureId'] == 'six' for item in status()['fixtureOrder']),
                      'deleted entry is absent from history')
                call('ClearRecent')
                state = wait_for(lambda value: value['counts']['pinned'] == 4 and value['counts']['recent'] == 0,
                                 'Clear recent did not preserve four pins')
                check(state['counts']['total'] == 4, 'clear recent preserves pinned history only')
                expected_pins = state['fixtureOrder']
                call('TogglePanel')
                wait_for(lambda value: value['panelOpen'], 'Populated history panel did not open')
                call('TogglePanel')
                wait_for(lambda value: not value['panelOpen'], 'Populated history panel did not close')
                check(True, 'populated history panel opens and closes')

                history_file = root / 'data/clipsaic/history.json'
                wait_for(lambda value: value['lastSaveSucceeded'] and value['storageStatus'] == 'loaded'
                         and history_file.is_file(), 'History was not persisted')
                saved = json.loads(history_file.read_text())
                check(saved['schemaVersion'] == 1 and len(saved['items']) == 4
                      and all(item['pinned'] for item in saved['items'])
                      and [item['id'] for item in saved['items']] == [item['id'] for item in expected_pins],
                      'versioned history persists the four pinned stable IDs')
                check(history_file.stat().st_mode & 0o777 == 0o600
                      and history_file.parent.stat().st_mode & 0o777 == 0o700,
                      'history file is private (0600 file, 0700 directory)')
                before_binding = subprocess.run([
                    'gsettings', 'get', 'org.gnome.shell.keybindings', 'toggle-message-tray',
                ], env=env, text=True, capture_output=True, check=True).stdout.strip()
                for _ in range(3):
                    call('DisableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                    # Unexporting the diagnostic interface demonstrates disable cleanup.
                    try:
                        status()
                        raise AssertionError('Diagnostic interface leaked after disable')
                    except RuntimeError:
                        pass
                    call('EnableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                    state = wait_for(lambda value: value['shortcutRegistered'], 'Shortcut did not register on re-enable')
                    check(state['latestFixtureId'] is None and state['stats']['accepted'] == 0,
                          're-enable does not backfill')
                    check(state['fixtureOrder'] == expected_pins and state['counts']['pinned'] == 4
                          and state['counts']['recent'] == 0,
                          'pinned history and stable IDs survive disable/re-enable')
                    fixture('0', '--hold-ms', '400')
                    state = wait_for(lambda value: value['latestFixtureId'] == 'text', 'Capture did not resume after re-enable')
                    check(state['stats']['accepted'] == 1 and state['fixtureOrder'] == expected_pins,
                          'one capture handler after re-enable without pinned duplication')
                after_binding = subprocess.run([
                    'gsettings', 'get', 'org.gnome.shell.keybindings', 'toggle-message-tray',
                ], env=env, text=True, capture_output=True, check=True).stdout.strip()
                check(before_binding == after_binding and '<Super>v' in before_binding,
                      'three disable/re-enable cycles; Super+V unchanged')

                call('DisableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                shell.terminate()
                shell.wait(timeout=5)
                shell = subprocess.Popen(shell.args, env=env, stdout=log, stderr=subprocess.STDOUT)
                state = wait_for(lambda value: value['enabled'] and not value['startingUp'],
                                 'Extension failed after complete Shell process restart', timeout=20)
                check(state['fixtureOrder'] == expected_pins,
                      'history and stable IDs survive a complete Shell process restart')

                call('SetPersistence', 'false')
                state = wait_for(lambda value: value['counts']['pinned'] == 4 and not history_file.exists(),
                                 'Session-only mode did not remove persisted history')
                check(state['counts']['total'] == 4, 'session-only mode keeps current pins in memory and removes disk history')
                call('DisableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                call('EnableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                state = wait_for(lambda value: value['shortcutRegistered'], 'Session-only re-enable failed')
                check(state['counts']['total'] == 0 and not history_file.exists(),
                      'session-only history is discarded on disable/re-enable')
                call('SetPersistence', 'true')
                fixture('0', '--hold-ms', '400')
                wait_for(lambda value: value['counts']['total'] == 1 and history_file.is_file(),
                         'Persistence did not resume')
                call('ClearAll')
                time.sleep(0.3)
                check(status()['counts']['total'] == 0 and not history_file.exists(),
                      'clear all removes memory and disk history without a delayed rewrite')
                future_document = '{"schemaVersion":999,"items":[]}'
                history_file.write_text(future_document)
                call('DisableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                call('EnableExtension', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell')
                wait_for(lambda value: value['storageStatus'] == 'unsupported', 'Future schema was not protected')
                fixture('1', '--hold-ms', '400')
                check(status()['counts']['total'] == 1 and not status()['lastSaveSucceeded']
                      and history_file.read_text() == future_document,
                      'future schema remains intact while new captures stay in memory')
                call('ClearAll')
                fixture('0', '--hold-ms', '400')
                check(history_file.is_file() and status()['lastSaveSucceeded'],
                      'explicit reset recovers persistence after a protected schema')
                call('ClearAll')
                check(call('GetExtensionErrors', UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell') == '(@as [],)',
                      'extension reports no Shell lifecycle errors')
                ui_checks()
                if phase3:
                    phase3_checks()
                if phase4:
                    phase4_checks()
                print('Isolated GNOME Wayland integration passed.', flush=True)
            except Exception:
                # Only the isolated Shell saw synthetic clipboard input.
                log.flush()
                log.seek(0)
                print('Isolated Shell diagnostic log (last 60 lines):', flush=True)
                print('\n'.join(log.read().splitlines()[-60:]), flush=True)
                try:
                    print(json.dumps(status()), flush=True)
                except RuntimeError:
                    pass
                for method in ['GetExtensionInfo', 'GetExtensionErrors']:
                    try:
                        print(call(method, UUID, interface='org.gnome.Shell.Extensions', path='/org/gnome/Shell'), flush=True)
                    except RuntimeError:
                        pass
                raise
            finally:
                shell.terminate()
                try:
                    shell.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    shell.kill()
                    shell.wait()


if __name__ == '__main__':
    main()
