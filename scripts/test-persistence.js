// SPDX-License-Identifier: GPL-3.0-or-later
// Standalone GJS filesystem integration. Creates only private synthetic fixtures.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {HistoryPersistence} from '../src/core/persistence.js';
import {MAX_FILE_BYTES} from '../src/core/history-schema.js';

const root = GLib.dir_make_tmp('clipsaic-persistence-XXXXXX');
const file = path => Gio.File.new_for_path(path);
const join = (...parts) => GLib.build_filenamev(parts);
const encoder = new TextEncoder();
const fixture = {
    id: 'synthetic-persistence-fixture', type: 'text', mimeType: 'text/plain',
    content: '  Synthetic persistence fixture\nsecond line\n',
    createdAt: '2026-12-30T10:00:00.000Z', lastCopiedAt: '2026-12-30T10:00:00.000Z', pinned: true,
};

function check(condition, message) {
    if (!condition)
        throw new Error(`FAIL ${message}`);
    print(`PASS ${message}`);
}

function write(path, text) {
    file(path).replace_contents(encoder.encode(text), null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

function read(path) {
    const [success, bytes] = file(path).load_contents(null);
    if (!success)
        throw new Error('Synthetic fixture read failed');
    return new TextDecoder().decode(bytes);
}

function mode(path) {
    return file(path).query_info('unix::mode', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)
        .get_attribute_uint32('unix::mode') & 0o7777;
}

function removeTree(directory) {
    const parent = file(directory);
    const info = parent.query_info('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    if (info.get_file_type() === Gio.FileType.DIRECTORY) {
        const children = parent.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        try {
            let child;
            while ((child = children.next_file(null)))
                removeTree(join(directory, child.get_name()));
        } finally {
            children.close(null);
        }
    }
    parent.delete(null);
}

try {
    const directory = join(root, 'history');
    const historyPath = join(directory, 'history.json');
    const errors = [];
    const storage = new HistoryPersistence({directory, onError: code => errors.push(code)});
    check(storage.load().status === 'missing' && !file(directory).query_exists(null), 'missing history does not create storage');
    check(storage.save([fixture]), 'atomic private snapshot saved');
    check(mode(directory) === 0o700 && mode(historyPath) === 0o600, 'directory 0700 and file 0600');
    check(storage.load().items[0].content === fixture.content, 'exact synthetic content restored');
    check(!file(`${historyPath}~`).query_exists(null), 'no backup file created');

    file(historyPath).set_attribute_uint32('unix::mode', 0o666, Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
    check(storage.load().status === 'loaded' && mode(historyPath) === 0o600, 'existing owned file permissions repaired');

    write(historyPath, '{');
    check(storage.load().status === 'invalid' && !storage.save([fixture]) && read(historyPath) === '{',
        'malformed root preserved and writes blocked');
    check(storage.clear() && !file(historyPath).query_exists(null) && storage.save([fixture]), 'explicit clear permits fresh save');

    const future = '{"schemaVersion":2,"items":[]}';
    write(historyPath, future);
    check(storage.load().status === 'unsupported' && !storage.save([fixture]) && read(historyPath) === future,
        'future schema preserved and writes blocked');
    check(storage.clear(), 'future schema can be explicitly cleared');

    write(historyPath, JSON.stringify({schemaVersion: 1, items: [fixture, {id: 'invalid'}]}));
    check(storage.load().status === 'recovered' && storage.load().items.length === 1, 'valid records recovered without rewrite');
    check(JSON.parse(read(historyPath)).items.length === 2, 'load leaves partially damaged source intact');
    check(storage.save([fixture]) && JSON.parse(read(historyPath)).items.length === 1, 'intentional mutation can save recovered records');

    const oversized = file(historyPath).replace(null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    try {
        oversized.seek(MAX_FILE_BYTES, GLib.SeekType.SET, null);
        oversized.write_all(new Uint8Array([0x58]), null);
    } finally {
        oversized.close(null);
    }
    check(storage.load().status === 'invalid' && !storage.save([fixture]), 'oversized on-disk data refused');
    storage.clear();

    file(historyPath).replace_contents(new Uint8Array([0xff]), null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    check(storage.load().status === 'invalid' && !storage.save([fixture]), 'malformed UTF-8 refused');
    storage.clear();

    file(historyPath).make_directory(null);
    check(storage.load().status === 'unavailable' && !storage.save([fixture]) && !storage.clear(), 'non-regular history path refused');
    file(historyPath).delete(null);
    storage.clear();

    const target = join(root, 'unrelated-synthetic.json');
    write(target, 'Synthetic unrelated fixture');
    file(historyPath).make_symbolic_link(target, null);
    check(storage.load().status === 'unavailable' && !storage.save([fixture]) && !storage.clear(), 'history symlink refused');
    check(read(target) === 'Synthetic unrelated fixture', 'symlink target untouched');
    file(historyPath).delete(null);
    storage.clear();

    const linkedDirectory = join(root, 'linked-directory');
    file(linkedDirectory).make_symbolic_link(directory, null);
    const linked = new HistoryPersistence({directory: linkedDirectory});
    check(linked.load().status === 'unavailable' && !linked.save([fixture]), 'directory symlink refused');
    check(errors.every(code => /^[a-z-]+$/.test(code)), 'storage errors expose fixed codes only');
    print('Private persistence integration passed.');
} finally {
    removeTree(root);
}
