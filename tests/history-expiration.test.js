// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {HistoryStore} from '../src/core/history-store.js';

const BASE = Date.parse('2026-12-30T10:00:00.000Z');
const at = milliseconds => new Date(BASE + milliseconds).toISOString();

function fixture() {
    let clock = at(0);
    let ids = 0;
    let reads = 0;
    const store = new HistoryStore({
        createId: () => `expiration-fixture-${++ids}`,
        now: () => {
            reads++;
            if (clock instanceof Error)
                throw clock;
            return clock;
        },
    });
    return {
        store,
        clock(value) { clock = value; },
        get reads() { return reads; },
        copy(content, milliseconds, type = 'text') {
            clock = at(milliseconds);
            const result = store.capture({content, type});
            assert.equal(result.ok, true);
            return result.item;
        },
    };
}

test('expiration is off at zero and does not consult a failing clock', () => {
    const f = fixture();
    f.copy('disabled synthetic fixture', 0);
    const before = f.store.snapshot();
    const reads = f.reads;
    f.clock(new Error('Synthetic clock failure'));
    assert.deepEqual(f.store.expire(0), {ok: true, changed: false, dropped: 0});
    assert.equal(f.reads, reads);
    assert.equal(f.store.nextExpirationAt(0), null);
    assert.deepEqual(f.store.snapshot(), before);
});

test('an item expires exactly at its latest-copy deadline, never a millisecond earlier', () => {
    const f = fixture();
    f.copy('boundary synthetic fixture', 0);
    assert.equal(f.store.nextExpirationAt(1), BASE + 1000);
    assert.deepEqual(f.store.expire(1, at(999)), {ok: true, changed: false, dropped: 0});
    assert.deepEqual(f.store.expire(1, at(1000)), {ok: true, changed: true, dropped: 1});
    assert.deepEqual(f.store.counts, {pinned: 0, recent: 0, total: 0, bytes: 0});
    assert.equal(f.store.nextExpirationAt(1), null);
    assert.deepEqual(f.store.expire(1, at(2000)), {ok: true, changed: false, dropped: 0});
});

test('old pins survive expiration unchanged while recent bytes are released exactly', () => {
    const f = fixture();
    const pin = f.copy('pinned synthetic 😀', 0);
    assert.equal(f.store.pin(pin.id).ok, true);
    f.copy('  expired synthetic é\n', 1000);
    const fresh = f.copy('https://example.invalid/fresh', 3000, 'url');
    const before = f.store.snapshot();
    assert.deepEqual(f.store.expire(2, at(3000)), {ok: true, changed: true, dropped: 1});
    assert.deepEqual(f.store.snapshot(), [before[0], fresh]);
    assert.equal(f.store.counts.bytes, new TextEncoder().encode(pin.content + fresh.content).length);
    assert.equal(f.store.counts.pinned, 1);
    assert.equal(f.store.nextExpirationAt(2), BASE + 5000);
    assert.deepEqual(f.store.expire(2, at(5000)), {ok: true, changed: true, dropped: 1});
    assert.deepEqual(f.store.snapshot(), [before[0]]);
    assert.equal(f.store.counts.bytes, new TextEncoder().encode(pin.content).length);
    assert.equal(f.store.nextExpirationAt(2), null);
});

test('recopy refreshes expiration while preserving stable ID and creation time', () => {
    const f = fixture();
    const first = f.copy('recopy synthetic fixture', 0);
    const recopied = f.copy(first.content, 5000);
    assert.equal(recopied.id, first.id);
    assert.equal(recopied.createdAt, first.createdAt);
    assert.equal(recopied.lastCopiedAt, at(5000));
    assert.equal(f.store.nextExpirationAt(10), BASE + 15000);
    assert.deepEqual(f.store.expire(10, at(10000)), {ok: true, changed: false, dropped: 0});
    assert.deepEqual(f.store.expire(10, at(15000)), {ok: true, changed: true, dropped: 1});
});

test('unpin keeps the last-copy time and becomes eligible for immediate expiration', () => {
    const f = fixture();
    const pin = f.copy('unpin synthetic fixture', 0);
    f.store.pin(pin.id);
    assert.deepEqual(f.store.expire(1, at(10000)), {ok: true, changed: false, dropped: 0});
    f.store.unpin(pin.id);
    assert.equal(f.store.snapshot()[0].lastCopiedAt, pin.lastCopiedAt);
    assert.equal(f.store.nextExpirationAt(1), BASE + 1000);
    assert.deepEqual(f.store.expire(1, at(10000)), {ok: true, changed: true, dropped: 1});
});

test('recopying a pin refreshes its deadline if later unpinned', () => {
    const f = fixture();
    const pin = f.copy('refreshed pinned fixture', 0);
    f.store.pin(pin.id);
    f.copy(pin.content, 9000);
    assert.equal(f.store.nextExpirationAt(2), null);
    f.store.unpin(pin.id);
    assert.equal(f.store.nextExpirationAt(2), BASE + 11000);
    assert.deepEqual(f.store.expire(2, at(10000)), {ok: true, changed: false, dropped: 0});
    assert.deepEqual(f.store.expire(2, at(11000)), {ok: true, changed: true, dropped: 1});
});

