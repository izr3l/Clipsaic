# SPDX-License-Identifier: GPL-3.0-or-later
"""Synthetic reliability checks in the private compositor, never the user session."""
import ast
import json
import subprocess
import time

APP_UUID = 'clipsaic-phase0@local.invalid'
QA_PATH = '/org/gnome/Shell/Extensions/ClipsaicQA'
QA_INTERFACE = 'org.gnome.Shell.Extensions.ClipsaicQA'
SHELL_PATH = '/org/gnome/Shell'
SHELL_INTERFACE = 'org.gnome.Shell.Extensions'


def run_reliability_checks(call, status, wait_for, fixture, check, root, env, project) -> dict:
    if env.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or env.get('GSETTINGS_BACKEND') != 'memory':
        raise RuntimeError('Reliability checks require the private memory-settings session')
    results = {}
    children = set()

    def qa(method):
        return call(method, interface=QA_INTERFACE, path=QA_PATH)

    def qa_state():
        return json.loads(ast.literal_eval(qa('GetState'))[0])

    def wait_qa(predicate, message, timeout=8):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                state = qa_state()
                if predicate(state):
                    return state
            except RuntimeError:
                pass
            time.sleep(0.05)
        raise AssertionError(message)

    def app_absent():
        try:
            status()
            return False
        except RuntimeError:
            return True

    def disable_app():
        call('DisableExtension', APP_UUID, interface=SHELL_INTERFACE, path=SHELL_PATH)
        state = wait_qa(lambda value: value['clipsaicState'] == 'INACTIVE'
                        and value['panelCount'] == 0 and value['modalCount'] == 0,
                        'App disable left an actor or modal grab')
        check(app_absent(), 'disable removes the private app test interface')
        return state

    def enable_app():
        call('EnableExtension', APP_UUID, interface=SHELL_INTERFACE, path=SHELL_PATH)
        state = wait_for(lambda value: value['enabled'] and value['shortcutRegistered'],
                         'App did not enable again')
        wait_qa(lambda value: value['clipsaicState'] == 'ACTIVE'
                and value['panelCount'] == 1 and value['modalCount'] == 0,
                'Re-enable duplicated a panel or modal grab')
        return state

    def open_overlay():
        if not status()['panelOpen']:
            call('PressShortcut')
        return wait_for(lambda value: value['panelOpen'] and value['ui']['opacity'] == 255 and bool(value['ui']['cardRects']),
                        'Populated overlay did not render')

    def close_overlay():
        if status()['panelOpen']:
            call('PressUIKey', 'Escape')
            wait_for(lambda value: not value['panelOpen'], 'Overlay did not dismiss')

    def seed_one():
        close_overlay()
        call('ClearAll')
        call('SeedHistory', '1')
        return wait_for(lambda value: value['counts']['total'] == 1, 'Synthetic history was not seeded')

    def start_slow():
        before = status()
        child = subprocess.Popen(['python3', str(project / 'scripts/slow-fixture-client.py')],
                                 env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        children.add(child)
        deadline = time.monotonic() + 6
        while time.monotonic() < deadline:
            if child.poll() is not None:
                output, errors = child.communicate()
                raise AssertionError('Delayed synthetic producer exited before a read began: '
                                     + output.strip() + ' ' + errors.strip())
            call('PrepareTest')
            state = status()
            if state['pending']:
                return child, before
            time.sleep(0.05)
        raise AssertionError('Delayed synthetic clipboard read did not begin')

    def finish_slow(child):
        try:
            child.communicate(timeout=8)
        except subprocess.TimeoutExpired:
            child.terminate()
            try:
                child.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.communicate(timeout=3)
            raise AssertionError('Delayed synthetic producer did not finish')
        children.discard(child)
        check(child.returncode == 0, 'delayed synthetic producer completes its bounded lifetime')

    try:
        baseline = wait_qa(lambda value: value['mode'] == 'user' and not value['locked'],
                           'QA controller is not in the normal private user mode')
        call('SetPaused', 'false')
        call('SetPersistence', 'true')
        seed_one()
        open_overlay()
        check(call('HoverPause') == '(true,)', 'private pointer can hover the pause control')
        def hover_ready(value):
            # The initial headless pointer can be held at GNOME's hot corner.
            # Repeat the absolute motion after its first event leaves the corner.
            if not value['pauseHint']['hover']:
                call('HoverPause')
            return value['ui']['tooltipVisible']
        wait_for(hover_ready, 'Hover did not reveal the fixed action tooltip', timeout=4)
        check(call('ClickOutside') == '(true,)', 'private pointer clicks outside the overlay')
        wait_for(lambda value: not value['panelOpen'] and not value['ui']['tooltipVisible'],
                 'Outside click did not dismiss overlay and tooltip')
        check(True, 'hover tooltip and outside-click dismissal use the actual input path')
        results['hover_tooltip_and_outside_click'] = True

        open_overlay()
        call('PressUIKey', 'Down')
        wait_for(lambda value: value['ui']['focusCardId'] is not None, 'Down did not focus the synthetic card')
        call('PressUIKey', 'Tab')
        wait_for(lambda value: value['ui']['actionFocused'], 'Tab did not reach the card action')
        wait_for(lambda value: value['ui']['tooltipVisible'], 'Keyboard action focus did not reveal its tooltip', timeout=4)
        call('PressUIKey', 'CtrlF')
        wait_for(lambda value: value['ui']['searchFocused'] and not value['ui']['tooltipVisible'],
                 'Tooltip remained after focus returned to search')
        check(True, 'keyboard focus reveals and then clears the fixed action tooltip')
        results['keyboard_tooltip'] = True

        ids_before = status()['ui']['resultIDs']
        call('OpenClearAll')
        wait_for(lambda value: value['ui']['confirmationOpen'], 'Clear-all confirmation did not open')
        call('PressUIKey', 'Escape')
        state = wait_for(lambda value: not value['ui']['confirmationOpen'], 'Escape did not cancel clear all')
        check(state['counts']['total'] == 1, 'cancelling clear all preserves history')
        reopened = open_overlay()
        check(reopened['ui']['resultIDs'] == ids_before, 'clear-all cancellation preserves stable history IDs')
        call('OpenClearAll')
        wait_for(lambda value: value['ui']['confirmationOpen'], 'Second clear-all confirmation did not open')
        call('PressUIKey', 'Tab')
        call('PressUIKey', 'Enter')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['ui']['confirmationOpen'],
                 'Native keyboard confirmation did not clear history')
        time.sleep(0.3)
        check(not (root / 'data/clipsaic/history.json').exists(), 'confirmed clear all removes saved history')
        results['clear_all_cancel_and_confirm'] = True

        seed_one()
        open_overlay()
        call('PressUIKey', 'Down')
        wait_for(lambda value: value['ui']['focusCardId'] is not None, 'Card focus was not restored')
        restores_before = status()['restores']
        call('PressUIKey', 'Menu')
        wait_for(lambda value: value['ui']['contextOpen'], 'Native context menu did not open')
        call('PressUIKey', 'Down')
        call('PressUIKey', 'Enter')
        state = wait_for(lambda value: value['counts']['pinned'] == 1 and not value['ui']['contextOpen'],
                         'Native context-menu Pin did not update history')
        check(state['restores'] == restores_before and state['panelOpen'],
              'context-menu Pin mutates history without restoring content')
        results['context_pin_action'] = True

        call('PressUIKey', 'Menu')
        wait_for(lambda value: value['ui']['contextOpen'], 'Context menu did not reopen for cleanup test')
        disable_app()
        state = enable_app()
        check(not state['panelOpen'] and not state['ui']['contextOpen'] and state['counts']['pinned'] == 1,
              'disable while a context menu is open releases its actors and modal grabs')
        results['context_disable_cleanup'] = True

        open_overlay()
        call('PressUIKey', 'Down')
        wait_for(lambda value: value['ui']['focusCardId'] is not None, 'Card did not receive preview focus')
        call('PressUIKey', 'Space')
        wait_for(lambda value: value['ui']['previewOpen'] and value['ui']['previewVisible'],
                 'Full preview did not open for cleanup test')
        disable_app()
        state = enable_app()
        check(not state['panelOpen'] and not state['ui']['previewOpen'] and state['counts']['total'] == 1,
              'disable while full preview is open releases its actors and modal grab')
        results['preview_disable_cleanup'] = True

        call('ClearAll')
        child, before = start_slow()
        # Observe beyond the configured 1.5 s read deadline while the producer's
        # actual transfer is intentionally delayed to 2 s. No polling duration
        # is presented as a benchmark of the deadline itself.
        time.sleep(1.6)
        state = wait_for(lambda value: not value['pending'] and value['stats']['timeouts'] > before['stats']['timeouts'],
                         'Configured read deadline did not cancel the delayed source', timeout=3)
        check(state['counts']['total'] == 0 and state['stats']['accepted'] == before['stats']['accepted'],
              'the 1.5-second deadline skips a two-second synthetic producer')
        finish_slow(child)
        state = status()
        check(state['counts']['total'] == 0 and state['stats']['accepted'] == before['stats']['accepted'],
              'timed-out source cannot capture when its delayed transfer finishes')
        results['delayed_source_timeout'] = True

        child, before = start_slow()
        call('SetPaused', 'true')
        wait_for(lambda value: value['paused'] and not value['pending'], 'Pause did not cancel the pending read')
        check(child.poll() is None, 'paused delayed producer stays alive across resume')
        call('SetPaused', 'false')
        finish_slow(child)
        state = status()
        check(not state['pending'] and state['counts']['total'] == 0
              and state['stats']['accepted'] == before['stats']['accepted'],
              'pause and resume discard a late clipboard callback without backfill')
        results['pause_pending_read'] = True

        child, before = start_slow()
        disable_app()
        state = enable_app()
        check(child.poll() is None and state['stats']['accepted'] == 0 and state['counts']['total'] == 0,
              're-enable leaves the existing delayed clipboard owner unread')
        finish_slow(child)
        state = status()
        check(not state['pending'] and state['stats']['accepted'] == 0 and state['counts']['total'] == 0,
              'late callbacks from a disabled monitor cannot mutate the new history engine')
        results['disable_pending_read'] = True

        child, before = start_slow()
        call('PressShortcut')
        wait_for(lambda value: value['panelOpen'] and value['pending'],
                 'Pending-read overlay did not open before the mode boundary')
        qa('PushLockedMode')
        wait_qa(lambda value: value['mode'] == 'unlock-dialog' and value['locked']
                and value['clipsaicState'] == 'INACTIVE' and value['panelCount'] == 0
                and value['modalCount'] == 0,
                'Locked session mode did not disable capture and remove modal UI')
        check(app_absent(), 'locked session mode removes the app capture/test interface')
        qa('PopLockedMode')
        wait_qa(lambda value: value['mode'] == 'user' and not value['locked']
                and value['clipsaicState'] == 'ACTIVE' and value['panelCount'] == 1
                and value['modalCount'] == 0,
                'Returning to user mode did not create one clean app instance')
        state = wait_for(lambda value: value['enabled'] and not value['pending'],
                         'App did not return after the native session-mode boundary')
        check(child.poll() is None and state['stats']['accepted'] == 0 and state['counts']['total'] == 0,
              'user-mode return does not backfill the still-owned delayed clipboard')
        finish_slow(child)
        state = status()
        check(not state['pending'] and state['stats']['accepted'] == 0 and state['counts']['total'] == 0,
              'late callbacks across the locked-mode boundary cannot mutate new history')
        results['native_locked_session_mode_boundary'] = True
        results['screen_lock_scope'] = 'Session-mode lifecycle only; ScreenShield authentication and logind locking were not invoked.'
        results['controller_monitor_count'] = len(baseline['monitors'])
        results['controller_scale_factor'] = baseline['scaleFactor']
        print('Phase 3 private reliability checks passed.', flush=True)
        return results
    finally:
        for child in list(children):
            if child.poll() is None:
                child.terminate()
            try:
                child.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.communicate(timeout=3)
        try:
            qa('PopLockedMode')
        except (RuntimeError, AssertionError):
            pass
        try:
            if app_absent():
                enable_app()
            call('SetPaused', 'false')
        except (RuntimeError, AssertionError):
            pass
