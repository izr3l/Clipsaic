// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {chooseTextMime, MAX_CAPTURE_BYTES, SENSITIVE_MIME} from './privacy.js';

export class ClipboardMonitor {
    constructor({onChange, onCapture, paused = false}) {
        this._onChange = onChange;
        this._onCapture = onCapture;
        this._selection = global.display.get_selection();
        this._generation = 0;
        this._alive = true;
        this.paused = paused;
        this.state = paused ? 'Recording paused' : 'Waiting for a new copy';
        this.stats = {
            clipboardEvents: 0, primaryIgnored: 0, ownerLost: 0,
            accepted: 0, filteredSkipped: 0, sensitiveSkipped: 0,
            unsupportedSkipped: 0, oversizedSkipped: 0, readErrors: 0,
            timeouts: 0, internalSourcesIgnored: 0,
        };
        this._signalId = this._selection.connect('owner-changed',
            (_selection, type, source) => this._ownerChanged(type, source));
        // Extension-manager mode changes can wait behind other extensions.
        // Stop reads synchronously at the lock boundary rather than waiting
        // for the user-only extension lifecycle to call disable().
        this._sessionSignalId = Main.sessionMode.connect('updated', () => this._sessionUpdated());
        // No initial read: enable/unlock/resume must not backfill the clipboard.
    }

    get pending() {
        return this._cancellable !== null && this._cancellable !== undefined;
    }

    setPaused(paused) {
        this.paused = paused;
        this._cancelRead();
        this.state = paused ? 'Recording paused' : 'Waiting for a new copy';
        this._onChange();
    }

    destroy() {
        if (!this._alive)
            return;
        this._alive = false;
        Main.sessionMode.disconnect(this._sessionSignalId);
        this._sessionSignalId = 0;
        this._selection.disconnect(this._signalId);
        this._cancelRead();
        this._onChange = null;
        this._onCapture = null;
        this._selection = null;
    }

    _cancelRead() {
        this._generation++;
        this._cancellable?.cancel();
        this._cancellable = null;
    }

    _sessionUpdated() {
        if (!this._alive)
            return;
        if (Main.sessionMode.isLocked) {
            this._cancelRead();
            this.state = 'Recording suspended while locked';
        } else {
            // Unlocking changes only the fixed status. It must never request
            // content copied during the locked interval or change pause mode.
            this.state = this.paused ? 'Recording paused' : 'Waiting for a new copy';
        }
        this._onChange();
    }

    _ownerChanged(type, source) {
        if (type !== Meta.SelectionType.SELECTION_CLIPBOARD) {
            if (type === Meta.SelectionType.SELECTION_PRIMARY)
                this.stats.primaryIgnored++;
            return;
        }
        this._cancelRead();
        if (!this._alive || this.paused || Main.sessionMode.isLocked)
            return;
        this.stats.clipboardEvents++;
        if (!source) {
            this.stats.ownerLost++;
            this.state = 'Clipboard owner unavailable';
            this._onChange();
            return;
        }
        // Shell's clipboard cache can re-offer text without the original marker.
        // Also excludes our own St.Clipboard restorations from capture.
        if (source instanceof Meta.SelectionSourceMemory) {
            this.stats.internalSourcesIgnored++;
            this.state = 'Shell-owned clipboard cache ignored';
            this._onChange();
            return;
        }
        let mimetypes;
        try {
            mimetypes = source.get_mimetypes();
        } catch {
            this.stats.readErrors++;
            this.state = 'Clipboard formats unavailable';
            this._onChange();
            return;
        }
        if (mimetypes.includes(SENSITIVE_MIME)) {
            this.stats.sensitiveSkipped++;
            this.state = 'Sensitive-marked clipboard skipped';
            this._onChange();
            return;
        }
        const mime = chooseTextMime(mimetypes);
        if (!mime) {
            this.stats.unsupportedSkipped++;
            this.state = 'Unsupported clipboard format skipped';
            this._onChange();
            return;
        }
        this._capture(source, mime);
    }

    async _capture(source, mime) {
        const generation = this._generation;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        const current = () => this._alive && !this.paused && !Main.sessionMode.isLocked &&
            generation === this._generation;
        let stream = null;
        let timedOut = false;
        let timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            timeoutId = 0;
            timedOut = true;
            cancellable.cancel();
            return GLib.SOURCE_REMOVE;
        });
        try {
            stream = await new Promise((resolve, reject) => {
                source.read_async(mime, cancellable, (owner, result) => {
                    try { resolve(owner.read_finish(result)); } catch (error) { reject(error); }
                });
            });
            const chunks = [];
            let size = 0;
            while (current()) {
                const bytes = await new Promise((resolve, reject) => {
                    stream.read_bytes_async(Math.min(8192, MAX_CAPTURE_BYTES + 1 - size),
                        GLib.PRIORITY_DEFAULT, cancellable, (input, result) => {
                            try { resolve(input.read_bytes_finish(result)); } catch (error) { reject(error); }
                        });
                });
                if (!current())
                    return;
                if (bytes.get_size() === 0)
                    break;
                size += bytes.get_size();
                if (size > MAX_CAPTURE_BYTES) {
                    this.stats.oversizedSkipped++;
                    this.state = 'Oversized clipboard skipped';
                    return;
                }
                chunks.push(bytes.toArray());
            }
            if (!current())
                return;
            const data = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) {
                data.set(chunk, offset);
                offset += chunk.length;
            }
            const content = new TextDecoder('utf-8', {fatal: true}).decode(data);
            const outcome = this._onCapture(content);
            if (outcome.ok) {
                this.stats.accepted++;
                this.state = 'Clipboard recorded';
            } else {
                this.stats.filteredSkipped++;
                this.state = outcome.reason === 'suspected-secret' ? 'Suspected secret skipped' : 'Clipboard item skipped';
            }
        } catch {
            if (current()) {
                if (timedOut) {
                    this.stats.timeouts++;
                    this.state = 'Clipboard read timed out';
                } else {
                    this.stats.readErrors++;
                    this.state = 'Clipboard read unavailable';
                }
            }
        } finally {
            if (timeoutId)
                GLib.Source.remove(timeoutId);
            if (stream) {
                // Close asynchronously even after cancellation; never block Shell.
                stream.close_async(GLib.PRIORITY_DEFAULT, null, (input, result) => {
                    try { input.close_finish(result); } catch { /* no sensitive error logging */ }
                });
            }
            if (current()) {
                this._cancellable = null;
                this._onChange();
            }
        }
    }
}