test('unpin expiration runs before count retention and preserves a full fresh recent list', () => {
    let clock = at(0);
    let ids = 0;
    const store = new HistoryStore({historyLimit: 2,
        now: () => clock, createId: () => `unpin-expiry-fixture-${++ids}`});
    const old = store.capture({content: 'old pinned fixture', type: 'text'}).item;
    store.pin(old.id);
    clock = at(9000);
    store.capture({content: 'fresh recent fixture A', type: 'text'});
    clock = at(9500);
    store.capture({content: 'fresh recent fixture B', type: 'text'});
    const fresh = store.snapshot().filter(item => !item.pinned);
    clock = at(10000);
    assert.deepEqual(store.unpin(old.id, 2), {ok: true, changed: true});
    assert.deepEqual(store.snapshot(), fresh);
    assert.equal(store.counts.bytes, fresh.reduce((bytes, item) => bytes + new TextEncoder().encode(item.content).length, 0));
});

test('unpin validates enabled expiration before mutation and preserves default-off behavior', () => {
    const f = fixture();
    const pin = f.copy('invalid unpin synthetic fixture', 0);
    f.store.pin(pin.id);
    const before = f.store.snapshot();
    const counts = f.store.counts;
    for (const age of [-1, 31536001, 0.5, NaN, null, '1'])
        assert.deepEqual(f.store.unpin(pin.id, age), {ok: false, changed: false, reason: 'invalid-max-age'});
    for (const clock of ['invalid', new Error('Synthetic clock failure')]) {
        f.clock(clock);
        assert.deepEqual(f.store.unpin(pin.id, 1), {ok: false, changed: false, reason: 'clock-unavailable'});
        assert.deepEqual(f.store.snapshot(), before);
        assert.deepEqual(f.store.counts, counts);
    }
    const reads = f.reads;
    assert.deepEqual(f.store.unpin(pin.id), {ok: true, changed: true});
    assert.equal(f.reads, reads);
    assert.deepEqual(f.store.snapshot(), [{...before[0], pinned: false}]);
});

test('expiration after snapshot import preserves surviving IDs, pin and recent order', () => {
    const source = fixture();
    const old = source.copy('old imported fixture', 0);
    const pin = source.copy('pinned imported fixture', 1000);
    source.store.pin(pin.id);
    const later = source.copy('later imported fixture', 4000);
    const newest = source.copy('newest imported fixture', 5000);
    const store = fixture().store;
    assert.equal(store.replace(source.store.snapshot()).ok, true);
    const before = store.snapshot();
    assert.equal(store.nextExpirationAt(3), BASE + 3000);
    assert.deepEqual(store.expire(3, at(5000)), {ok: true, changed: true, dropped: 1});
    assert.deepEqual(store.snapshot(), before.filter(item => item.id !== old.id));
    assert.deepEqual(store.snapshot().map(item => item.id), [pin.id, newest.id, later.id]);
    assert.equal(store.nextExpirationAt(3), BASE + 7000);
});

test('deadline selection uses copy times rather than display order after unpin', () => {
    const f = fixture();
    const old = f.copy('older pinned fixture', 0);
    f.store.pin(old.id);
    f.copy('newer recent fixture', 9000);
    f.store.unpin(old.id);
    assert.equal(f.store.snapshot()[0].id, old.id);
    assert.equal(f.store.nextExpirationAt(1), BASE + 1000);
    assert.deepEqual(f.store.expire(1, at(9000)), {ok: true, changed: true, dropped: 1});
    assert.equal(f.store.snapshot()[0].content, 'newer recent fixture');
});

test('clock rollback and future item times do not prematurely expire recent history', () => {
    const f = fixture();
    const first = f.copy('future-clock synthetic fixture', 10000);
    f.copy(first.content, 0);
    assert.equal(f.store.snapshot()[0].lastCopiedAt, at(10000));
    assert.deepEqual(f.store.expire(1, at(0)), {ok: true, changed: false, dropped: 0});
    assert.equal(f.store.nextExpirationAt(1), BASE + 11000);
    assert.deepEqual(f.store.expire(1, at(10999)), {ok: true, changed: false, dropped: 0});
    assert.deepEqual(f.store.expire(1, at(11000)), {ok: true, changed: true, dropped: 1});
});

test('invalid age values and clock failures leave both history and byte counts intact', () => {
    const f = fixture();
    f.copy('invalid-input synthetic fixture 😀', 0);
    const before = f.store.snapshot();
    const counts = f.store.counts;
    for (const age of [-1, 1.5, 31536001, NaN, Infinity, '1', null, undefined]) {
        assert.deepEqual(f.store.expire(age, at(10000)), {ok: false, changed: false, reason: 'invalid-max-age'});
        assert.equal(f.store.nextExpirationAt(age), null);
    }
    for (const clock of [null, 0, '', 'invalid', '2026-12-30T10:00:00Z', '2026-02-30T10:00:00.000Z'])
        assert.deepEqual(f.store.expire(1, clock), {ok: false, changed: false, reason: 'clock-unavailable'});
    f.clock(new Error('Synthetic clock failure'));
    assert.deepEqual(f.store.expire(1), {ok: false, changed: false, reason: 'clock-unavailable'});
    f.clock('invalid');
    assert.deepEqual(f.store.expire(1), {ok: false, changed: false, reason: 'clock-unavailable'});
    assert.deepEqual(f.store.snapshot(), before);
    assert.deepEqual(f.store.counts, counts);
});

test('the enabled maximum age accepts the injected clock and preserves exact deadline arithmetic', () => {
    const f = fixture();
    f.copy('maximum age synthetic fixture', 0);
    const deadline = 31536000 * 1000;
    assert.equal(f.store.nextExpirationAt(31536000), BASE + deadline);
    f.clock(at(deadline - 1));
    assert.deepEqual(f.store.expire(31536000), {ok: true, changed: false, dropped: 0});
    f.clock(at(deadline));
    assert.deepEqual(f.store.expire(31536000), {ok: true, changed: true, dropped: 1});
});
