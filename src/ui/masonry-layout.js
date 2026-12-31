// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import {chooseColumns, layoutCards} from './layout-model.js';

export const MasonryLayout = GObject.registerClass(class MasonryLayout extends Clutter.LayoutManager {
    _init(mode = 'masonry') {
        super._init();
        this.mode = mode;
    }

    _measure(container, width) {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const columns = chooseColumns(width / scale, this.mode);
        const gap = 12 * scale;
        const columnWidth = Math.max(1, Math.floor((width - gap * (columns - 1)) / columns));
        const children = container.get_children().filter(child => child.visible);
        const measured = children.map(child => ({id: child._clipsaicId,
            height: Math.ceil(child.get_preferred_height(columnWidth)[1])}));
        return {children, model: layoutCards(measured, {width, columns, gap, mode: this.mode})};
    }

    vfunc_get_preferred_width(_container, _forHeight) { return [0, 480]; }

    vfunc_get_preferred_height(container, width) {
        if (width <= 0)
            return [0, 0];
        const {model} = this._measure(container, width);
        return [model.height, model.height];
    }

    vfunc_allocate(container, box) {
        const [width] = box.get_size();
        const {children, model} = this._measure(container, width);
        model.placements.forEach((placement, index) => {
            const allocation = new Clutter.ActorBox();
            allocation.set_origin(Math.floor(placement.x), Math.floor(placement.y));
            allocation.set_size(Math.floor(placement.width), Math.ceil(placement.height));
            children[index].allocate(allocation);
        });
        container._clipsaicColumns = model.columns;
    }
});
