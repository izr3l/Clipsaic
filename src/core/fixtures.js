// SPDX-License-Identifier: GPL-3.0-or-later
// Public synthetic data only. Never substitute personal clipboard content.
export const FIXTURES = Object.freeze([
    {id: 'text', content: 'Clipsaic Phase 0 fixture: plain text'},
    {id: 'multiline', content: 'Clipsaic Phase 0 fixture:\n  meaningful spaces\nsecond line\n'},
    {id: 'url', content: 'https://example.invalid/clipsaic-phase-0'},
    {id: 'note', content: 'A public synthetic note for the Phase 1 history engine.'},
    {id: 'four', content: 'Synthetic history entry four'},
    {id: 'five', content: 'Synthetic history entry five'},
    {id: 'six', content: 'Synthetic history entry six'},
    {id: 'secret', content: 'Authorization: Bearer SYNTHETIC_FIXTURE_NOT_A_REAL_TOKEN_0123456789'},
    {id: 'empty', content: '\n  \t'},
    {id: 'long', content: 'A long synthetic note for the masonry preview.\n'.repeat(24) + 'Hidden search needle beyond the card preview.'},
    {id: 'terminal', content: 'Clipsaic Phase 3 terminal fixture\n  meaningful spaces\nsecond line'},
    {id: 'terminal-lf', content: 'Clipsaic Phase 3 terminal fixture\n  meaningful spaces\nsecond line\n'},
]);

export {SENSITIVE_MIME, MAX_CAPTURE_BYTES, chooseTextMime} from './privacy.js';

export function fixtureForContent(content) {
    return FIXTURES.find(fixture => fixture.content === content) ?? null;
}

