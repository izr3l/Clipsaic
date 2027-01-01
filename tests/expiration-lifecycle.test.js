// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {HistoryStore} from '../src/core/history-store.js';
import {evaluateCapture} from '../src/core/privacy.js';

const extensionSource = (await readFile(new URL('../extension.js', import.meta.url), 'utf8'))
    .replace(/^import [^\n]+;\n/gm, '');
const BASE = Date.parse('2026-12-30T10:00:00.000Z');
const RealDate = Date;
let sequence = 0;

async function fixture({age = 0, persistence = true, paused = false} = {}) {
    let milliseconds = BASE;
    let clockError = false;
    let ids = 0;
    let nextSource = 0;
    const sources = new Map();
    const saves = [];
    const effects = {updates: 0, historyChanges: 0, clears: 0, disconnected: [], bindingsRemoved: [],
        panelDestroyed: false, monitorDestroyed: false, indicatorDestroyed: false, restores: []};
    const values = new Map(Object.entries({
        'history-max-age': age, 'persist-history': persistence,
        'recording-paused': paused, 'ignore-suspected-secrets': true,
        'history-limit': 100, 'show-indicator': false,
    }));
    class ClockDate extends RealDate {
        static now() { return milliseconds; }
    }
    const settings = {
        get_uint: key => values.get(key),
        get_boolean: key => values.get(key),
        disconnect: id => effects.disconnected.push(id),
    };
    const mocks = {
        Clutter: {}, Gio: {}, Meta: {}, Shell: {}, PanelMenu: {},
        ClipboardMonitor: undefined, HistoryPersistence: undefined, HistoryOverlay: undefined,
        Extension: class {}, HistoryStore, evaluateCapture, Date: ClockDate,
        console: {info() {}},
        GLib: {PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false,
            timeout_add(_priority, delay, callback) {
                assert.ok(Number.isInteger(delay) && delay >= 1 && delay <= 60000);
                const id = ++nextSource;
                sources.set(id, {delay, callback});
                return id;
            },
            Source: {remove(id) { assert.equal(sources.delete(id), true, 'only live timer sources are removed'); }}},
        Main: {sessionMode: {isLocked: false}, notify() {},
            wm: {removeKeybinding: name => effects.bindingsRemoved.push(name)}},
        St: {ClipboardType: {CLIPBOARD: 1}, Clipboard: {get_default: () => ({
            set_text: (_type, content) => effects.restores.push(content),
        })}},
    };
    // Keep every expiration/lifecycle method from the real extension. Only its
    // native imports are replaced; this fixture has no bus, clipboard or files.
    const key = `clipsaicExpiryLifecycle${++sequence}`;
    globalThis[key] = mocks;
    let Clipsaic;
    try {
        const preamble = `const {Clutter,Gio,GLib,Meta,Shell,St,Extension,Main,PanelMenu,ClipboardMonitor,HistoryStore,HistoryPersistence,evaluateCapture,HistoryOverlay,Date,console}=globalThis[${JSON.stringify(key)}];\n`;
        ({default: Clipsaic} = await import('data:text/javascript;base64,' + Buffer.from(preamble + extensionSource).toString('base64')));
    } finally {
        delete globalThis[key];
    }
    const app = new Clipsaic();
    Object.assign(app, {
        _settings: settings, _settingsSignal: 7, _bindingRegistered: true,
        _store: new HistoryStore({createId: () => `lifecycle-fixture-${++ids}`, now: () => {
            if (clockError)
                throw new Error('Synthetic clock unavailable');
            return new RealDate(milliseconds).toISOString();
        }}),
        _persistence: {save(items) { saves.push(items.map(item => ({...item}))); return true; },
            clear() { effects.clears++; return true; }},
        _panel: {historyChanged() { effects.historyChanges++; }, settingsChanged() {},
            close() {}, toggle() {}, destroy() { effects.panelDestroyed = true; }},
        _monitor: {paused, setPaused(value) { this.paused = value; },
            destroy() { effects.monitorDestroyed = true; }},
        _indicator: {destroy() { effects.indicatorDestroyed = true; }},
        _dirty: false, _disabling: false, _expiryId: 0, _saveId: 0,
        _storageImportFailed: false, _lastSaveSucceeded: true, _storageStatus: 'loaded',
    });
    app._updatePanel = () => { effects.updates++; };
    return {
        app, sources, saves, effects,
        clock(offset) { milliseconds = BASE + offset; },
        invalidWallClock() { milliseconds = NaN; },
        failStoreClock(value) { clockError = value; },
        copy(content) {
            const result = app._record(content);
            assert.equal(result.ok, true);
            return result.item;
        },
        set(key, value) { values.set(key, value); app._settingChanged(key); },
        expiry() { return sources.get(app._expiryId); },
        fire(id) {
            const source = sources.get(id);
            assert.ok(source, 'the requested source is live');
            sources.delete(id);
            assert.equal(source.callback(), false, 'all scheduled sources are one-shot');
        },
        fireExpiry() { this.fire(app._expiryId); },
    };
}

