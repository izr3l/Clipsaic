// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {decodeHistory, encodeHistory, MAX_FILE_BYTES, MAX_HISTORY_BYTES, MAX_ITEM_BYTES} from '../src/core/history-schema.js';
import {HistoryStore} from '../src/core/history-store.js';

const item = (id, overrides = {}) => ({
    id, type: 'text', mimeType: 'text/plain', content: `Synthetic fixture ${id}`,
    createdAt: '2026-12-30T10:00:00.000Z', lastCopiedAt: '2026-12-30T10:00:00.000Z',
    pinned: false, ...overrides,
});
const document = items => JSON.stringify({schemaVersion: 1, items});

test('versioned snapshots round trip exact whitespace with canonical sections', () => {
    const recent = item('recent', {content: '  Synthetic fixture\nsecond line\n'});
    const pinned = item('pinned', {pinned: true});
    const result = decodeHistory(encodeHistory([recent, pinned]));
    assert.equal(result.status, 'loaded');
    assert.deepEqual(result.items, [pinned, recent]);
    assert.equal(result.items[1].content, recent.content);
});

test('malformed and future roots return fixed status without exception text', () => {
    for (const text of ['{', 'null', '[]', '{}', document('invalid')])
        assert.deepEqual(decodeHistory(text), {items: [], status: 'invalid'});
    assert.deepEqual(decodeHistory('{"schemaVersion":2,"items":[]}'), {items: [], status: 'unsupported'});
    // The oversized-file boundary is covered by a sparse GJS filesystem test,
    // avoiding a second 49 MiB allocation in the pure validation tests.
});

test('recover valid records but reject duplicate IDs/content and malformed records', () => {
    const first = item('first');
    const result = decodeHistory(document([
        first, item('first', {content: 'Different synthetic fixture'}), item('duplicate', {content: first.content}),
        item('blank', {content: ' \n\t'}), item('date', {createdAt: 'yesterday'}),
        item('surrogate', {content: '\ud800'}), item('other', {type: 'image'}),
        item('oversized', {content: 'X'.repeat(MAX_ITEM_BYTES + 1)}), item('last'),
    ]));
    assert.equal(result.status, 'recovered');
    assert.deepEqual(result.items.map(value => value.id), ['first', 'last']);
});

test('recover backwards timestamps and NUL without blocking unrelated valid history', () => {
    const valid = item('valid-recovery');
    const decoded = decodeHistory(document([
        valid,
        item('backwards', {lastCopiedAt: '2026-12-30T09:59:59.000Z'}),
        item('nul', {content: 'Synthetic\0fixture'}),
    ]));
    assert.equal(decoded.status, 'recovered');
    assert.deepEqual(decoded.items, [valid]);
    const store = new HistoryStore({createId: () => 'unused-fixture-id'});
    assert.equal(store.replace(decoded.items).ok, true);
    assert.deepEqual(store.snapshot(), [valid]);
    assert.equal(encodeHistory([item('backwards', {lastCopiedAt: '2026-12-30T09:59:59.000Z'})]), null);
    assert.equal(encodeHistory([item('nul', {content: 'Synthetic\0fixture'})]), null);
});

test('byte bounds count UTF-8 and pin bounds preserve only five valid pins', () => {
    const result = decodeHistory(document([
        ...Array.from({length: 6}, (_, index) => item(`pin-${index}`, {pinned: true})),
        item('utf8', {content: 'é'.repeat(MAX_ITEM_BYTES / 2)}),
        item('too-large-utf8', {content: 'é'.repeat(MAX_ITEM_BYTES / 2 + 1)}),
    ]));
    assert.equal(result.status, 'recovered');
    assert.equal(result.items.filter(value => value.pinned).length, 5);
    assert.equal(result.items.at(-1).id, 'utf8');
});

test('outgoing invalid snapshots are refused without silently discarding records', () => {
    assert.equal(encodeHistory([item('same'), item('same')]), null);
    assert.equal(encodeHistory([item('invalid', {pinned: 'yes'})]), null);
    assert.equal(encodeHistory(null), null);
});

test('aggregate byte limit recovers pins before recent data and refuses lossy saves', () => {
    const records = Array.from({length: 129}, (_, index) => item(`budget-${index}`, {
        content: `${index}`.padEnd(MAX_ITEM_BYTES, 'X'), pinned: index === 128,
    }));
    const result = decodeHistory(document(records));
    assert.equal(result.status, 'recovered');
    assert.equal(result.items[0].id, 'budget-128');
    assert.equal(result.items.length, MAX_HISTORY_BYTES / MAX_ITEM_BYTES);
    assert.equal(encodeHistory(records), null);
    assert.equal(decodeHistory(document(Array.from({length: 1006}, (_, index) => item(`count-${index}`)))).status, 'invalid');
});

test('every accepted control-heavy history item fits the serialized bound', () => {
    let nextId = 0;
    const store = new HistoryStore({
        historyLimit: 100,
        createId: () => `escaped-fixture-${nextId++}`,
        now: () => '2026-12-30T10:00:00.000Z',
    });
    for (let index = 0; index < 100; index++) {
        const prefix = `Synthetic ${index}\t`;
        const content = prefix + '\u0001'.repeat(MAX_ITEM_BYTES - prefix.length);
        assert.equal(store.capture({type: 'text', content}).ok, true);
    }
    const snapshot = store.snapshot();
    const encoded = encodeHistory(snapshot);
    assert.notEqual(encoded, null);
    assert.ok(new TextEncoder().encode(encoded).length <= MAX_FILE_BYTES);
    const decoded = decodeHistory(encoded);
    assert.equal(decoded.status, 'loaded');
    assert.equal(decoded.items.length, 100);
    assert.equal(decoded.items.every((entry, index) => entry.id === snapshot[index].id &&
        entry.content === snapshot[index].content), true);
    const restored = new HistoryStore({historyLimit: 100, createId: () => 'unused-escaped-fixture'});
    assert.equal(restored.replace(decoded.items).ok, true);
    assert.equal(restored.counts.bytes, 100 * MAX_ITEM_BYTES);
});
