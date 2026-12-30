// SPDX-License-Identifier: GPL-3.0-or-later

// Preview classification is deliberately conservative and never changes content.
// This parser uses no browser URL global, which is not available in all GJS versions.
export function classifyContent(content) {
    if (typeof content !== 'string')
        return 'text';
    const value = content.trim();
    if (/[\u0000-\u0020\u007f-\u009f<>"\\^`{|}]/u.test(value) || /%(?![\da-f]{2})/iu.test(value))
        return 'text';
    const match = /^https?:\/\/([^/?#]+)(?:[/?#].*)?$/iu.exec(value);
    if (!match)
        return 'text';
    let authority = match[1];
    const separator = authority.lastIndexOf('@');
    if (separator >= 0) {
        const userinfo = authority.slice(0, separator);
        if (!/^[\w.!$&'()*+,;=:%~-]+$/u.test(userinfo))
            return 'text';
        authority = authority.slice(separator + 1);
    }
    let host;
    let port;
    if (authority.startsWith('[')) {
        const bracket = authority.indexOf(']');
        if (bracket < 0 || !isIPv6(authority.slice(1, bracket)))
            return 'text';
        host = authority.slice(0, bracket + 1);
        const suffix = authority.slice(bracket + 1);
        if (suffix && !suffix.startsWith(':'))
            return 'text';
        port = suffix ? suffix.slice(1) : undefined;
    } else {
        const parts = authority.split(':');
        if (parts.length > 2)
            return 'text';
        [host, port] = parts;
        if (!isHostname(host))
            return 'text';
    }
    if (!host || (port !== undefined && (!/^\d{1,5}$/u.test(port) || Number(port) > 65535)))
        return 'text';
    return 'url';
}

function isHostname(host) {
    if (!host || host.length > 253)
        return false;
    if (/^\d+(?:\.\d+){3}$/u.test(host))
        return host.split('.').every(part => /^(?:0|[1-9]\d{0,2})$/u.test(part) && Number(part) <= 255);
    const labels = host.replace(/\.$/u, '').split('.');
    // Numeric final labels have special IP parsing rules; leave those as text.
    if (/^\d+$/u.test(labels.at(-1)))
        return false;
    return labels.every(label => label.length > 0 && label.length <= 63 &&
        /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/iu.test(label));
}

function isIPv6(host) {
    if (!/^[a-f\d:]+$/iu.test(host))
        return false;
    const compressed = host.includes('::');
    if (host.indexOf('::') !== host.lastIndexOf('::'))
        return false;
    const groups = host.split(':');
    if (!compressed && groups.length !== 8)
        return false;
    if (compressed && groups.filter(Boolean).length >= 8)
        return false;
    if (!compressed && groups.some(group => !group))
        return false;
    return groups.every(group => group.length === 0 || /^[a-f\d]{1,4}$/iu.test(group)) &&
        (!host.startsWith(':') || host.startsWith('::')) &&
        (!host.endsWith(':') || host.endsWith('::')) && !host.includes(':::');
}
