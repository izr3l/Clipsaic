# SPDX-License-Identifier: GPL-3.0-or-later
"""Optional-expiration assertions in the caller's private synthetic-data session."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import time

UUID = 'clipsaic-phase0@local.invalid'
SHELL_INTERFACE = 'org.gnome.Shell.Extensions'
SHELL_PATH = '/org/gnome/Shell'


def run_expiration_checks(call, status, wait_for, fixture, check, root, env, project):
    root = Path(root).resolve()
    if (env.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or env.get('GSETTINGS_BACKEND') != 'memory'
            or env.get('DBUS_SESSION_BUS_ADDRESS') == env.get('CLIPSAIC_PHASE0_PARENT_BUS')
            or not Path(env['XDG_DATA_HOME']).resolve().is_relative_to(root)):
        raise RuntimeError('Expiration QA requires the private test session')
    history_file = root / 'data/clipsaic/history.json'
    results = {}

    def close():
        if status()['panelOpen']:
            # Earlier assertions guarantee no pending native confirmation.
            if status()['ui']['contextOpen'] or status()['ui']['previewOpen']:
                call('PressUIKey', 'Escape')
            call('PressUIKey', 'Escape')
            wait_for(lambda value: not value['panelOpen'], 'Overlay did not close')

    def seed(index):
        close()
        call('SetExpiration', '0')
        check(call('SeedExpiration', str(index)) == '(true,)', 'fixed expiration case seeded: ' + str(index))
        return status()

    def open_card():
        call('PressShortcut')
        wait_for(lambda value: value['panelOpen'] and value['ui']['opacity'] == 255
                 and bool(value['ui']['cardRects']), 'Expiration test card did not render')
        call('PressUIKey', 'Down')
        return wait_for(lambda value: value['ui']['focusCardId'] is not None, 'Expiration card did not receive focus')

    def disable():
        close()
        call('DisableExtension', UUID, interface=SHELL_INTERFACE, path=SHELL_PATH)
        try:
            status()
        except RuntimeError:
            return
        raise AssertionError('Application interface remained after disable')

    def enable():
        call('EnableExtension', UUID, interface=SHELL_INTERFACE, path=SHELL_PATH)
        return wait_for(lambda value: value['enabled'] and value['shortcutRegistered'], 'Expiration re-enable failed')

    def saved_ids():
        return [item['id'] for item in json.loads(history_file.read_text())['items']]

    try:
        call('SetPaused', 'false')
        call('SetPersistence', 'true')
        initial = seed(0)
        check(not initial['expiryScheduled'] and initial['counts']['total'] == 3,
              'expiration off preserves old recent items and schedules no age timer')
        old_pin = next(item for item in initial['fixtureOrder'] if item['fixtureId'] == 'multiline')
        fresh = next(item for item in initial['fixtureOrder'] if item['fixtureId'] == 'url')
        call('SetExpiration', '3600')
        state = wait_for(lambda value: value['counts']['total'] == 2 and value['counts']['pinned'] == 1,
                         'One-hour expiry did not remove only the overdue recent item')
        expected = [old_pin['id'], fresh['id']]
        check([item['id'] for item in state['fixtureOrder']] == expected and state['expiryScheduled'],
              'old pin and fresh recent keep their stable IDs after expiry')
        wait_for(lambda value: value['lastSaveSucceeded'] and saved_ids() == expected,
                 'Expired item remained in the saved snapshot')
        check(True, 'expired recent data is removed from the atomic private snapshot')
        call('UnpinFixture', '1')
        state = wait_for(lambda value: value['counts']['pinned'] == 0 and value['counts']['total'] == 1,
                         'Unpin did not expire the old item')
        check(state['fixtureOrder'][0]['id'] == fresh['id'], 'unpinning an overdue pin preserves the fresh recent item')
        results['pins_persistence_and_unpin'] = True

        seed(1)
        open_card()
        call('PressUIKey', 'Space')
        wait_for(lambda value: value['ui']['previewOpen'] and value['ui']['previewVisible'], 'Preview did not open')
        restores = status()['restores']
        call('SetExpiration', '3600')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['ui']['previewOpen']
                 and value['ui']['previewLength'] == 0 and value['ui']['searchFocused'],
                 'Expiry retained preview content or lost empty-state focus')
        check(call('RestoreFixture', '0') == '(false,)' and status()['restores'] == restores,
              'expired preview is destroyed and cannot restore stale text')
        results['preview_and_stale_restore'] = True

        seed(1)
        open_card()
        call('PressUIKey', 'Menu')
        wait_for(lambda value: value['ui']['contextOpen'], 'Context menu did not open')
        call('SetExpiration', '3600')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['ui']['contextOpen']
                 and value['ui']['searchFocused'] and value['modalCount'] == 1,
                 'Last-item expiry did not dismiss context and return focus to search')
        check(True, 'last-item context expiry releases its popup grab and restores search focus')
        results['context_focus_cleanup'] = True

        seed(1)
        call('PressShortcut')
        wait_for(lambda value: value['panelOpen'], 'Search expiration overlay did not open')
        call('SearchTest', '3')
        wait_for(lambda value: value['ui']['searchActive'] and len(value['ui']['resultIDs']) == 1,
                 'Search fixture did not match')
        call('SetExpiration', '3600')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['ui']['resultIDs']
                 and value['ui']['searchFocused'] and value['ui']['searchActive'],
                 'Expiry did not preserve active search editing')
        check(True, 'automatic removal preserves the current search and its editing focus')
        results['search_focus'] = True

        seed(3)
        call('SetPersistence', 'false')
        call('SetPaused', 'true')
        call('SetExpiration', '2')
        check(status()['expiryScheduled'], 'enabled expiration schedules a native GLib deadline')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['expiryScheduled'],
                 'Paused session-only history did not expire at its deadline', timeout=8)
        check(status()['paused'] and not history_file.exists(), 'expiration continues while capture is paused in session-only mode')
        call('SetPaused', 'false')
        call('SetPersistence', 'true')
        results['real_timer_paused_session_only'] = True

        seed(3)
        call('SetExpiration', '8')
        original_id = status()['fixtureOrder'][0]['id']
        time.sleep(4)
        fixture('0', '--hold-ms', '400')
        state = wait_for(lambda value: value['latestFixtureId'] == 'text', 'Recopy fixture did not enter the existing record')
        check(state['fixtureOrder'][0]['id'] == original_id, 'native recopy refreshes the existing stable record')
        time.sleep(3.8)
        check(status()['counts']['total'] == 1, 'recopied item survives its original eight-second deadline')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['expiryScheduled'],
                 'Refreshed copy did not expire at its later deadline', timeout=9)
        results['native_recopy_refresh'] = True

        seed(3)
        call('SetExpiration', '3')
        check(status()['expiryScheduled'], 'pending expiration exists before disable')
        disable()
        time.sleep(3.2)
        state = enable()
        check(state['counts']['total'] == 0 and not state['expiryScheduled'] and saved_ids() == [],
              'disable cancels timers and re-enable prunes overdue saved history before exposure')
        results['disable_and_load_expiration'] = True

        call('SetExpiration', '0')
        call('SetHistoryLimit', '1')
        call('ClearAll')
        call('SetExpiration', '3600')
        disable()
        old_time = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        new_time = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
        # A valid previous snapshot can place a formerly pinned old record first.
        # Only public fixed fixture strings are written to this private path.
        items = [
            {'id': 'expiry-load-old', 'type': 'text', 'mimeType': 'text/plain',
             'content': 'Clipsaic Phase 0 fixture: plain text', 'createdAt': old_time,
             'lastCopiedAt': old_time, 'pinned': False},
            {'id': 'expiry-load-fresh', 'type': 'url', 'mimeType': 'text/plain',
             'content': 'https://example.invalid/clipsaic-phase-0', 'createdAt': new_time,
             'lastCopiedAt': new_time, 'pinned': False},
        ]
        history_file.write_text(json.dumps({'schemaVersion': 1, 'items': items}))
        history_file.chmod(0o600)
        state = enable()
        check(state['counts']['total'] == 1 and state['fixtureOrder'][0]['id'] == 'expiry-load-fresh'
              and saved_ids() == ['expiry-load-fresh'], 'load applies age retention before count retention, preserving fresh data')
        call('SetHistoryLimit', '100')
        results['age_before_count_on_load'] = True

        call('SetExpiration', '0')
        call('ClearAll')
        disable()
        protected = '{"schemaVersion":999,"items":[]}'
        history_file.write_text(protected)
        history_file.chmod(0o600)
        state = enable()
        check(state['storageStatus'] == 'unsupported', 'future-schema document stays protected during expiration QA')
        call('SetExpiration', '2')
        fixture('0', '--hold-ms', '400')
        wait_for(lambda value: value['counts']['total'] == 1, 'Protected-store fixture was not kept in memory')
        wait_for(lambda value: value['counts']['total'] == 0 and not value['expiryScheduled'],
                 'Protected-store in-memory item did not expire', timeout=8)
        check(history_file.read_text() == protected and not status()['lastSaveSucceeded'],
              'expiration never overwrites a protected future-version document')
        call('ClearAll')
        results['protected_storage'] = True

        seed(2)
        call('SetExpiration', '1')
        check(status()['counts']['pinned'] == 1 and not status()['expiryScheduled'],
              'an old pin alone requires no expiry timer')
        seed(3)
        call('SetExpiration', '1')
        call('SetExpiration', '0')
        time.sleep(1.2)
        check(status()['counts']['total'] == 1 and not status()['expiryScheduled'],
              'switching expiration off cancels removal of existing items')
        call('ClearAll')
        check(not status()['expiryScheduled'], 'clear all leaves no pending expiration work')
        results['off_pins_and_clear_cleanup'] = True
        print('Phase 4 expiration integration passed.', flush=True)
        return results
    finally:
        try:
            close()
            call('SetExpiration', '0')
            call('SetPaused', 'false')
            call('SetHistoryLimit', '100')
            call('SetPersistence', 'true')
            call('ClearAll')
        except RuntimeError:
            pass
