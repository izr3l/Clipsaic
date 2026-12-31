// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import test from 'node:test';
import {chooseColumns, filterItems, layoutCards, screenPanelRect, spatialNeighbor} from '../src/ui/layout-model.js';

function assertInside(rect, area) {
    const epsilon = 1e-9;
    assert.ok(rect.width > 0 && rect.height > 0);
    assert.ok(rect.x >= area.x - epsilon && rect.y >= area.y - epsilon);
    assert.ok(rect.x + rect.width <= area.x + area.width + epsilon);
    assert.ok(rect.y + rect.height <= area.y + area.height + epsilon);
}

test('masonry has independent measured columns, stable logical order, and no input mutation', () => {
    const items = Object.freeze([
        {id: 'a', height: 100}, {id: 'b', height: 40}, {id: 'c', height: 60},
        {id: 'd', height: 20}, {id: 'e', height: 80},
    ].map(Object.freeze));
    const before = structuredClone(items);
    const result = layoutCards(items, {width: 500, columns: 2, gap: 12});
    assert.deepEqual(result.placements.map(({id, column, x, y, height}) => [id, column, x, y, height]), [
        ['a', 0, 0, 0, 100], ['b', 1, 256, 0, 40], ['c', 1, 256, 52, 60],
        ['d', 0, 0, 112, 20], ['e', 1, 256, 124, 80],
    ]);
    assert.equal(result.columnWidth, 244);
    assert.equal(result.height, 204);
    assert.deepEqual(result.placements.map(item => item.index), [0, 1, 2, 3, 4]);
    assert.ok(result.placements.every(item => item.width === 244));
    assert.deepEqual(items, before);
});

test('equal column bottoms break ties left to right deterministically', () => {
    const items = ['a', 'b', 'c', 'd'].map((id, index) => ({id, height: index < 2 ? 100 : 20}));
    const result = layoutCards(items, {width: 500, columns: 2});
    assert.deepEqual(result.placements.map(({id, column, y}) => [id, column, y]), [
        ['a', 0, 0], ['b', 1, 0], ['c', 0, 112], ['d', 1, 112],
    ]);
    assert.deepEqual(layoutCards(items, {width: 500, columns: 2}), result);
});

test('list is a single ordered column and empty layout has no trailing gap', () => {
    const result = layoutCards([{id: 'a', height: 30}, {id: 'b', height: 80}, {id: 'c', height: 20}],
        {width: 320, columns: 4, gap: 10, mode: 'list'});
    assert.equal(result.columns, 1);
    assert.deepEqual(result.placements.map(({x, y, width}) => [x, y, width]), [
        [0, 0, 320], [0, 40, 320], [0, 130, 320],
    ]);
    assert.equal(result.height, 150);
    assert.deepEqual(layoutCards([], {width: 320}).placements, []);
    assert.equal(layoutCards([], {width: 320}).height, 0);
});

test('responsive columns keep normal panels readable and list mode at one', () => {
    assert.deepEqual([0, 320, 427, 428, 520, 647, 648, 867, 868, 5000].map(width => chooseColumns(width)),
        [1, 1, 1, 2, 2, 2, 3, 3, 4, 4]);
    assert.equal(chooseColumns(1040, 'list'), 1);
    assert.equal(layoutCards([{id: 'a', height: 20}], {width: 1040, columns: 8}).columns, 4);
    assert.equal(layoutCards([{id: 'a', height: 20}], {width: 320, columns: 0}).columns, 1);
});

test('search matches hidden full content and pins case-insensitively without changing history', () => {
    const items = Object.freeze([
        {id: 'pin', pinned: true, content: `${'Synthetic preview. '.repeat(80)}Deep-Synthetic-Needle`},
        {id: 'other', pinned: false, content: 'Another public fixture'},
        {id: 'recent', pinned: false, content: 'deep-synthetic-needle in recent history'},
    ].map(Object.freeze));
    const before = structuredClone(items);
    const matches = filterItems(items, 'DEEP-SYNTHETIC-NEEDLE');
    assert.deepEqual(matches.map(item => item.id), ['pin', 'recent']);
    assert.equal(matches[0], items[0]);
    assert.deepEqual(filterItems(items, 'no synthetic match'), []);
    assert.deepEqual(items, before);
    assert.deepEqual(filterItems(items, ''), items);
    assert.notEqual(filterItems(items, ''), items);
    assert.deepEqual(filterItems(items, null), items);
});

test('horizontal arrows choose nearest adjacent centres for variable-height cards', () => {
    const placements = [
        {id: 'tall', x: 0, y: 0, width: 100, height: 200},
        {id: 'upper', x: 112, y: 0, width: 100, height: 40},
        {id: 'middle', x: 112, y: 52, width: 100, height: 80},
        {id: 'lower', x: 112, y: 144, width: 100, height: 60},
    ];
    assert.equal(spatialNeighbor(placements, 'tall', 'right'), 'middle');
    assert.equal(spatialNeighbor(placements, 'middle', 'left'), 'tall');
    assert.equal(spatialNeighbor(placements, 'tall', 'left'), null);
    assert.equal(spatialNeighbor(placements, 'middle', 'right'), null);
});

