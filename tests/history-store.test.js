// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {HistoryStore} from '../src/core/history-store.js';

function makeStore(options = {}) {
    let ids = 0;
    let milliseconds = Date.parse('2026-12-30T10:00:00.000Z');
    return new HistoryStore({
        createId: () => `fixture-id-${++ids}`,
        now: () => new Date(milliseconds++).toISOString(),
        ...options,
    });
}

function capture(store, content, type = 'text') {
    const result = store.capture({content, type});
    assert.equal(result.ok, true);
    return result.item;
}

test('recopy deduplicates exact content and type, retaining ID and creation time', () => {
    const store = makeStore();
    const first = capture(store, 'synthetic A');
    const second = capture(store, 'synthetic B');
    const recopied = capture(store, first.content);
    assert.equal(recopied.id, first.id);
    assert.equal(recopied.createdAt, first.createdAt);
    assert.ok(recopied.lastCopiedAt > first.lastCopiedAt);
    assert.deepEqual(store.snapshot().map(item => item.id), [first.id, second.id]);
    capture(store, first.content, 'url');
    assert.equal(store.counts.total, 3);
});

test('pinned recopy retains pinned order and never appears in recent', () => {
    const store = makeStore();
    const first = capture(store, 'pin fixture A');
    const second = capture(store, 'pin fixture B');
    store.pin(first.id);
    store.pin(second.id);
    const previous = store.snapshot();
    const recopied = capture(store, first.content);
    assert.equal(recopied.id, first.id);
    assert.equal(recopied.pinned, true);
    assert.ok(recopied.lastCopiedAt > previous[0].lastCopiedAt);
    assert.deepEqual(store.snapshot().map(item => item.id), [first.id, second.id]);
    assert.deepEqual(store.counts, {pinned: 2, recent: 0, total: 2, bytes: 26});
});

test('five pins survive recent eviction and a sixth pin is declined without replacement', () => {
    const store = makeStore({historyLimit: 2});
    const pins = [];
    for (let index = 0; index < 5; index++) {
        const item = capture(store, `pinned fixture ${index}`);
        pins.push(item.id);
        assert.equal(store.pin(item.id).ok, true);
    }
    const sixth = capture(store, 'sixth fixture');
    const before = store.snapshot();
    assert.deepEqual(store.pin(sixth.id), {ok: false, changed: false, reason: 'pin-limit'});
    assert.deepEqual(store.snapshot(), before);
    capture(store, 'recent fixture A');
    capture(store, 'recent fixture B');
    capture(store, 'recent fixture C');
    assert.deepEqual(store.snapshot().filter(item => item.pinned).map(item => item.id), pins);
    assert.deepEqual(store.snapshot().filter(item => !item.pinned).map(item => item.content),
        ['recent fixture C', 'recent fixture B']);
});

test('default retention keeps 100 newest recent entries independently of pins', () => {
    const store = makeStore();
    const pinned = capture(store, 'stable pinned fixture');
    store.pin(pinned.id);
    for (let index = 0; index < 105; index++)
        capture(store, `retention fixture ${index}`);
    assert.equal(store.counts.pinned, 1);
    assert.equal(store.counts.recent, 100);
    assert.equal(store.snapshot().at(-1).content, 'retention fixture 5');
    assert.equal(store.snapshot()[0].id, pinned.id);
});

test('unpin moves an item to recent first and obeys retention', () => {
    const store = makeStore({historyLimit: 1});
    const pinned = capture(store, 'unpin fixture');
    store.pin(pinned.id);
    capture(store, 'older recent fixture');
    assert.deepEqual(store.unpin(pinned.id), {ok: true, changed: true});
    assert.deepEqual(store.snapshot().map(item => [item.id, item.pinned]), [[pinned.id, false]]);
    assert.deepEqual(store.unpin(pinned.id), {ok: true, changed: false});
});

