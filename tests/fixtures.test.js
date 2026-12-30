// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {chooseTextMime, fixtureForContent, FIXTURES} from '../src/core/fixtures.js';

test('fixture gate accepts exact synthetic content and preserves whitespace', () => {
    for (const fixture of FIXTURES)
        assert.equal(fixtureForContent(fixture.content)?.id, fixture.id);
    assert.equal(fixtureForContent(FIXTURES[1].content.trim()), null);
    assert.equal(fixtureForContent('unrecognized synthetic text'), null);
    assert.equal(fixtureForContent(''), null);
});

test('capture prefers explicit UTF-8 and rejects non-text offers', () => {
    assert.equal(chooseTextMime(['text/plain', 'text/plain;charset=utf-8']), 'text/plain;charset=utf-8');
    assert.equal(chooseTextMime(['image/png']), null);
});
