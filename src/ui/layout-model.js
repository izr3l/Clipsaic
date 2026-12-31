// SPDX-License-Identifier: GPL-3.0-or-later
export function chooseColumns(width, mode = 'masonry') {
    return mode === 'list' ? 1 : Math.max(1, Math.min(4, Math.floor((Math.max(0, width) + 12) / 220)));
}

export function layoutCards(items, {width, columns = 2, gap = 12, mode = 'masonry'} = {}) {
    const count = mode === 'list' ? 1 : Math.max(1, Math.min(4, Math.trunc(columns) || 1));
    const columnWidth = Math.max(0, (Math.max(0, width) - gap * (count - 1)) / count);
    const bottoms = Array(count).fill(0);
    const placements = items.map((item, index) => {
        let column = 0;
        for (let next = 1; next < count; next++) {
            if (bottoms[next] < bottoms[column])
                column = next;
        }
        const height = Math.max(0, Number.isFinite(item.height) ? item.height : 0);
        const placement = {id: item.id, index, column, x: column * (columnWidth + gap),
            y: bottoms[column], width: columnWidth, height};
        bottoms[column] += height + gap;
        return placement;
    });
    return {placements, columns: count, columnWidth, height: placements.length ? Math.max(...bottoms) - gap : 0};
}

export function filterItems(items, query) {
    const needle = String(query ?? '').toLocaleLowerCase();
    return needle ? items.filter(item => item.content.toLocaleLowerCase().includes(needle)) : [...items];
}

export function spatialNeighbor(placements, currentId, direction) {
    const current = placements.find(item => item.id === currentId);
    if (!current)
        return placements[0]?.id ?? null;
    if (!['left', 'right', 'up', 'down'].includes(direction))
        return null;
    const horizontal = direction === 'left' || direction === 'right';
    const positive = direction === 'right' || direction === 'down';
    if (!horizontal) {
        const candidates = placements.filter(candidate => {
            if (candidate.id === current.id)
                return false;
            const vertical = positive
                ? candidate.y >= current.y + current.height - 1
                : candidate.y + candidate.height <= current.y + 1;
            const overlap = Math.min(candidate.x + candidate.width, current.x + current.width) -
                Math.max(candidate.x, current.x);
            return vertical && overlap > 0;
        });
        const aligned = candidates.filter(candidate => Math.abs(candidate.x - current.x) <= 1 &&
            Math.abs(candidate.width - current.width) <= 1);
        let best = null;
        let bestScore = Infinity;
        for (const candidate of aligned.length ? aligned : candidates) {
            const verticalGap = positive ? candidate.y - current.y - current.height
                : current.y - candidate.y - candidate.height;
            const centerGap = Math.abs(candidate.x + candidate.width / 2 - current.x - current.width / 2);
            const score = Math.max(0, verticalGap) + centerGap * 0.2;
            if (score < bestScore) {
                best = candidate.id;
                bestScore = score;
            }
        }
        return best;
    }
    let best = null;
    let bestScore = Infinity;
    for (const candidate of placements) {
        if (candidate.id === currentId)
            continue;
        const dx = candidate.x + candidate.width / 2 - current.x - current.width / 2;
        const dy = candidate.y + candidate.height / 2 - current.y - current.height / 2;
        const primary = horizontal ? dx : dy;
        if (positive ? primary <= 1 : primary >= -1)
            continue;
        const gap = horizontal
            ? Math.max(0, candidate.y - current.y - current.height, current.y - candidate.y - candidate.height)
            : Math.max(0, candidate.x - current.x - current.width, current.x - candidate.x - candidate.width);
        const score = Math.abs(primary) + gap * 4 + Math.abs(horizontal ? dy : dx) * 0.2;
        if (score < bestScore) {
            best = candidate.id;
            bestScore = score;
        }
    }
    return best;
}

export function screenPanelRect({workArea, pointer, width = 520, heightFraction = 0.68}) {
    const margin = Math.min(16, Math.max(0, Math.min(workArea.width, workArea.height) / 8));
    const panelWidth = Math.min(Math.max(1, width), Math.max(0, workArea.width - margin * 2));
    const panelHeight = Math.min(Math.max(240, workArea.height * heightFraction), Math.max(0, workArea.height - margin * 2));
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    return {x: clamp(pointer.x - panelWidth / 2, workArea.x + margin, workArea.x + workArea.width - panelWidth - margin),
        y: clamp(pointer.y + 20, workArea.y + margin, workArea.y + workArea.height - panelHeight - margin),
        width: panelWidth, height: panelHeight};
}
