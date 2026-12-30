// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';

import {classifyContent} from '../src/core/content-types.js';
import {chooseTextMime, evaluateCapture, hasSuspectedSecret, MAX_CAPTURE_BYTES} from '../src/core/privacy.js';

test('capture preserves meaningful text and whitespace without returning content', () => {
    const content = '  Public fixture\nsecond line\n';
    assert.deepEqual(evaluateCapture(content), {allowed: true, type: 'text', bytes: 29});
    for (const value of ['', ' \t\r\n', '\u00a0'])
        assert.equal(evaluateCapture(value).reason, 'empty');
    assert.equal(evaluateCapture(null).reason, 'invalid-content');
    assert.equal(evaluateCapture('synthetic\0fixture').reason, 'invalid-content');
    assert.equal(evaluateCapture('\ud800').reason, 'invalid-content');
    assert.equal(evaluateCapture('\udc00').reason, 'invalid-content');
});

test('byte limits account for UTF-8 and allow exactly the configured boundary', () => {
    assert.equal(evaluateCapture('a'.repeat(MAX_CAPTURE_BYTES)).allowed, true);
    assert.equal(evaluateCapture('a'.repeat(MAX_CAPTURE_BYTES + 1)).reason, 'oversized');
    assert.equal(evaluateCapture('😀', {maxBytes: 4}).allowed, true);
    assert.equal(evaluateCapture('😀', {maxBytes: 3}).reason, 'oversized');
    assert.equal(evaluateCapture('é', {maxBytes: 1}).reason, 'oversized');
    assert.equal(evaluateCapture('text', {maxBytes: Infinity}).reason, 'invalid-limit');
});

test('conservative secret policy is configurable and does not guess ordinary passwords', () => {
    const synthetic = [
        '-----BEGIN PRIVATE KEY-----\nPUBLIC SYNTHETIC FIXTURE ONLY',
        '-----BEGIN OPENSSH PRIVATE KEY-----\nPUBLIC SYNTHETIC FIXTURE ONLY',
        'Authorization: Bearer ' + 'SyntheticFixture'.repeat(3),
        'ghp_' + 'SyntheticFixture'.repeat(3),
        'github_pat_' + 'SyntheticFixture'.repeat(3),
    ];
    for (const content of synthetic) {
        assert.equal(hasSuspectedSecret(content), true);
        assert.deepEqual(evaluateCapture(content), {allowed: false, reason: 'suspected-secret'});
        assert.equal(evaluateCapture(content, {ignoreSecrets: false}).allowed, true);
    }
    for (const content of ['public documentation', 'password = example', 'Authorization: Basic example', 'ghp_short', '-----BEGIN PUBLIC KEY-----'])
        assert.equal(hasSuspectedSecret(content), false);
});

test('URL classification is portable, conservative and uses the complete trimmed value', () => {
    const urls = [
        'https://example.invalid/clipsaic', ' HTTPS://example.invalid/path?q=yes#part\n',
        'http://localhost:8080/path', 'http://127.0.0.1:80/',
        'https://[2001:db8::1]:443/', 'https://[::1]/',
        'https://user:pass@example.invalid/encoded%20path',
    ];
    for (const value of urls)
        assert.equal(classifyContent(value), 'url');
    const text = [
        'See https://example.invalid', 'https://example.invalid\nsecond line',
        'file:///tmp/example', 'javascript:example', 'https://', 'https://.invalid',
        'https://-invalid.example', 'https://invalid..example', 'https://example.invalid:65536',
        'https://example.invalid:abc', 'https://256.0.0.1', 'https://[:::1]',
        'https://example.invalid/path with spaces', 'https://example.invalid/%zz',
    ];
    for (const value of text)
        assert.equal(classifyContent(value), 'text');
    assert.equal(evaluateCapture(' https://example.invalid\n').type, 'url');
});

test('MIME selection prefers explicit UTF-8 and skips unsupported encodings', () => {
    assert.equal(chooseTextMime(['text/plain', 'UTF8_STRING', 'text/plain;charset=utf-8']), 'text/plain;charset=utf-8');
    assert.equal(chooseTextMime(['text/plain; charset="UTF-8"']), 'text/plain; charset="UTF-8"');
    assert.equal(chooseTextMime(['image/png', 'text/plain;charset=iso-8859-1']), null);
    assert.equal(chooseTextMime([null, 'UTF8_STRING']), 'UTF8_STRING');
    assert.equal(chooseTextMime(null), null);
});
