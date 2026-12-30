// SPDX-License-Identifier: GPL-3.0-or-later
// This module has no desktop or filesystem dependencies.
export const HISTORY_SCHEMA_VERSION = 1;
export const MAX_HISTORY_ITEMS = 1005;
export const MAX_ITEM_BYTES = 64 * 1024;
export const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
// JSON can expand one UTF-8 control byte to six ASCII bytes (\\u0001).
// Allow that worst case plus bounded metadata; content stays capped at 8 MiB.
export const MAX_FILE_BYTES = 6 * MAX_HISTORY_BYTES + 1024 * 1024;

const encoder = new TextEncoder();
const ITEM_KEYS = ['id', 'type', 'mimeType', 'content', 'createdAt', 'lastCopiedAt', 'pinned'];

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
    if (typeof value !== 'string' || value.length !== 24)
        return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString() === value;
}

function isWellFormed(value) {
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = value.charCodeAt(++i);
            if (!(next >= 0xdc00 && next <= 0xdfff))
                return false;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return false;
        }
    }
    return true;
}

function validateDocument(document) {
    if (!isPlainObject(document) || !Number.isInteger(document.schemaVersion))
        return {items: [], status: 'invalid'};
    if (document.schemaVersion !== HISTORY_SCHEMA_VERSION)
        return {items: [], status: 'unsupported'};
    if (!Array.isArray(document.items) || document.items.length > MAX_HISTORY_ITEMS)
        return {items: [], status: 'invalid'};

    const pinned = [];
    const recent = [];
    const ids = new Set();
    const contents = new Set();
    let totalBytes = 0;
    let recovered = false;
    // The normal writer already groups pins first. Prioritize them while
    // recovering mixed-order input too, so recent data cannot evict a pin.
    const records = [...document.items.filter(record => isPlainObject(record) && record.pinned === true),
        ...document.items.filter(record => !isPlainObject(record) || record.pinned !== true)];
    for (const record of records) {
        if (!isPlainObject(record) ||
            !ITEM_KEYS.every(key => Object.hasOwn(record, key)) ||
            typeof record.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(record.id) ||
            !['text', 'url'].includes(record.type) || record.mimeType !== 'text/plain' ||
            typeof record.content !== 'string' || !/\S/u.test(record.content) || record.content.includes('\0') || !isWellFormed(record.content) ||
            !isTimestamp(record.createdAt) || !isTimestamp(record.lastCopiedAt) ||
            record.lastCopiedAt < record.createdAt ||
            typeof record.pinned !== 'boolean') {
            recovered = true;
            continue;
        }
        const size = encoder.encode(record.content).length;
        const contentKey = `${record.type}\0${record.content}`;
        if (size > MAX_ITEM_BYTES || size + totalBytes > MAX_HISTORY_BYTES ||
            ids.has(record.id) || contents.has(contentKey) ||
            (record.pinned && pinned.length >= 5) || (!record.pinned && recent.length >= 1000)) {
            recovered = true;
            continue;
        }
        const item = Object.fromEntries(ITEM_KEYS.map(key => [key, record[key]]));
        (record.pinned ? pinned : recent).push(item);
        ids.add(record.id);
        contents.add(contentKey);
        totalBytes += size;
    }
    return {items: [...pinned, ...recent], status: recovered ? 'recovered' : 'loaded'};
}

/** Decode bounded JSON, retaining valid individual records without rewriting it. */
export function decodeHistory(text) {
    if (typeof text !== 'string' || encoder.encode(text).length > MAX_FILE_BYTES)
        return {items: [], status: 'invalid'};
    try {
        return validateDocument(JSON.parse(text));
    } catch {
        // A JSON parser's exception can contain clipboard text: never expose it.
        return {items: [], status: 'invalid'};
    }
}

/** Outgoing snapshots must be entirely valid; do not silently discard records. */
export function encodeHistory(items) {
    try {
        const result = validateDocument({schemaVersion: HISTORY_SCHEMA_VERSION, items});
        if (result.status !== 'loaded')
            return null;
        const text = JSON.stringify({schemaVersion: HISTORY_SCHEMA_VERSION, items: result.items});
        return encoder.encode(text).length <= MAX_FILE_BYTES ? text : null;
    } catch {
        return null;
    }
}