test('delete and clear operations make the pinned distinction explicit', () => {
    const store = makeStore();
    const pinned = capture(store, 'clear pinned fixture');
    store.pin(pinned.id);
    const recent = capture(store, 'clear recent fixture');
    assert.equal(store.remove('missing-fixture'), false);
    assert.equal(store.remove(recent.id), true);
    assert.equal(store.remove(recent.id), false);
    capture(store, 'another clear fixture');
    assert.equal(store.clearUnpinned(), true);
    assert.equal(store.clearUnpinned(), false);
    assert.deepEqual(store.snapshot().map(item => item.id), [pinned.id]);
    assert.equal(store.clearAll(), true);
    assert.equal(store.clearAll(), false);
    assert.deepEqual(store.counts, {pinned: 0, recent: 0, total: 0, bytes: 0});
});

test('empty input is rejected and meaningful whitespace is preserved exactly', () => {
    const store = makeStore();
    for (const content of ['', ' \t\r\n', null, undefined, 12])
        assert.equal(store.capture({content, type: 'text'}).ok, false);
    const content = '  synthetic lines\n\tindented\n';
    assert.equal(capture(store, content).content, content);
    capture(store, content.trim());
    assert.equal(store.counts.total, 2);
    assert.equal(store.capture({type: 'image', content: 'synthetic fixture'}).reason, 'invalid-type');
});

test('UTF-8 byte bounds reject oversized content and evict oldest unpinned first', () => {
    const store = makeStore({maxBytes: 10, maxItemBytes: 8});
    const pinned = capture(store, 'pin');
    store.pin(pinned.id);
    capture(store, 'old');
    const current = capture(store, 'newest');
    assert.deepEqual(store.snapshot().map(item => item.id), [pinned.id, current.id]);
    assert.equal(store.counts.bytes, 9);
    const before = store.snapshot();
    assert.equal(store.capture({type: 'text', content: '😀😀x'}).reason, 'item-too-large');
    assert.deepEqual(store.snapshot(), before);
    const boundary = makeStore({maxBytes: 8, maxItemBytes: 8});
    capture(boundary, '😀😀');
    assert.equal(boundary.counts.bytes, 8);
});

test('NUL and malformed Unicode cannot enter through capture or snapshot import', () => {
    const store = makeStore();
    capture(store, 'valid Unicode fixture 😀');
    const before = store.snapshot();
    for (const content of ['public\0fixture', '\ud800', '\udc00', 'prefix\ud800suffix']) {
        assert.deepEqual(store.capture({type: 'text', content}),
            {ok: false, changed: false, reason: 'invalid-content'});
        assert.equal(store.replace([{...before[0], content}]).reason, 'invalid-snapshot');
        assert.deepEqual(store.snapshot(), before);
    }
});

test('a capture that cannot fit beside pins does not evict or modify existing data', () => {
    const store = makeStore({maxBytes: 10, maxItemBytes: 10});
    const pinned = capture(store, '12345678');
    store.pin(pinned.id);
    capture(store, 'ab');
    const before = store.snapshot();
    assert.deepEqual(store.capture({type: 'text', content: 'xyz'}),
        {ok: false, changed: false, reason: 'byte-limit'});
    assert.deepEqual(store.snapshot(), before);
});

test('history limit changes prune recent entries without affecting pins', () => {
    const store = makeStore();
    const pinned = capture(store, 'limit pinned fixture');
    store.pin(pinned.id);
    capture(store, 'limit recent A');
    const newest = capture(store, 'limit recent B');
    assert.deepEqual(store.setHistoryLimit(1), {ok: true, changed: true});
    assert.deepEqual(store.snapshot().map(item => item.id), [pinned.id, newest.id]);
    const before = store.snapshot();
    for (const limit of [0, -1, 1.5, 1001, NaN, '1'])
        assert.equal(store.setHistoryLimit(limit).ok, false);
    assert.deepEqual(store.snapshot(), before);
});

test('snapshots and capture results do not expose mutable engine records', () => {
    const store = makeStore();
    const first = capture(store, 'immutable fixture');
    first.content = 'changed synthetic content';
    const snapshot = store.snapshot();
    snapshot[0].id = 'changed-id';
    snapshot[0].pinned = true;
    snapshot.push({...snapshot[0]});
    assert.equal(store.snapshot()[0].content, 'immutable fixture');
    assert.equal(store.snapshot()[0].id, 'fixture-id-1');
    assert.equal(store.snapshot()[0].pinned, false);
    assert.equal(store.counts.total, 1);
});

