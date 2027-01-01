// SPDX-License-Identifier: GPL-3.0-or-later

const MAX_HISTORY_LIMIT = 1000;
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
const MAX_ITEM_BYTES = 64 * 1024;
const MAX_PINS = 5;
const MAX_HISTORY_AGE_SECONDS = 31536000;
const ITEM_FIELDS = ['id', 'type', 'mimeType', 'content', 'createdAt', 'lastCopiedAt', 'pinned'];
const encoder = new TextEncoder();

function cloneItem(item) {
    return Object.fromEntries(ITEM_FIELDS.map(field => [field, item[field]]));
}

function validInteger(value, minimum, maximum) {
    return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function validTimestamp(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
        return false;
    const milliseconds = Date.parse(value);
    return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function validId(value) {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}

function failure(reason) {
    return {ok: false, changed: false, reason};
}

/**
 * Pure bounded text/URL history. Byte limits account for UTF-8 content; the
 * persistence adapter must also bound the complete serialized document.
 * All public records are copies; only this class may mutate its stored records.
 */
export class HistoryStore {
    constructor({
        historyLimit = 100,
        maxBytes = MAX_HISTORY_BYTES,
        maxItemBytes = MAX_ITEM_BYTES,
        maxPins = MAX_PINS,
        now = () => new Date().toISOString(),
        createId,
    } = {}) {
        if (!validInteger(historyLimit, 1, MAX_HISTORY_LIMIT))
            throw new RangeError('Invalid history limit');
        if (!validInteger(maxBytes, 1, MAX_HISTORY_BYTES))
            throw new RangeError('Invalid history byte limit');
        if (!validInteger(maxItemBytes, 1, MAX_ITEM_BYTES))
            throw new RangeError('Invalid item byte limit');
        if (!validInteger(maxPins, 0, MAX_PINS))
            throw new RangeError('Invalid pin limit');
        if (typeof now !== 'function' || typeof createId !== 'function')
            throw new TypeError('History clock and ID provider must be functions');
        this._historyLimit = historyLimit;
        this._maxBytes = maxBytes;
        this._maxItemBytes = maxItemBytes;
        this._maxPins = maxPins;
        this._now = now;
        this._createId = createId;
        this._pinned = [];
        this._recent = [];
        this._bytes = 0;
    }

    get counts() {
        return {
            pinned: this._pinned.length,
            recent: this._recent.length,
            total: this._pinned.length + this._recent.length,
            bytes: this._bytes,
        };
    }

    snapshot() {
        return [...this._pinned, ...this._recent].map(cloneItem);
    }

    capture(value) {
        if (!value || !['text', 'url'].includes(value.type))
            return failure('invalid-type');
        const result = this._measureContent(value.content);
        if (!result.ok)
            return result;
        const {bytes} = result;
        const pinned = this._pinned.find(item => item.type === value.type && item.content === value.content);
        const recentIndex = this._recent.findIndex(item => item.type === value.type && item.content === value.content);
        const existing = pinned ?? this._recent[recentIndex];
        let timestamp;
        try {
            timestamp = this._now();
        } catch {
            return failure('clock-unavailable');
        }
        if (!validTimestamp(timestamp))
            return failure('clock-unavailable');
        if (existing) {
            // Wall-clock corrections must not make a record predate itself.
            const lastCopiedAt = timestamp < existing.lastCopiedAt ? existing.lastCopiedAt : timestamp;
            const changed = lastCopiedAt !== existing.lastCopiedAt || (!pinned && recentIndex !== 0);
            existing.lastCopiedAt = lastCopiedAt;
            if (!pinned && recentIndex !== 0) {
                this._recent.splice(recentIndex, 1);
                this._recent.unshift(existing);
            }
            return {ok: true, changed, item: cloneItem(existing)};
        }

        // Test feasibility before changing any existing record or evicting data.
        const pinnedBytes = this._pinned.reduce((sum, item) => sum + item._bytes, 0);
        if (pinnedBytes + bytes > this._maxBytes)
            return failure('byte-limit');
        let id;
        try {
            id = this._createId();
        } catch {
            return failure('id-unavailable');
        }
        if (!validId(id) || [...this._pinned, ...this._recent].some(item => item.id === id))
            return failure('id-unavailable');
        const item = {
            id, type: value.type, mimeType: 'text/plain', content: value.content,
            createdAt: timestamp, lastCopiedAt: timestamp, pinned: false, _bytes: bytes,
        };
        this._recent.unshift(item);
        this._bytes += bytes;
        this._prune();
        return {ok: true, changed: true, item: cloneItem(item)};
    }

    pin(id) {
        if (this._pinned.some(item => item.id === id))
            return {ok: true, changed: false};
        const index = this._recent.findIndex(item => item.id === id);
        if (index < 0)
            return failure('not-found');
        if (this._pinned.length === this._maxPins)
            return failure('pin-limit');
        const [item] = this._recent.splice(index, 1);
        item.pinned = true;
        this._pinned.push(item);
        return {ok: true, changed: true};
    }

    unpin(id, maxAgeSeconds = 0) {
        if (!validInteger(maxAgeSeconds, 0, MAX_HISTORY_AGE_SECONDS))
            return failure('invalid-max-age');
        if (this._recent.some(item => item.id === id))
            return {ok: true, changed: false};
        const index = this._pinned.findIndex(item => item.id === id);
        if (index < 0)
            return failure('not-found');
        let timestamp;
        if (maxAgeSeconds > 0) {
            try {
                timestamp = this._now();
            } catch {
                return failure('clock-unavailable');
            }
            if (!validTimestamp(timestamp))
                return failure('clock-unavailable');
        }
        const [item] = this._pinned.splice(index, 1);
        item.pinned = false;
        this._recent.unshift(item);
        // The old pin can already be past its deadline. Remove expired recent
        // items before count/byte retention could evict a surviving fresh item.
        if (maxAgeSeconds > 0)
            this.expire(maxAgeSeconds, timestamp);
        this._prune();
        return {ok: true, changed: true};
    }

    remove(id) {
        for (const collection of [this._pinned, this._recent]) {
            const index = collection.findIndex(item => item.id === id);
            if (index < 0)
                continue;
            const [item] = collection.splice(index, 1);
            this._bytes -= item._bytes;
            return true;
        }
        return false;
    }

    clearUnpinned() {
        if (this._recent.length === 0)
            return false;
        this._recent = [];
        this._bytes = this._pinned.reduce((sum, item) => sum + item._bytes, 0);
        return true;
    }

    clearAll() {
        const changed = this._pinned.length > 0 || this._recent.length > 0;
        this._pinned = [];
        this._recent = [];
        this._bytes = 0;
        return changed;
    }

    setHistoryLimit(limit) {
        if (!validInteger(limit, 1, MAX_HISTORY_LIMIT))
            return failure('invalid-limit');
        const changed = this._historyLimit !== limit;
        this._historyLimit = limit;
        this._prune();
        return {ok: true, changed};
    }

    /** Remove only recent items whose most recent copy has reached its age limit. */
    expire(maxAgeSeconds, timestamp) {
        if (!validInteger(maxAgeSeconds, 0, MAX_HISTORY_AGE_SECONDS))
            return failure('invalid-max-age');
        if (maxAgeSeconds === 0)
            return {ok: true, changed: false, dropped: 0};
        if (timestamp === undefined) {
            try {
                timestamp = this._now();
            } catch {
                return failure('clock-unavailable');
            }
        }
        if (!validTimestamp(timestamp))
            return failure('clock-unavailable');

        const cutoff = Date.parse(timestamp) - maxAgeSeconds * 1000;
        const remaining = [];
        let releasedBytes = 0;
        for (const item of this._recent) {
            if (Date.parse(item.lastCopiedAt) <= cutoff)
                releasedBytes += item._bytes;
            else
                remaining.push(item);
        }
        const dropped = this._recent.length - remaining.length;
        if (dropped > 0) {
            this._recent = remaining;
            this._bytes -= releasedBytes;
        }
        return {ok: true, changed: dropped > 0, dropped};
    }

    /** Earliest recent deadline, independent of display order or the current clock. */
    nextExpirationAt(maxAgeSeconds) {
        if (!validInteger(maxAgeSeconds, 1, MAX_HISTORY_AGE_SECONDS) || this._recent.length === 0)
            return null;
        let earliest = Infinity;
        for (const item of this._recent)
            earliest = Math.min(earliest, Date.parse(item.lastCopiedAt) + maxAgeSeconds * 1000);
        return earliest;
    }

    /**
     * Import a validated snapshot without exposing partially accepted state.
     * Duplicates keep the first pinned record, then the first recent record.
     * Invalid records or conflicting IDs leave the existing store unchanged.
     */
    replace(items) {
        if (!Array.isArray(items) || items.length > MAX_HISTORY_LIMIT + MAX_PINS)
            return failure('invalid-snapshot');
        const candidates = [];
        const ids = new Map();
        for (const item of items) {
            if (!item || typeof item !== 'object' || !validId(item.id) ||
                !['text', 'url'].includes(item.type) || item.mimeType !== 'text/plain' ||
                typeof item.pinned !== 'boolean' || !validTimestamp(item.createdAt) ||
                !validTimestamp(item.lastCopiedAt) || item.lastCopiedAt < item.createdAt)
                return failure('invalid-snapshot');
            const measured = this._measureContent(item.content);
            if (!measured.ok)
                return failure('invalid-snapshot');
            const prior = ids.get(item.id);
            if (prior && (prior.type !== item.type || prior.content !== item.content))
                return failure('conflicting-id');
            ids.set(item.id, item);
            candidates.push({...cloneItem(item), _bytes: measured.bytes});
        }
        const pinned = [];
        const recent = [];
        const seen = new Map();
        for (const item of [...candidates.filter(record => record.pinned), ...candidates.filter(record => !record.pinned)]) {
            const types = seen.get(item.content) ?? new Set();
            if (types.has(item.type))
                continue;
            types.add(item.type);
            seen.set(item.content, types);
            (item.pinned ? pinned : recent).push(item);
        }
        if (pinned.length > this._maxPins)
            return failure('pin-limit');
        if (pinned.reduce((sum, item) => sum + item._bytes, 0) > this._maxBytes)
            return failure('byte-limit');
        let bytes = [...pinned, ...recent].reduce((sum, item) => sum + item._bytes, 0);
        while (recent.length > this._historyLimit || bytes > this._maxBytes)
            bytes -= recent.pop()._bytes;
        const next = [...pinned, ...recent];
        const previous = [...this._pinned, ...this._recent];
        const changed = previous.length !== next.length || next.some((item, index) =>
            ITEM_FIELDS.some(field => item[field] !== previous[index]?.[field]));
        this._pinned = pinned;
        this._recent = recent;
        this._bytes = bytes;
        return {ok: true, changed, dropped: items.length - next.length};
    }

    _measureContent(content) {
        if (typeof content !== 'string')
            return failure('invalid-content');
        // UTF-8 needs at least one byte per UTF-16 code unit. This early check
        // avoids allocating an encoded buffer for an arbitrarily large input.
        if (content.length > this._maxItemBytes)
            return failure('item-too-large');
        if (content.includes('\0'))
            return failure('invalid-content');
        // TextEncoder replaces lone surrogates, which would make byte accounting
        // disagree with the original string and cannot roundtrip through GJS.
        for (let index = 0; index < content.length; index++) {
            const code = content.charCodeAt(index);
            if (code >= 0xd800 && code <= 0xdbff) {
                const next = content.charCodeAt(++index);
                if (!(next >= 0xdc00 && next <= 0xdfff))
                    return failure('invalid-content');
            } else if (code >= 0xdc00 && code <= 0xdfff) {
                return failure('invalid-content');
            }
        }
        if (content.trim().length === 0)
            return failure('empty-content');
        const bytes = encoder.encode(content).length;
        if (bytes > this._maxItemBytes)
            return failure('item-too-large');
        if (bytes > this._maxBytes)
            return failure('byte-limit');
        return {ok: true, bytes};
    }

    _prune() {
        while (this._recent.length > this._historyLimit || this._bytes > this._maxBytes)
            this._bytes -= this._recent.pop()._bytes;
    }
}
