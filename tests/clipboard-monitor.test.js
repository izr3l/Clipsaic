// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {chooseTextMime, MAX_CAPTURE_BYTES, SENSITIVE_MIME} from '../src/core/privacy.js';

const monitorSource = (await readFile(new URL('../src/core/clipboard-monitor.js', import.meta.url), 'utf8'))
    .replace(/^import [^\n]+;\n/gm, '');
let fixtureSequence = 0;
const settle = () => new Promise(resolve => setImmediate(resolve));

function signalSource() {
    const callbacks = new Map();
    let nextId = 0;
    return {
        callbacks,
        connect(_name, callback) { const id = ++nextId; callbacks.set(id, callback); return id; },
        disconnect(id) { assert.equal(callbacks.delete(id), true); },
        emit(...args) { for (const callback of callbacks.values()) callback(this, ...args); },
    };
}

async function fixture(paused = false) {
    const sessionMode = Object.assign(signalSource(), {isLocked: false});
    const selection = signalSource();
    const sources = new Map();
    const captures = [];
    const notifications = [];
    let nextSource = 0;
    let readRequests = 0;
    const mocks = {
        Gio: {Cancellable: class { cancel() { this.cancelled = true; } }},
        GLib: {PRIORITY_DEFAULT: 0, SOURCE_REMOVE: false,
            timeout_add(_priority, _delay, callback) { const id = ++nextSource; sources.set(id, callback); return id; },
            Source: {remove(id) { sources.delete(id); }}},
        Meta: {SelectionType: {SELECTION_CLIPBOARD: 1, SELECTION_PRIMARY: 0}, SelectionSourceMemory: class {}},
        Main: {sessionMode},
        global: {display: {get_selection: () => selection}},
        chooseTextMime, MAX_CAPTURE_BYTES, SENSITIVE_MIME,
    };
    // Load the actual adapter with only its desktop imports replaced. The
    // mocked selection never touches a desktop bus or a system clipboard.
    const key = `clipsaicMonitorFixture${++fixtureSequence}`;
    globalThis[key] = mocks;
    let ClipboardMonitor;
    try {
        const preamble = `const {Gio,GLib,Meta,Main,global,chooseTextMime,MAX_CAPTURE_BYTES,SENSITIVE_MIME}=globalThis[${JSON.stringify(key)}];\n`;
        ({ClipboardMonitor} = await import('data:text/javascript;base64,' + Buffer.from(preamble + monitorSource).toString('base64')));
    } finally {
        delete globalThis[key];
    }
    const monitor = new ClipboardMonitor({paused,
        onCapture() { captures.push(true); return {ok: true}; },
        onChange() { notifications.push(monitor.state); },
    });

    function source({holdSource = true, holdRead = false} = {}) {
        const bytes = new TextEncoder().encode('Synthetic delayed clipboard fixture');
        let sent = false;
        let sourceReady;
        let readReady;
        const stream = {
            reads: 0, closed: false,
            read_bytes_async(_size, _priority, _cancellable, callback) {
                this.reads++;
                if (holdRead && this.reads === 1)
                    readReady = callback;
                else
                    queueMicrotask(() => callback(this, {}));
            },
            read_bytes_finish() {
                const data = sent ? new Uint8Array() : bytes;
                sent = true;
                return {get_size: () => data.length, toArray: () => data};
            },
            close_async(_priority, _cancellable, callback) { queueMicrotask(() => callback(this, {})); },
            close_finish() { this.closed = true; },
            finishRead() { const callback = readReady; readReady = null; callback(this, {}); },
        };
        return {
            stream,
            get_mimetypes: () => ['text/plain;charset=utf-8'],
            read_async(_mime, cancellable, callback) {
                readRequests++;
                this.cancellable = cancellable;
                if (holdSource)
                    sourceReady = callback;
                else
                    queueMicrotask(() => callback(this, {}));
            },
            read_finish: () => stream,
            finishSource() { const callback = sourceReady; sourceReady = null; callback(this, {}); },
        };
    }

    return {monitor, sessionMode, selection, sources, captures, notifications, source,
        copy(value) { selection.emit(1, value); },
        lock(locked) { sessionMode.isLocked = locked; sessionMode.emit(); },
        get readRequests() { return readRequests; },
    };
}

test('lock synchronously cancels a pending source request before extension disable', async () => {
    const context = await fixture();
    const delayed = context.source();
    context.copy(delayed);
    assert.equal(context.monitor.pending, true);
    context.lock(true);
    assert.equal(delayed.cancellable.cancelled, true);
    assert.equal(context.monitor.pending, false);
    assert.equal(context.monitor.state, 'Recording suspended while locked');
    delayed.finishSource();
    await settle();
    assert.equal(context.captures.length, 0);
    assert.equal(delayed.stream.reads, 0);
    assert.equal(delayed.stream.closed, true);
    context.lock(false);
    assert.equal(context.monitor.paused, false);
    assert.equal(context.monitor.state, 'Waiting for a new copy');
    assert.equal(context.readRequests, 1, 'unlock does not backfill the existing clipboard');
    context.copy(context.source({holdSource: false}));
    await settle();
    assert.equal(context.captures.length, 1, 'only a new explicit copy resumes capture');
    context.monitor.destroy();
});

test('a stream read already in flight cannot commit after lock', async () => {
    const context = await fixture();
    const delayed = context.source({holdSource: false, holdRead: true});
    context.copy(delayed);
    await settle();
    assert.equal(delayed.stream.reads, 1);
    context.lock(true);
    delayed.stream.finishRead();
    await settle();
    assert.equal(context.captures.length, 0);
    assert.equal(context.monitor.stats.accepted, 0);
    assert.equal(delayed.stream.closed, true);
    context.monitor.destroy();
});

test('continuations independently recheck the lock flag', async () => {
    const context = await fixture();
    const delayed = context.source();
    context.copy(delayed);
    context.sessionMode.isLocked = true;
    delayed.finishSource();
    await settle();
    assert.equal(context.captures.length, 0);
    assert.equal(delayed.stream.reads, 0);
    context.monitor.destroy();
});

test('lock and unlock preserve the saved pause preference without requesting content', async () => {
    for (const paused of [false, true]) {
        const context = await fixture(paused);
        context.lock(true);
        context.lock(false);
        assert.equal(context.monitor.paused, paused);
        assert.equal(context.monitor.state, paused ? 'Recording paused' : 'Waiting for a new copy');
        assert.equal(context.readRequests, 0);
        context.monitor.destroy();
    }
});

test('destroy disconnects session/selection listeners and ignores late completions', async () => {
    const context = await fixture();
    const delayed = context.source();
    context.copy(delayed);
    context.monitor.destroy();
    context.monitor.destroy();
    assert.equal(context.sessionMode.callbacks.size, 0);
    assert.equal(context.selection.callbacks.size, 0);
    assert.equal(delayed.cancellable.cancelled, true);
    delayed.finishSource();
    await settle();
    assert.equal(context.captures.length, 0);
    assert.equal(context.notifications.length, 0);
    assert.equal(delayed.stream.closed, true);
    assert.equal(context.sources.size, 0);
});
