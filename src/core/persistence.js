// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {decodeHistory, encodeHistory, MAX_FILE_BYTES} from './history-schema.js';

const FLAGS = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
const ATTRIBUTES = 'standard::type,standard::is-symlink,standard::size,unix::uid,unix::mode,unix::nlink';

function isMissing(error) {
    return error.matches?.(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND) ?? false;
}

// No backup files are created. Invalid/future roots are preserved in place and
// cannot be replaced until an explicit clear. Individual valid records can be
// recovered in memory; only a later intentional save replaces that document.
export class HistoryPersistence {
    constructor({directory = GLib.build_filenamev([GLib.get_user_data_dir(), 'clipsaic']), onError = () => {}} = {}) {
        this.directory = directory;
        this._onError = onError;
        this._uid = new Gio.Credentials().get_unix_user();
        this._loaded = false;
        this._writable = true;
        this._file = Gio.File.new_for_path(GLib.build_filenamev([directory, 'history.json']));
    }

    get writable() {
        return this._writable;
    }

    load() {
        this._loaded = true;
        try {
            if (!this._ensureDirectory(false)) {
                this._writable = true;
                return {items: [], status: 'missing'};
            }
            const info = this._fileInfo();
            if (!info) {
                this._writable = true;
                return {items: [], status: 'missing'};
            }
            if (info.get_size() > MAX_FILE_BYTES) {
                this._writable = false;
                this._onError('storage-invalid-data');
                return {items: [], status: 'invalid'};
            }
            const stream = this._file.read(null);
            let text;
            try {
                const chunks = [];
                let size = 0;
                while (size <= MAX_FILE_BYTES) {
                    const bytes = stream.read_bytes(Math.min(65536, MAX_FILE_BYTES + 1 - size), null);
                    if (bytes.get_size() === 0)
                        break;
                    size += bytes.get_size();
                    if (size > MAX_FILE_BYTES) {
                        this._writable = false;
                        this._onError('storage-invalid-data');
                        return {items: [], status: 'invalid'};
                    }
                    chunks.push(bytes.toArray());
                }
                const data = new Uint8Array(size);
                let offset = 0;
                for (const chunk of chunks) {
                    data.set(chunk, offset);
                    offset += chunk.length;
                }
                try {
                    text = new TextDecoder('utf-8', {fatal: true}).decode(data);
                } catch {
                    this._writable = false;
                    this._onError('storage-invalid-data');
                    return {items: [], status: 'invalid'};
                }
            } finally {
                stream.close(null);
            }
            const result = decodeHistory(text);
            this._writable = ['loaded', 'recovered'].includes(result.status);
            if (!this._writable)
                this._onError(result.status === 'unsupported' ? 'storage-unsupported-version' : 'storage-invalid-data');
            return result;
        } catch {
            this._writable = false;
            this._onError('storage-unavailable');
            return {items: [], status: 'unavailable'};
        }
    }

    save(items) {
        if (!this._loaded)
            this.load();
        if (!this._writable) {
            this._onError('storage-protected-data');
            return false;
        }
        const text = encodeHistory(items);
        if (text === null) {
            this._onError('storage-invalid-snapshot');
            return false;
        }
        try {
            this._ensureDirectory(true);
            this._fileInfo();
            const [success] = this._file.replace_contents(new TextEncoder().encode(text), null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            if (!success)
                throw new Error('storage-write-failed');
            this._fileInfo();
            return true;
        } catch {
            this._onError('storage-write-failed');
            return false;
        }
    }

    clear() {
        try {
            if (this._ensureDirectory(false) && this._fileInfo())
                this._file.delete(null);
            this._loaded = true;
            this._writable = true;
            return true;
        } catch {
            this._onError('storage-clear-failed');
            return false;
        }
    }

    _query(file) {
        try {
            return file.query_info(ATTRIBUTES, FLAGS, null);
        } catch (error) {
            if (isMissing(error))
                return null;
            throw error;
        }
    }

    _ensureDirectory(create) {
        if (typeof this.directory !== 'string' || !GLib.path_is_absolute(this.directory) ||
            GLib.canonicalize_filename(this.directory, null) !== this.directory || this.directory === '/')
            throw new Error('storage-unsafe-directory');
        const parts = this.directory.split('/').filter(Boolean);
        let path = '';
        for (let i = 0; i < parts.length; i++) {
            path += `/${parts[i]}`;
            const file = Gio.File.new_for_path(path);
            let info = this._query(file);
            if (!info) {
                if (!create)
                    return false;
                file.make_directory(null);
                file.set_attribute_uint32('unix::mode', 0o700, FLAGS, null);
                info = this._query(file);
            }
            if (info.get_is_symlink() || info.get_file_type() !== Gio.FileType.DIRECTORY ||
                !info.has_attribute('unix::mode') || !info.has_attribute('unix::uid'))
                throw new Error('storage-unsafe-directory');
            const mode = info.get_attribute_uint32('unix::mode');
            if (i === parts.length - 1) {
                if (info.get_attribute_uint32('unix::uid') !== this._uid)
                    throw new Error('storage-unowned-directory');
                if ((mode & 0o7777) !== 0o700)
                    file.set_attribute_uint32('unix::mode', 0o700, FLAGS, null);
            } else if ((mode & 0o022) !== 0 && (mode & 0o1000) === 0) {
                // Shared writable ancestors need sticky-directory protection.
                throw new Error('storage-unsafe-directory');
            }
        }
        return true;
    }

    _fileInfo() {
        const info = this._query(this._file);
        if (!info)
            return null;
        if (info.get_is_symlink() || info.get_file_type() !== Gio.FileType.REGULAR ||
            !info.has_attribute('unix::uid') || !info.has_attribute('unix::mode') ||
            info.get_attribute_uint32('unix::uid') !== this._uid ||
            (info.has_attribute('unix::nlink') && info.get_attribute_uint32('unix::nlink') !== 1))
            throw new Error('storage-unsafe-file');
        if ((info.get_attribute_uint32('unix::mode') & 0o7777) !== 0o600)
            this._file.set_attribute_uint32('unix::mode', 0o600, FLAGS, null);
        return info;
    }
}
