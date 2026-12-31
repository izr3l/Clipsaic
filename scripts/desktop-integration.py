# SPDX-License-Identifier: GPL-3.0-or-later
"""Real browser/terminal input and display QA inside the private compositor."""
import json
import math
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import time


def _require_private_session(root, env):
    parent_bus = env.get('CLIPSAIC_PHASE0_PARENT_BUS')
    current_bus = env.get('DBUS_SESSION_BUS_ADDRESS')
    if (env.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or env.get('GSETTINGS_BACKEND') != 'memory'
            or not parent_bus or not current_bus or parent_bus == current_bus):
        raise RuntimeError('Desktop QA requires the private memory-settings session')
    for name in ['XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR']:
        value = Path(env.get(name, '/')).resolve()
        if not value.is_relative_to(root.resolve()) or value == root.resolve():
            raise RuntimeError('Desktop QA requires private XDG directories')


def _stop_group(process):
    if process is None:
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=3)
    # The launcher can exit before its renderer/terminal children do.
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass


def _firefox_preferences():
    # A new profile plus an unusable local proxy keeps all external requests local.
    # Only the file fixture is needed; it has no external resource or connection APIs.
    return {
        'browser.startup.page': 0,
        'browser.startup.homepage': 'about:blank',
        'browser.startup.homepage_override.mstone': 'ignore',
        'browser.aboutwelcome.enabled': False,
        'browser.shell.checkDefaultBrowser': False,
        'browser.sessionstore.resume_from_crash': False,
        'browser.newtabpage.enabled': False,
        'browser.newtab.preload': False,
        'browser.urlbar.speculativeConnect.enabled': False,
        'network.predictor.enabled': False,
        'network.prefetch-next': False,
        'network.http.speculative-parallel-limit': 0,
        'network.dns.disablePrefetch': True,
        'network.trr.mode': 5,
        'network.proxy.type': 1,
        'network.proxy.http': '127.0.0.1',
        'network.proxy.http_port': 9,
        'network.proxy.ssl': '127.0.0.1',
        'network.proxy.ssl_port': 9,
        'network.proxy.no_proxies_on': '',
        'network.proxy.failover_direct': False,
        'network.proxy.allow_hijacking_localhost': True,
        'network.captive-portal-service.enabled': False,
        'network.connectivity-service.enabled': False,
        'toolkit.telemetry.enabled': False,
        'toolkit.telemetry.unified': False,
        'datareporting.healthreport.uploadEnabled': False,
        'datareporting.policy.dataSubmissionEnabled': False,
        'app.shield.optoutstudies.enabled': False,
        'app.normandy.enabled': False,
        'app.normandy.api_url': '',
        'extensions.update.enabled': False,
        'services.settings.server': 'http://127.0.0.1:9',
    }