test('equal spatial distances use stable placement order and missing/invalid targets are safe', () => {
    const current = {id: 'current', x: 0, y: 90, width: 100, height: 20};
    const upper = {id: 'upper', x: 112, y: 50, width: 100, height: 20};
    const lower = {id: 'lower', x: 112, y: 130, width: 100, height: 20};
    assert.equal(spatialNeighbor([current, upper, lower], 'current', 'right'), 'upper');
    assert.equal(spatialNeighbor([current, lower, upper], 'current', 'right'), 'lower');
    assert.equal(spatialNeighbor([current, upper], 'current', 'invalid'), null);
    assert.equal(spatialNeighbor([current, upper], 'missing', 'down'), 'current');
    assert.equal(spatialNeighbor([], 'missing', 'down'), null);
});

test('vertical arrows follow their column instead of crossing a tall first-row card', () => {
    const placements = layoutCards([
        {id: 'a', height: 240}, ...['b', 'c', 'd', 'e', 'f'].map(id => ({id, height: 60})),
    ], {width: 440, columns: 2}).placements;
    assert.equal(placements.find(item => item.id === 'f').column, 0);
    assert.equal(spatialNeighbor(placements, 'a', 'up'), null);
    assert.equal(spatialNeighbor(placements, 'a', 'down'), 'f');
    assert.equal(spatialNeighbor(placements, 'f', 'up'), 'a');
    assert.equal(spatialNeighbor(placements, 'b', 'down'), 'c');
});

test('vertical arrows can cross sections through horizontally overlapping cards', () => {
    const placements = [
        {id: 'wide-pin', x: 0, y: 0, width: 440, height: 60},
        {id: 'left-recent', x: 0, y: 90, width: 214, height: 80},
        {id: 'right-recent', x: 226, y: 90, width: 214, height: 80},
    ];
    assert.equal(spatialNeighbor(placements, 'right-recent', 'up'), 'wide-pin');
    assert.equal(spatialNeighbor(placements, 'wide-pin', 'down'), 'left-recent');
});

test('list navigation stays in logical order and stops at either edge', () => {
    const placements = layoutCards([{id: 'first', height: 20}, {id: 'middle', height: 100}, {id: 'last', height: 20}],
        {width: 400, mode: 'list'}).placements;
    assert.equal(spatialNeighbor(placements, 'first', 'up'), null);
    assert.equal(spatialNeighbor(placements, 'first', 'down'), 'middle');
    assert.equal(spatialNeighbor(placements, 'middle', 'up'), 'first');
    assert.equal(spatialNeighbor(placements, 'middle', 'down'), 'last');
    assert.equal(spatialNeighbor(placements, 'last', 'down'), null);
    assert.equal(spatialNeighbor(placements, 'middle', 'left'), null);
    assert.equal(spatialNeighbor(placements, 'middle', 'right'), null);
});

test('panel stays near the cursor inside an offset work area without mutating it', () => {
    const area = {x: 1920, y: 32, width: 1280, height: 968};
    const before = {...area};
    const rect = screenPanelRect({workArea: area, pointer: {x: 2500, y: 300}});
    assert.deepEqual(rect, {x: 2240, y: 320, width: 520, height: 968 * 0.68});
    assertInside(rect, area);
    assert.deepEqual(area, before);
});

test('all pointer edges clamp to the usable area including negative-coordinate monitors', () => {
    const area = {x: -1600, y: 48, width: 1600, height: 852};
    for (const pointer of [{x: -9999, y: -9999}, {x: 9999, y: -9999}, {x: -9999, y: 9999}, {x: 9999, y: 9999}]) {
        const rect = screenPanelRect({workArea: area, pointer, width: 1040});
        assertInside(rect, area);
        assert.ok(rect.x >= area.x + 16 && rect.y >= area.y + 16);
        assert.ok(rect.x + rect.width <= area.x + area.width - 16 + 1e-9);
        assert.ok(rect.y + rect.height <= area.y + area.height - 16 + 1e-9);
    }
});

test('tiny monitors reduce panel dimensions without escaping work-area bounds', () => {
    const area = {x: -90, y: -70, width: 80, height: 60};
    const rect = screenPanelRect({workArea: area, pointer: {x: 100, y: 100}, width: 1040});
    assert.equal(rect.width, 65);
    assert.equal(rect.height, 45);
    assertInside(rect, area);
    const smallest = {x: 5, y: 10, width: 1, height: 1};
    assertInside(screenPanelRect({workArea: smallest, pointer: {x: 100, y: 100}}), smallest);
});