test('default-off retains old history and allocates only the ordinary save timer', async () => {
    const f = await fixture();
    const item = f.copy('default-off synthetic fixture');
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.sources.size, 1);
    assert.equal(f.sources.get(f.app._saveId).delay, 250);
    f.clock(365 * 86400000);
    f.app._scheduleExpiry();
    assert.deepEqual(f.app._expireHistory(), {ok: true, changed: false, dropped: 0});
    assert.deepEqual(f.app._store.snapshot(), [item]);
    assert.equal(f.app._expiryId, 0);
    f.app.disable();
    assert.equal(f.sources.size, 0);
});

test('one expiry timer is bounded to a minute and moves to the refreshed deadline', async () => {
    const f = await fixture({age: 3600, persistence: false});
    const item = f.copy('timer synthetic fixture');
    assert.equal(f.expiry().delay, 60000);
    const first = f.app._expiryId;
    f.app._scheduleExpiry();
    assert.equal(f.sources.has(first), false);
    assert.equal(f.sources.size, 1);
    f.clock(3599123);
    f.app._scheduleExpiry();
    assert.equal(f.expiry().delay, 877);
    const nearing = f.app._expiryId;
    const recopy = f.copy(item.content);
    assert.equal(recopy.id, item.id);
    assert.equal(f.sources.has(nearing), false);
    assert.equal(f.sources.size, 1);
    assert.equal(f.expiry().delay, 60000);
});

test('timer expiration saves only surviving history and leaves old pins unchanged', async () => {
    const f = await fixture({age: 10});
    const pin = f.copy('old pinned synthetic fixture');
    assert.equal(f.app._pin(pin.id, true), true);
    f.clock(1000);
    f.copy('expired recent synthetic fixture');
    f.clock(9000);
    const fresh = f.copy('fresh recent synthetic fixture');
    f.clock(11000);
    f.fireExpiry();
    const expected = [{...pin, pinned: true}, fresh];
    assert.deepEqual(f.app._store.snapshot(), expected);
    assert.deepEqual(f.saves.at(-1), expected);
    assert.equal(f.app._lastSaveSucceeded, true);
    assert.equal(f.expiry().delay, 8000);
    f.clock(19000);
    f.fireExpiry();
    assert.deepEqual(f.app._store.snapshot(), [expected[0]]);
    assert.equal(f.app._expiryId, 0, 'pins alone never keep an expiry timer alive');
    assert.deepEqual(f.saves.at(-1), [expected[0]]);
});

test('session-only history still expires while clipboard capture is paused', async () => {
    const f = await fixture({age: 1, persistence: false, paused: true});
    f.copy('session-only paused synthetic fixture');
    assert.equal(f.app._monitor.paused, true);
    f.clock(1000);
    f.fireExpiry();
    assert.equal(f.app._store.counts.total, 0);
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.sources.size, 0);
    assert.deepEqual(f.saves, []);
    assert.equal(f.app._monitor.paused, true);
});

test('switching expiration off cancels its job and retains items even with a broken clock', async () => {
    const f = await fixture({age: 1, persistence: false});
    const item = f.copy('off-switch synthetic fixture');
    const previous = f.app._expiryId;
    f.invalidWallClock();
    f.set('history-max-age', 0);
    assert.equal(f.sources.has(previous), false);
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.sources.size, 0);
    assert.deepEqual(f.app._store.snapshot(), [item]);
});

test('wall-clock rollback reschedules safely and a forward jump expires overdue history', async () => {
    const f = await fixture({age: 10, persistence: false});
    const item = f.copy('clock-change synthetic fixture');
    f.clock(-60000);
    f.fireExpiry();
    assert.deepEqual(f.app._store.snapshot(), [item]);
    assert.equal(f.expiry().delay, 60000);
    assert.equal(f.sources.size, 1);
    f.clock(86400000);
    f.fireExpiry();
    assert.equal(f.app._store.counts.total, 0);
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.sources.size, 0);
});