def run_desktop_checks(call, status, wait_for, fixture, check, root, env, project):
    root = Path(root)
    project = Path(project)
    _require_private_session(root, env)
    firefox = shutil.which('firefox', path=env.get('PATH'))
    ptyxis = shutil.which('ptyxis', path=env.get('PATH'))
    check(bool(firefox), 'installed Firefox is available for native clipboard QA')
    check(bool(ptyxis), 'installed Ptyxis is identified for the remaining desktop pass')
    report = {'ptyxis': {'status': 'manual', 'reason': 'Its child launcher failed without the real user systemd manager in the private session.'}}
    processes = []
    profile = root / 'firefox-profile'
    profile.mkdir(mode=0o700)
    preferences = '\n'.join(f'user_pref({json.dumps(key)}, {json.dumps(value)});'
                            for key, value in _firefox_preferences().items()) + '\n'
    (profile / 'user.js').write_text(preferences)
    app_env = dict(env, MOZ_ENABLE_WAYLAND='1', MOZ_DBUS_REMOTE_DISABLE='1', GDK_BACKEND='wayland')

    def launch(arguments):
        process = subprocess.Popen(arguments, env=app_env, stdin=subprocess.DEVNULL,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   start_new_session=True)
        processes.append(process)
        return process

    def focus(index, process, description):
        def ready(_value):
            if process.poll() is not None:
                raise AssertionError(description + ' exited before its fixture was focused')
            return call('FocusExternal', str(index)) == '(true,)'
        wait_for(ready, description + ' fixture window did not become ready', timeout=25)
        time.sleep(0.3)

    def key(name):
        check(call('PressUIKey', name) == '(true,)', 'native test key delivered: ' + name)
        time.sleep(0.1)

    try:
        if status()['panelOpen']:
            call('PressShortcut')
            wait_for(lambda value: not value['panelOpen'], 'Overlay did not close before native app QA')
        call('PrepareTest')
        browser = launch([firefox, '--no-remote', '--new-instance', '--profile', str(profile),
                          '--new-window', (project / 'scripts/browser-fixture.html').resolve().as_uri()])
        focus(0, browser, 'Firefox')
        before = status()['stats']['accepted']
        key('CtrlA')
        key('CtrlC')
        wait_for(lambda value: value['latestFixtureId'] == 'text' and value['stats']['accepted'] > before,
                 'Firefox native copy was not captured')
        check(True, 'Firefox Ctrl+C captures the fixed textarea text')
        fixture('2', '--hold-ms', '400')
        wait_for(lambda value: value['latestFixtureId'] == 'url', 'URL fixture was not available for browser paste')
        check(call('RestoreFixture', '2') == '(true,)', 'URL fixture restored for Firefox paste')
        focus(0, browser, 'Firefox')
        key('CtrlA')
        key('CtrlV')
        wait_for(lambda _value: call('ExternalPastePassed', '0') == '(true,)',
                 'Firefox native paste did not pass the local comparison')
        check(True, 'Firefox Ctrl+V receives the restored fixture through the native clipboard')
        report['browser'] = {'status': 'passed'}

        sentinel = Path(env['XDG_CACHE_HOME']) / 'clipsaic-terminal-pass'
        sentinel.unlink(missing_ok=True)
        terminal = launch(['python3', str(project / 'scripts/vte-fixture.py')])
        focus(1, terminal, 'VTE terminal')
        ready = Path(env['XDG_CACHE_HOME']) / 'clipsaic-terminal-ready'
        wait_for(lambda _value: ready.is_file(), 'VTE fixture child did not finish writing its initial text')
        time.sleep(0.5)
        before = status()['stats']['accepted']
        key('CtrlShiftA')
        key('CtrlShiftC')
        terminal_state = wait_for(lambda value: value['terminalSelectionMatches']
                 and value['stats']['accepted'] > before, 'VTE native multiline copy was not captured')
        check(True, 'VTE native copy preserves the fixed multiline terminal selection')
        check(call('RestoreFixture', '0') == '(true,)', 'Text fixture restored for VTE paste')
        focus(1, terminal, 'VTE terminal')
        key('CtrlShiftV')
        key('Enter')

        def terminal_passed(_value):
            try:
                info = sentinel.lstat()
                return stat.S_ISREG(info.st_mode) and info.st_size == 5 and sentinel.read_bytes() == b'PASS\n'
            except FileNotFoundError:
                return False
        wait_for(terminal_passed, 'VTE native paste did not pass the private comparison')
        check(True, 'VTE native paste supplies the restored text to its fixture process')
        report['terminal'] = {'status': 'passed', 'implementation': 'GTK4 VTE 3.91 terminal with a real PTY and fixed Python child',
                              'leadingNewlinesInNativeSelection': terminal_state['terminalLeadingNewlines'],
                              'trailingNewlinesInNativeSelection': terminal_state['terminalTrailingNewlines']}
    except Exception:
        try:
            # This path is guarded above and contains only this runner's fixed
            # fixtures, never the real desktop's history or clipboard.
            if call('SnapshotExternal', '1') == '(true,)':
                shutil.copy(root / 'cache/clipsaic-overlay.png', '/tmp/clipsaic-phase3-terminal.png')
        except (RuntimeError, OSError):
            pass
        raise
    finally:
        for process in reversed(processes):
            _stop_group(process)
        shutil.rmtree(profile)

    display_result = subprocess.run(['gjs', '-m', str(project / 'scripts/configure-test-display.js')],
                                    env=env, text=True, capture_output=True, timeout=15)
    check(display_result.returncode == 0, 'private DisplayConfig query completed')
    try:
        display = json.loads(display_result.stdout)
    except (ValueError, TypeError):
        raise AssertionError('Private display helper returned invalid capability data') from None
    report['display'] = display
    unsupported = {'scale-2-not-supported', 'scale-1-not-supported', 'global-scale-required',
                   'unsupported-layout-mode', 'unsupported-logical-topology'}
    if display.get('applied'):
        wait_for(lambda value: len(value.get('monitors', [])) == 2 and
                 any(abs(monitor.get('scaleFactor', 0) - 2) < 0.01 for monitor in value['monitors']),
                 'Scale 2 was not observed by the private Shell')
        report['hidpi'] = {'status': 'passed', 'reason': 'scale-2-observed'}
        check(True, 'private Shell exposes a real scale-2 virtual monitor')
    else:
        reason = display.get('reason')
        check(reason in unsupported, 'display result is an explicit unsupported capability')
        report['hidpi'] = {'status': 'unsupported', 'reason': reason}
        print('SKIP mixed-scale HiDPI: ' + reason, flush=True)

    call('PrepareTest')
    wait_for(lambda value: len(value.get('monitors', [])) == 2,
             'Two virtual monitors were not exposed by the private Shell')
    call('SetPanelWidth', '520')
    for index in [0, 1]:
        if status()['panelOpen']:
            call('PressShortcut')
            wait_for(lambda value: not value['panelOpen'], 'Overlay did not close between monitors')
        check(call('MoveToMonitor', str(index)) == '(true,)', 'pointer moved to virtual monitor ' + str(index))
        check(call('PressShortcut') == '(true,)', 'shortcut delivered on virtual monitor ' + str(index))

        def panel_fits(value):
            if not value['panelOpen'] or value['ui']['opacity'] != 255 or len(value.get('monitors', [])) != 2:
                return False
            bounds = value['ui']['bounds']
            monitor = value['monitors'][index]
            if not all(isinstance(bounds.get(name), (int, float)) and math.isfinite(bounds[name])
                       for name in ['x', 'y', 'width', 'height']):
                return False
            return (bounds['width'] > 0 and bounds['height'] > 0
                    and bounds['x'] >= monitor['x'] - 1 and bounds['y'] >= monitor['y'] - 1
                    and bounds['x'] + bounds['width'] <= monitor['x'] + monitor['width'] + 1
                    and bounds['y'] + bounds['height'] <= monitor['y'] + monitor['height'] + 1)
        wait_for(panel_fits, 'Native overlay bounds did not fit virtual monitor ' + str(index))
        check(True, 'native overlay fits virtual monitor ' + str(index))
        check(call('Snapshot') == '(true,)', 'synthetic display screenshot captured on monitor ' + str(index))
        screenshot = project / 'docs/screenshots' / f'phase-3-monitor-{index}.png'
        shutil.copy(root / 'cache/clipsaic-overlay.png', screenshot)
    call('PressShortcut')
    wait_for(lambda value: not value['panelOpen'], 'Overlay did not close after monitor checks')
    report['multiMonitor'] = {'status': 'passed', 'count': 2}
    return report