test('snapshot import preserves pin order and recent order while removing content duplicates', () => {
    const source = makeStore();
    const first = capture(source, 'import fixture A');
    const second = capture(source, 'import fixture B');
    source.pin(first.id);
    source.pin(second.id);
    const recent = capture(source, 'import fixture C');
    const records = source.snapshot();
    const duplicate = {...records[0], id: 'duplicate-fixture', pinned: false};
    const store = makeStore();
    const imported = store.replace([duplicate, records[2], records[0], records[1]]);
    assert.deepEqual(imported, {ok: true, changed: true, dropped: 1});
    assert.deepEqual(store.snapshot().map(item => item.id), [first.id, second.id, recent.id]);
    records[0].content = 'changed import source';
    assert.equal(store.snapshot()[0].content, 'import fixture A');
    assert.deepEqual(store.replace(store.snapshot()), {ok: true, changed: false, dropped: 0});
});

test('snapshot import enforces byte/count budgets and rejects invalid records atomically', () => {
    const source = makeStore();
    const pinned = capture(source, 'pin');
    source.pin(pinned.id);
    capture(source, 'older');
    const newest = capture(source, 'newer');
    const store = makeStore({historyLimit: 1, maxBytes: 8});
    assert.deepEqual(store.replace(source.snapshot()), {ok: true, changed: true, dropped: 1});
    assert.deepEqual(store.snapshot().map(item => item.id), [pinned.id, newest.id]);
    const before = store.snapshot();
    for (const invalid of [null, {}, [{...before[0], type: 'image'}], [{...before[0], createdAt: 'invalid'}],
        [{...before[0], content: ' '.repeat(3)}], [...before, {...before[0], content: 'conflict'}]]) {
        assert.equal(store.replace(invalid).ok, false);
        assert.deepEqual(store.snapshot(), before);
    }
});

test('invalid providers, ID collisions and clock failures leave history unchanged', () => {
    assert.throws(() => new HistoryStore(), TypeError);
    assert.throws(() => makeStore({historyLimit: 0}), RangeError);
    assert.throws(() => makeStore({maxPins: 6}), RangeError);
    const collision = makeStore({createId: () => 'same-fixture-id'});
    capture(collision, 'first fixture');
    assert.equal(collision.capture({type: 'text', content: 'second fixture'}).reason, 'id-unavailable');
    assert.equal(collision.counts.total, 1);
    const brokenClock = makeStore({now: () => 'invalid'});
    assert.equal(brokenClock.capture({type: 'text', content: 'clock fixture'}).reason, 'clock-unavailable');
    assert.equal(brokenClock.counts.total, 0);
});

test('capture and snapshot import accept only schema-safe stable IDs', () => {
    const store = makeStore();
    capture(store, 'safe ID fixture');
    const before = store.snapshot();
    const unsafeIds = ['', '.leading', '-leading', '_leading', 'nested/path', 'nested\\path',
        'contains space', 'trailing\n', 'control\u0007', 'nonascii-é', '\ud800', 'a'.repeat(129)];
    for (const id of unsafeIds) {
        const generated = makeStore({createId: () => id});
        assert.deepEqual(generated.capture({type: 'text', content: 'unsafe ID fixture'}),
            {ok: false, changed: false, reason: 'id-unavailable'});
        assert.equal(generated.counts.total, 0);
        assert.deepEqual(store.replace([{...before[0], id}]),
            {ok: false, changed: false, reason: 'invalid-snapshot'});
        assert.deepEqual(store.snapshot(), before);
    }
    for (const id of ['aB09._:-', 'a'.repeat(128)]) {
        const generated = makeStore({createId: () => id});
        assert.equal(capture(generated, 'safe generated ID fixture').id, id);
        assert.equal(store.replace(generated.snapshot()).ok, true);
    }
});