test('invalid wall or store clocks retry once per minute without a tight loop', async () => {
    for (const brokenWall of [true, false]) {
        const f = await fixture({age: 1, persistence: false});
        const item = f.copy('invalid-clock synthetic fixture');
        f.clock(2000);
        if (brokenWall)
            f.invalidWallClock();
        else
            f.failStoreClock(true);
        for (let retry = 0; retry < 3; retry++) {
            f.fireExpiry();
            assert.deepEqual(f.app._store.snapshot(), [item]);
            assert.equal(f.sources.size, 1);
            assert.equal(f.expiry().delay, 60000);
        }
        f.clock(2000);
        f.failStoreClock(false);
        f.fireExpiry();
        assert.equal(f.app._store.counts.total, 0);
        assert.equal(f.sources.size, 0);
    }
});

test('enabling persistence prunes old session-only items before its first write', async () => {
    const f = await fixture({age: 1, persistence: false});
    f.copy('overdue session-only synthetic fixture');
    f.clock(2000);
    f.set('persist-history', true);
    assert.equal(f.app._store.counts.total, 0);
    assert.equal(f.app._expiryId, 0);
    f.fire(f.app._saveId);
    assert.deepEqual(f.saves, [[]]);
});

test('lowering the count limit expires an old front item before it can evict a fresh item', async () => {
    const f = await fixture({age: 3600, persistence: false});
    const old = f.copy('old former pin synthetic fixture');
    f.app._pin(old.id, true);
    f.clock(3599000);
    const fresh = f.copy('fresh count-retention synthetic fixture');
    f.app._pin(old.id, false);
    assert.deepEqual(f.app._store.snapshot().map(item => item.id), [old.id, fresh.id]);
    // The deadline passes before the pending timer gets a turn. A count limit
    // must not discard the fresh tail and only afterward expire the old front.
    f.clock(3600000);
    f.set('history-limit', 1);
    assert.deepEqual(f.app._store.snapshot(), [fresh]);
    assert.equal(f.sources.size, 1);
    assert.equal(f.expiry().delay, 60000);
});

test('restore cannot copy an overdue item when the scheduled sweep has not run', async () => {
    const f = await fixture({age: 1, persistence: false});
    const item = f.copy('overdue restoration synthetic fixture');
    f.clock(1000);
    assert.equal(f.app._restoreId(item.id), false);
    assert.equal(f.app._store.counts.total, 0);
    assert.equal(f.app._expiryId, 0);
    assert.deepEqual(f.effects.restores, []);
});

test('clear all cancels both jobs rather than leaving an expiry wakeup', async () => {
    const f = await fixture({age: 1});
    f.copy('clear-all timer synthetic fixture');
    assert.equal(f.sources.size, 2);
    f.app._clearAll();
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.app._saveId, 0);
    assert.equal(f.sources.size, 0);
    assert.equal(f.effects.clears, 1);
    assert.equal(f.app._store.counts.total, 0);
});

test('real disable cancels pending work and its final expiry/save cannot rearm a job', async () => {
    const f = await fixture({age: 1});
    f.copy('shutdown synthetic fixture');
    const staleCallback = f.expiry().callback;
    assert.equal(f.sources.size, 2);
    f.clock(2000);
    f.app.disable();
    assert.deepEqual(f.saves, [[]], 'shutdown prunes before writing its final snapshot');
    assert.equal(f.sources.size, 0);
    assert.equal(f.app._expiryId, 0);
    assert.equal(f.app._saveId, 0);
    assert.deepEqual(f.effects.disconnected, [7]);
    assert.deepEqual(f.effects.bindingsRemoved, ['toggle-clipsaic']);
    assert.ok(f.effects.indicatorDestroyed && f.effects.monitorDestroyed && f.effects.panelDestroyed);
    assert.equal(f.app._store, null);
    assert.equal(f.app._settings, null);
    staleCallback();
    assert.equal(f.sources.size, 0);
    assert.deepEqual(f.saves, [[]]);
});

test('shutdown removes newly overdue items even after an earlier clean save', async () => {
    const f = await fixture({age: 1});
    f.copy('previously saved shutdown synthetic fixture');
    f.clock(250);
    f.fire(f.app._saveId);
    assert.equal(f.app._dirty, false);
    assert.equal(f.saves[0].length, 1);
    f.clock(2000);
    f.app.disable();
    assert.deepEqual(f.saves.at(-1), []);
    assert.equal(f.saves.length, 2);
    assert.equal(f.sources.size, 0);
});
