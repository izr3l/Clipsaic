// SPDX-License-Identifier: GPL-3.0-or-later
import {classifyContent} from './content-types.js';

export const MAX_CAPTURE_BYTES = 64 * 1024;
export const SENSITIVE_MIME = 'x-kde-passwordManagerHint';

export function chooseTextMime(mimetypes) {
    if (!Array.isArray(mimetypes))
        return null;
    const offered = mimetypes.filter(mime => typeof mime === 'string');
    return offered.find(mime => /^text\/plain;\s*charset=(?:utf-8|"utf-8")$/iu.test(mime)) ??
        offered.find(mime => mime === 'UTF8_STRING') ??
        offered.find(mime => /^text\/plain$/iu.test(mime)) ?? null;
}

// Optional heuristic policy, enabled by default in Phase 1. It is not a guarantee:
// plain passwords, unmarked tokens and many other secret types will not match.
// Copied documentation containing these shapes can produce false positives.
// GitHub prefixes: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github
export function hasSuspectedSecret(content) {
    if (typeof content !== 'string')
        return false;
    return /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/u.test(content) ||
        /(?:^|\n)[ \t]*authorization[ \t]*:[ \t]*bearer[ \t]+[a-z\d._~+/-]{20}/iu.test(content) ||
        /(?:^|[^a-z\d_])(?:gh[pousr]_|github_pat_)[a-z\d_.-]{20}/iu.test(content);
}

export function evaluateCapture(content, {ignoreSecrets = true, maxBytes = MAX_CAPTURE_BYTES} = {}) {
    if (typeof content !== 'string')
        return {allowed: false, reason: 'invalid-content'};
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > MAX_CAPTURE_BYTES)
        return {allowed: false, reason: 'invalid-limit'};
    if (!content.trim())
        return {allowed: false, reason: 'empty'};
    if (content.includes('\0') || !isWellFormedUnicode(content))
        return {allowed: false, reason: 'invalid-content'};
    // UTF-8 byte length is never smaller than UTF-16 length for valid text.
    // Avoid allocating an encoded copy when the input is obviously too large.
    if (content.length > maxBytes)
        return {allowed: false, reason: 'oversized'};
    const bytes = new TextEncoder().encode(content).length;
    if (bytes > maxBytes)
        return {allowed: false, reason: 'oversized'};
    if (ignoreSecrets && hasSuspectedSecret(content))
        return {allowed: false, reason: 'suspected-secret'};
    return {allowed: true, type: classifyContent(content), bytes};
}

function isWellFormedUnicode(content) {
    for (let index = 0; index < content.length; index++) {
        const code = content.charCodeAt(index);
        if (code >= 0xd800 && code <= 0xdbff) {
            const next = content.charCodeAt(++index);
            if (!(next >= 0xdc00 && next <= 0xdfff))
                return false;
        } else if (code >= 0xdc00 && code <= 0xdfff) {
            return false;
        }
    }
    return true;
}
