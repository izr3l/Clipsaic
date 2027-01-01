// SPDX-License-Identifier: GPL-3.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {createCard} from './card.js';
import {MasonryLayout} from './masonry-layout.js';
import {chooseColumns, filterItems, screenPanelRect, spatialNeighbor} from './layout-model.js';

function iconButton(icon, label, action) {
    const button = new St.Button({style_class: 'clipsaic-action', accessible_name: label,
        can_focus: true, track_hover: true, child: new St.Icon({icon_name: icon, icon_size: 16})});
    button._clipsaicAction = true;
    button.connect('clicked', action);
    return button;
}

function textButton(label, action) {
    const button = new St.Button({label, style_class: 'clipsaic-action', accessible_name: label,
        can_focus: true, track_hover: true});
    button._clipsaicAction = true;
    button.connect('clicked', action);
    return button;
}

export class HistoryOverlay {
    constructor(settings, actions) {
        this._settings = settings;
        this._actions = actions;
        this._isOpen = false;
        this._dirty = true;
        this._cards = new Map();
        this._resultIds = [];
        this._selectedId = null;
        this._query = '';
        this._tooltipButtons = new WeakSet();
        this._info = {counts: {pinned: 0, recent: 0}, paused: false, status: ''};
        this._actor = new St.Widget({style_class: 'popup-menu', reactive: true,
            layout_manager: new Clutter.FixedLayout(), visible: false});
        this._actor.add_constraint(new Clutter.BindConstraint({source: global.stage, coordinate: Clutter.BindCoordinate.ALL}));
        this._backdrop = new St.Button({style_class: 'clipsaic-backdrop', can_focus: false,
            accessible_name: 'Close clipboard'});
        this._backdrop.add_constraint(new Clutter.BindConstraint({source: this._actor, coordinate: Clutter.BindCoordinate.ALL}));
        this._backdrop.connect('clicked', () => this.close());
        this._actor.add_child(this._backdrop);
        this._panel = new St.BoxLayout({style_class: 'popup-menu-content clipsaic-panel',
            orientation: Clutter.Orientation.VERTICAL, reactive: true});
        this._actor.add_child(this._panel);
        this._buildHeader();
        this._buildBrowse();
        this._tooltip = new St.Label({style_class: 'dash-label clipsaic-tooltip',
            reactive: false, visible: false});
        this._tooltip.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        this._actor.add_child(this._tooltip);
        this._tooltipScrollSignal = this._scroll.vadjustment.connect('notify::value', () => this._hideTooltip());
        this._keyController = new Clutter.KeyController();
        this._keyController.connect('key-press', () => this._onKey());
        this._actor.add_action_full('clipsaic-keyboard', Clutter.EventPhase.CAPTURE, this._keyController);
        global.focus_manager.add_group(this._panel);
        Main.uiGroup.add_child(this._actor);
        this._monitorSignal = Main.layoutManager.connect('monitors-changed', () => {
            if (this._isOpen) { this._position(); this.historyChanged(); }
        });
        this._themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._scaleSignal = this._themeContext.connect('notify::scale-factor', () => this.settingsChanged('panel-width'));
        this._appearanceSignal = this._themeContext.connect('changed', () => this._syncAppearance());
        this._syncAppearance();
    }

    get isOpen() { return this._isOpen; }

    _mode() { return this._settings.get_string('layout-mode'); }

    _watchTooltip(button) {
        if (this._tooltipButtons.has(button))
            return;
        this._tooltipButtons.add(button);
        const update = actor => {
            if (actor.hover || actor.has_key_focus())
                this._queueTooltip(actor);
            else if (this._tooltipButton === actor)
                this._hideTooltip();
        };
        button.connect('notify::hover', update);
        button.connect('key-focus-in', update);
        button.connect('key-focus-out', update);
        button.connect('notify::mapped', actor => {
            if (!actor.mapped && this._tooltipButton === actor)
                this._hideTooltip();
        });
        button.connect('notify::accessible-name', actor => {
            if (this._tooltipButton === actor && this._tooltip?.visible)
                this._showTooltip(actor);
        });
        button.connect('destroy', actor => {
            if (this._tooltipButton === actor)
                this._hideTooltip();
        });
    }

    _queueTooltip(button) {
        this._hideTooltip();
        if (!this._isOpen || !button.mapped)
            return;
        this._tooltipButton = button;
        this._tooltipId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
            this._tooltipId = 0;
            if (this._isOpen && button.mapped && (button.hover || button.has_key_focus()))
                this._showTooltip(button);
            return GLib.SOURCE_REMOVE;
        });
    }

    _showTooltip(button) {
        const text = button.accessible_name;
        const [x, y] = button.get_transformed_position();
        const [width, height] = button.get_transformed_size();
        if (!text || !this._tooltip || ![x, y, width, height].every(Number.isFinite))
            return;
        const index = Main.layoutManager.monitors.findIndex(monitor => x + width / 2 >= monitor.x &&
            y + height / 2 >= monitor.y && x + width / 2 < monitor.x + monitor.width &&
            y + height / 2 < monitor.y + monitor.height);
        if (index < 0)
            return;
        const area = Main.layoutManager.getWorkAreaForMonitor(index);
        const margin = Math.min(8 * St.ThemeContext.get_for_stage(global.stage).scale_factor,
            Math.max(0, Math.min(area.width, area.height) / 8));
        this._tooltip.set_text(text);
        this._tooltip.set_width(-1);
        this._tooltip.set_height(-1);
        const tooltipWidth = Math.min(this._tooltip.get_preferred_width(-1)[1], Math.max(0, area.width - margin * 2));
        const tooltipHeight = Math.min(this._tooltip.get_preferred_height(tooltipWidth)[1], Math.max(0, area.height - margin * 2));
        const left = Math.max(area.x + margin, Math.min(area.x + area.width - tooltipWidth - margin,
            x + (width - tooltipWidth) / 2));
        const below = y + height + margin;
        const top = below + tooltipHeight <= area.y + area.height - margin
            ? below : Math.max(area.y + margin, y - tooltipHeight - margin);
        this._tooltip.set_size(tooltipWidth, tooltipHeight);
        this._tooltip.set_position(Math.round(left), Math.round(top));
        this._tooltip.show();
    }

    _hideTooltip() {
        if (this._tooltipId)
            GLib.Source.remove(this._tooltipId);
        this._tooltipId = 0;
        this._tooltipButton = null;
        this._tooltip?.hide();
        this._tooltip?.set_text('');
    }

    _syncAppearance() {
        if (Main.getStyleVariant() === 'light')
            this._panel.add_style_class_name('clipsaic-light');
        else
            this._panel.remove_style_class_name('clipsaic-light');
    }

    _buildHeader() {
        const header = new St.BoxLayout({style_class: 'clipsaic-header', x_expand: true});
        const title = new St.Label({text: 'Clipsaic', style_class: 'clipsaic-title', x_expand: true,
            y_align: Clutter.ActorAlign.CENTER});
        title.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        header.add_child(title);
        this._pauseButton = iconButton('media-playback-pause-symbolic', 'Pause recording',
            () => this._actions.setPaused(!this._info.paused));
        this._layoutButton = iconButton('view-list-symbolic', 'Switch to list', () => {
            this._settings.set_string('layout-mode', this._mode() === 'list' ? 'masonry' : 'list');
        });
        for (const button of [this._pauseButton, this._layoutButton,
            iconButton('emblem-system-symbolic', 'Preferences', () => { this.close(); this._actions.openPreferences(); }),
            iconButton('window-close-symbolic', 'Close clipboard', () => this.close())]) {
            header.add_child(button);
            this._watchTooltip(button);
        }
        this._panel.add_child(header);
    }

    _buildBrowse() {
        this._browse = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL,
            x_expand: true, y_expand: true, style: 'spacing: 12px; min-height: 0;'});
        const searchRow = new St.BoxLayout({x_expand: true, style: 'spacing: 8px;'});
        this._entry = new St.Entry({style_class: 'search-entry clipsaic-search', hint_text: 'Search clipboard…',
            accessible_name: 'Search clipboard', can_focus: true, x_expand: true});
        this._entryText = this._entry.clutter_text;
        this._entryText.activatable = false;
        this._clearSearch = iconButton('edit-clear-symbolic', 'Clear search', () => this.setSearch(''));
        this._watchTooltip(this._clearSearch);
        this._clearSearch.reactive = false;
        this._clearSearch.can_focus = false;
        this._clearSearch.opacity = 90;
        this._entryText.connect('text-changed', () => {
            this._query = this._entry.get_text();
            this._clearSearch.reactive = Boolean(this._query);
            this._clearSearch.can_focus = Boolean(this._query);
            this._clearSearch.opacity = this._query ? 255 : 90;
            this._queueRender(60);
        });
        const controller = new Clutter.KeyController();
        controller.connect('key-press', () => this._onEntryKey(controller));
        this._entryText.add_action_full('clipsaic-search-keyboard', Clutter.EventPhase.CAPTURE, controller);
        searchRow.add_child(this._entry);
        searchRow.add_child(this._clearSearch);
        this._browse.add_child(searchRow);
        this._content = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL,
            x_expand: true, style: 'spacing: 12px;'});
        this._scroll = new St.ScrollView({style_class: 'clipsaic-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
            child: this._content, style: 'min-height: 0;'});
        this._browse.add_child(this._scroll);
        const footer = new St.BoxLayout({style_class: 'clipsaic-footer', x_expand: true});
        this._status = new St.Label({text: '', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._status.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
        footer.add_child(this._status);
        footer.add_child(textButton('Clear recent', () => this._actions.clearRecent()));
        footer.add_child(textButton('Clear all…', () => this.confirmClearAll()));
        this._browse.add_child(footer);
        const hints = new St.Label({text: '↑ ↓ ← → Move · Enter Copy · Space Preview · Esc Close', style_class: 'clipsaic-footer'});
        hints.clutter_text.set_line_wrap(true);
        this._browse.add_child(hints);
        this._panel.add_child(this._browse);
    }

    toggle() {
        if (this._isOpen) { this.close(); return; }
        if (Main.sessionMode.isLocked)
            return;
        this._previousWindow = global.display.focus_window;
        this._openedInOverview = Main.overview.visible;
        this._isOpen = true;
        this._actor.show();
        if (!this._position())
            return;
        this._grab = Main.pushModal(this._actor, {actionMode: Shell.ActionMode.POPUP});
        this._entry.set_text('');
        this._query = '';
        this._dirty = true;
        this._render();
        this._entryText.grab_key_focus();
        this._actor.remove_all_transitions();
        if (St.Settings.get().enable_animations && !St.Settings.get().reduced_motion) {
            this._actor.opacity = 0;
            this._actor.ease({opacity: 255, duration: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        } else {
            this._actor.opacity = 255;
        }
    }

    close() {
        if (!this._isOpen)
            return;
        this._hideTooltip();
        this._destroyContext();
        this._isOpen = false;
        this._cancelScheduled();
        this._closePreview(false);
        this._entry.set_text('');
        this._query = '';
        this._content.destroy_all_children();
        this._cards.clear();
        this._resultIds = [];
        this._pinnedGrid = null;
        this._recentGrid = null;
        this._dirty = true;
        this._actor.remove_all_transitions();
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;
        this._actor.hide();
        if (!this._openedInOverview && !Main.sessionMode.isLocked && this._previousWindow?.get_compositor_private())
            Main.activateWindow(this._previousWindow, global.display.get_current_time_roundtrip());
        this._previousWindow = null;
    }

    _position() {
        const monitors = Main.layoutManager.monitors;
        if (!monitors.length) { this.close(); return false; }
        const [x, y] = global.get_pointer();
        const index = monitors.findIndex(monitor => x >= monitor.x && y >= monitor.y &&
            x < monitor.x + monitor.width && y < monitor.y + monitor.height);
        const workArea = Main.layoutManager.getWorkAreaForMonitor(index < 0 ? Main.layoutManager.primaryIndex : index);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const bounds = screenPanelRect({workArea, pointer: {x, y}, width: this._settings.get_uint('panel-width') * scale});
        this._panel.set_position(bounds.x, bounds.y);
        this._panel.set_size(bounds.width, bounds.height);
        return true;
    }

    update(info) {
        this._info = info;
        const ordinary = `${info.counts.recent} recent · ${info.counts.pinned}/5 pinned${info.persistence ? '' : ' · Session only'}`;
        const notices = new Map([
            ['Suspected secret skipped', 'Sensitive-looking content skipped'],
            ['Sensitive-marked clipboard skipped', 'Sensitive content skipped'],
            ['Oversized clipboard skipped', 'Item exceeds the text size limit'],
            ['Clipboard read timed out', 'Clipboard read timed out'],
            ['Clipboard read unavailable', 'Clipboard item unavailable'],
            ['Unsupported clipboard format skipped', 'Text and URLs only'],
        ]);
        this._status.text = info.paused ? 'Recording paused'
            : info.status.includes('needs attention') ? 'Saved history needs attention'
                : info.status.startsWith('Shortcut unavailable') ? 'Shortcut unavailable; use the icon'
                    : notices.get(info.status) ?? ordinary;
        this._pauseButton.child.icon_name = info.paused ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic';
        this._pauseButton.accessible_name = info.paused ? 'Resume recording' : 'Pause recording';
        this._layoutButton.child.icon_name = this._mode() === 'list' ? 'view-grid-symbolic' : 'view-list-symbolic';
        this._layoutButton.accessible_name = this._mode() === 'list' ? 'Switch to masonry' : 'Switch to list';
    }

    settingsChanged(key) {
        if (!['layout-mode', 'panel-width'].includes(key))
            return;
        this._dirty = true;
        if (this._isOpen) { this._position(); this._queueRender(0); }
    }

    historyChanged() {
        this._dirty = true;
        if (!this._isOpen)
            return;
        if (this._previewOpen && !this._actions.getItems().some(item => item.id === this._previewId))
            this._closePreview();
        this._queueRender(0);
    }

    _queueRender(delay) {
        if (!this._isOpen)
            return;
        this._dirty = true;
        if (this._renderId)
            GLib.Source.remove(this._renderId);
        this._renderId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._renderId = 0;
            if (this._isOpen && !this._previewOpen)
                this._render();
            return GLib.SOURCE_REMOVE;
        });
    }

    _render() {
        if (!this._isOpen || !this._dirty || this._previewOpen)
            return;
        this._hideTooltip();
        this._dirty = false;
        const focus = global.stage.get_key_focus();
        const oldCard = this._cards.get(this._selectedId);
        const hadContextFocus = focus && this._contextMenu?.isOpen &&
            (this._contextMenu.actor === focus || this._contextMenu.actor.contains(focus));
        const hadCardFocus = hadContextFocus || oldCard && focus && (oldCard === focus || oldCard.contains(focus));
        const actionIndex = oldCard?._clipsaicActionButtons.indexOf(focus) ?? -1;
        this._destroyContext();
        const oldIndex = this._resultIds.indexOf(this._selectedId);
        const oldId = this._selectedId;
        const items = filterItems(this._actions.getItems(), this._query);
        this._resultIds = items.map(item => item.id);
        if (!this._resultIds.includes(this._selectedId))
            this._selectedId = this._resultIds[Math.min(Math.max(oldIndex, 0), this._resultIds.length - 1)] ?? null;
        this._content.destroy_all_children();
        this._cards.clear();
        this._pinnedGrid = null;
        this._recentGrid = null;
        const pinned = items.filter(item => item.pinned);
        const recent = items.filter(item => !item.pinned);
        if (pinned.length)
            this._pinnedGrid = this._addSection(`Pinned · ${this._info.counts.pinned}/5`, pinned);
        if (recent.length)
            this._recentGrid = this._addSection('Recent', recent);
        if (!items.length) {
            this._content.add_child(new St.Label({text: this._query ? 'No matching items' : 'No clipboard history yet',
                style_class: 'clipsaic-empty', x_expand: true}));
        }
        this._select(this._selectedId, false);
        if (hadCardFocus && this._selectedId) {
            const card = this._cards.get(this._selectedId);
            const target = this._selectedId === oldId && actionIndex >= 0 ? card._clipsaicActionButtons[actionIndex] : card;
            target.grab_key_focus();
            this._scheduleEnsureVisible();
        } else if (hadCardFocus) {
            this._entryText.grab_key_focus();
        }
    }

    _addSection(title, items) {
        this._content.add_child(new St.Label({text: title, style_class: 'clipsaic-section-label', x_align: Clutter.ActorAlign.START}));
        const grid = new St.Widget({style_class: 'clipsaic-grid', x_expand: true,
            layout_manager: new MasonryLayout(this._mode())});
        for (const item of items) {
            const card = createCard(item, {
                onRestore: id => this._actions.restore(id),
                onPin: (id, pinned) => this._actions.pin(id, pinned),
                onDelete: id => this._actions.remove(id),
                onExpand: id => this._openPreview(id),
                onContext: id => this._openContext(id),
                onFocus: id => { this._select(id, false); this._scheduleEnsureVisible(); },
            });
            for (const button of card._clipsaicActionButtons)
                this._watchTooltip(button);
            this._cards.set(item.id, card);
            grid.add_child(card);
        }
        this._content.add_child(grid);
        return grid;
    }

    _select(id, focus) {
        id ??= null;
        if (id && !this._cards.has(id))
            return;
        this._selectedId = id;
        for (const [cardId, card] of this._cards)
            card._clipsaicSetSelected(cardId === id);
        if (focus && id) {
            this._cards.get(id).grab_key_focus();
            this._scheduleEnsureVisible();
        }
    }

    focusSelected() {
        if (!this._isOpen)
            return;
        this._destroyContext();
        if (this._previewOpen)
            this._closePreview();
        if (this._dirty)
            this._render();
        const id = this._selectedId ?? this._resultIds[0];
        if (id)
            this._select(id, true);
        else
            this._entryText.grab_key_focus();
    }

    setSearch(query) {
        if (!this._isOpen)
            return;
        this._destroyContext();
        this._closePreview(false);
        this._entry.set_text(String(query ?? ''));
        this._entryText.grab_key_focus();
        this._queueRender(0);
    }

    _scheduleEnsureVisible() {
        if (this._scrollId)
            GLib.Source.remove(this._scrollId);
        this._scrollId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scrollId = 0;
            const card = this._cards.get(this._selectedId);
            if (!this._isOpen || !card || !card.mapped)
                return GLib.SOURCE_REMOVE;
            const [, y] = card.get_transformed_position();
            const [, height] = card.get_transformed_size();
            const [, viewY] = this._scroll.get_transformed_position();
            const adjustment = this._scroll.vadjustment;
            let offset = 0;
            if (y < viewY)
                offset = y - viewY;
            else if (y + height > viewY + this._scroll.height)
                offset = Math.min(y - viewY, y + height - viewY - this._scroll.height);
            adjustment.value = Math.max(adjustment.lower, Math.min(adjustment.upper - adjustment.page_size, adjustment.value + offset));
            return GLib.SOURCE_REMOVE;
        });
    }

    _openContext(id) {
        const card = this._cards.get(id);
        const item = this._actions.getItems().find(record => record.id === id);
        if (!this._isOpen || this._previewOpen || !card || !item)
            return;
        this._hideTooltip();
        this._destroyContext();
        this._select(id, true);
        // Anchor to the non-focusable restore surface. PopupMenu installs a
        // keyboard controller on its source; this keeps a closed context menu
        // from consuming Enter/Space on the focusable outer card.
        const anchor = card._clipsaicMainButton ?? card;
        const menu = new PopupMenu.PopupMenu(anchor, 0.5, St.Side.TOP);
        this._contextMenu = menu;
        const pinned = item.pinned;
        menu.addAction('Restore to clipboard', () => this._runContextAction(() => this._actions.restore(id)));
        menu.addAction(pinned ? 'Unpin' : 'Pin', () => this._runContextAction(() => this._actions.pin(id, !pinned)));
        menu.addAction('Expand full item', () => this._runContextAction(() => this._openPreview(id)));
        menu.addAction('Delete', () => this._runContextAction(() => this._actions.remove(id)));
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        this._contextManager ??= new PopupMenu.PopupMenuManager(this._actor, {actionMode: Shell.ActionMode.POPUP});
        this._contextManager.addMenu(menu);
        menu.connect('open-state-changed', (_menu, open) => {
            if (open || this._contextMenu !== menu)
                return;
            if (this._contextDestroyId)
                GLib.Source.remove(this._contextDestroyId);
            this._contextDestroyId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._contextDestroyId = 0;
                if (this._contextMenu === menu && !menu.isOpen)
                    this._destroyContext();
                return GLib.SOURCE_REMOVE;
            });
        });
        menu.open({animate: false});
        menu.actor.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
    }

    _runContextAction(action) {
        this._contextMenu?.close({animate: false});
        if (this._contextActionId)
            GLib.Source.remove(this._contextActionId);
        // Finish the native menu activation signal before destroying its
        // actors; the menu is disposed before a mutation can destroy its card.
        this._contextActionId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._contextActionId = 0;
            this._destroyContext();
            if (this._isOpen)
                action();
            return GLib.SOURCE_REMOVE;
        });
    }

    _destroyContext() {
        if (this._contextDestroyId)
            GLib.Source.remove(this._contextDestroyId);
        this._contextDestroyId = 0;
        const menu = this._contextMenu;
        if (!menu)
            return;
        this._contextMenu = null;
        menu.close({animate: false});
        this._contextManager?.removeMenu(menu);
        menu.destroy();
    }

    _openPreview(id) {
        const item = this._actions.getItems().find(record => record.id === id);
        if (!item || !this._isOpen)
            return;
        this._hideTooltip();
        this._destroyContext();
        this._closePreview(false);
        this._previewOpen = true;
        this._previewId = id;
        this._selectedId = id;
        this._browse.hide();
        this._preview = new St.BoxLayout({style_class: 'clipsaic-preview-view',
            orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true,
            style: 'min-height: 0;'});
        const header = new St.BoxLayout({style_class: 'clipsaic-header', x_expand: true});
        this._previewBack = textButton('Back', () => this._closePreview());
        header.add_child(this._previewBack);
        header.add_child(new St.Label({text: 'Full item', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        header.add_child(textButton('Restore to clipboard', () => this._actions.restore(id)));
        this._preview.add_child(header);
        const label = new St.Label({text: item.content, x_expand: true, reactive: true, can_focus: true});
        label.clutter_text.set_line_wrap(true);
        label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
        label.clutter_text.set_selectable(true);
        this._previewLabel = label;
        const body = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        body.add_child(label);
        this._preview.add_child(new St.ScrollView({child: body, x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
            style: 'min-height: 0;'}));
        this._panel.add_child(this._preview);
        this._previewBack.grab_key_focus();
    }

    _closePreview(focus = true) {
        if (!this._previewOpen)
            return;
        this._previewOpen = false;
        this._previewId = null;
        this._preview?.destroy();
        this._preview = null;
        this._previewLabel = null;
        this._previewBack = null;
        this._browse.show();
        if (this._isOpen) {
            if (this._dirty)
                this._render();
            if (focus)
                this.focusSelected();
        }
    }

    _keyState(controller) {
        const [, key] = controller.get_key();
        const [, pressed, latched, locked] = controller.get_state();
        return {key, state: pressed | latched | locked};
    }

    _onEntryKey(controller) {
        if (this._entryText.has_preedit())
            return Clutter.EVENT_PROPAGATE;
        const {key, state} = this._keyState(controller);
        const command = state & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK);
        if (!command && (state & Clutter.ModifierType.SHIFT_MASK) && [Clutter.KEY_Up, Clutter.KEY_Down].includes(key)) {
            this._entryText.set_selection(this._entryText.get_selection_bound(), key === Clutter.KEY_Down ? -1 : 0);
            return Clutter.EVENT_STOP;
        }
        if (state & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK |
            Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.SHIFT_MASK))
            return Clutter.EVENT_PROPAGATE;
        if (key === Clutter.KEY_Down) {
            this.focusSelected();
            return Clutter.EVENT_STOP;
        }
        if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_ISO_Enter].includes(key)) {
            if (this._dirty)
                this._render();
            if (this._selectedId)
                this._actions.restore(this._selectedId);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _isActionFocus(focus) {
        let actor = focus;
        while (actor && actor !== this._actor) {
            if (actor._clipsaicAction)
                return true;
            actor = actor.get_parent();
        }
        return false;
    }

    _tabFocus(backwards) {
        const targets = [];
        const collect = actor => {
            if (!actor.visible)
                return;
            if (actor instanceof St.Widget && actor.can_focus)
                targets.push(actor);
            for (const child of actor.get_children())
                collect(child);
        };
        collect(this._panel);
        if (!targets.length)
            return;
        const focus = global.stage.get_key_focus();
        let index = targets.indexOf(focus);
        if (index < 0 && focus) {
            for (let next = 0; next < targets.length; next++) {
                if (targets[next].contains(focus))
                    index = next;
            }
        }
        const offset = backwards ? -1 : 1;
        const next = index < 0 ? (backwards ? targets.length - 1 : 0)
            : (index + offset + targets.length) % targets.length;
        targets[next].grab_key_focus();
    }

    _onKey() {
        if (!this._isOpen || this._entryText.has_preedit())
            return Clutter.EVENT_PROPAGATE;
        const {key, state} = this._keyState(this._keyController);
        const control = Boolean(state & Clutter.ModifierType.CONTROL_MASK);
        const otherModifier = Boolean(state & (Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK));
        const focus = global.stage.get_key_focus();
        if (key === Clutter.KEY_Escape) {
            if (this._contextMenu?.isOpen)
                this._contextMenu.close({animate: false});
            else if (this._previewOpen)
                this._closePreview();
            else
                this.close();
            return Clutter.EVENT_STOP;
        }
        if (control && !otherModifier && [Clutter.KEY_f, Clutter.KEY_F].includes(key)) {
            this._closePreview(false);
            this._entryText.grab_key_focus();
            return Clutter.EVENT_STOP;
        }
        if ([Clutter.KEY_Tab, Clutter.KEY_ISO_Left_Tab].includes(key) && !control && !otherModifier) {
            const backwards = key === Clutter.KEY_ISO_Left_Tab || Boolean(state & Clutter.ModifierType.SHIFT_MASK);
            this._tabFocus(backwards);
            return Clutter.EVENT_STOP;
        }
        if (focus === this._entryText || (focus && this._entry.contains(focus)) || this._previewOpen)
            return Clutter.EVENT_PROPAGATE;
        const selected = this._cards.get(this._selectedId);
        if (!focus || !selected || (selected !== focus && !selected.contains(focus)))
            return Clutter.EVENT_PROPAGATE;
        if (!control && !otherModifier && (key === Clutter.KEY_Menu ||
            (key === Clutter.KEY_F10 && Boolean(state & Clutter.ModifierType.SHIFT_MASK)))) {
            this._openContext(this._selectedId);
            return Clutter.EVENT_STOP;
        }
        if (control && !otherModifier && [Clutter.KEY_p, Clutter.KEY_P].includes(key)) {
            const item = this._actions.getItems().find(record => record.id === this._selectedId);
            if (item)
                this._actions.pin(item.id, !item.pinned);
            return Clutter.EVENT_STOP;
        }
        if (control || otherModifier)
            return Clutter.EVENT_PROPAGATE;
        if (this._isActionFocus(focus) && [Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(key))
            return Clutter.EVENT_PROPAGATE;
        const direction = new Map([[Clutter.KEY_Left, 'left'], [Clutter.KEY_Right, 'right'],
            [Clutter.KEY_Up, 'up'], [Clutter.KEY_Down, 'down']]).get(key);
        if (direction) {
            let next;
            if (this._mode() === 'list') {
                const offset = ['up', 'left'].includes(direction) ? -1 : 1;
                const index = Math.max(0, this._resultIds.indexOf(this._selectedId));
                next = this._resultIds[Math.max(0, Math.min(this._resultIds.length - 1, index + offset))];
            } else {
                next = spatialNeighbor(this._cardRects(), this._selectedId, direction);
            }
            if (next)
                this._select(next, true);
            return Clutter.EVENT_STOP;
        }
        if ([Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_ISO_Enter].includes(key) && this._selectedId) {
            this._actions.restore(this._selectedId);
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_space && this._selectedId) {
            this._openPreview(this._selectedId);
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_Delete && this._selectedId) {
            this._actions.remove(this._selectedId);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _cardRects() {
        return this._resultIds.flatMap(id => {
            const card = this._cards.get(id);
            if (!card?.mapped)
                return [];
            const [x, y] = card.get_transformed_position();
            const [width, height] = card.get_transformed_size();
            if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
                return [];
            return [{id, x, y, width, height}];
        });
    }

    debugState() {
        const focus = global.stage.get_key_focus();
        const [x, y] = this._panel.get_transformed_position();
        const [width, height] = this._panel.get_transformed_size();
        const [entryX, entryY] = this._entry.get_transformed_position();
        const [entryWidth, entryHeight] = this._entry.get_transformed_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        return {
            mode: this._mode(),
            opacity: this._actor.opacity,
            appearance: Main.getStyleVariant(),
            columns: this._recentGrid?._clipsaicColumns ?? this._pinnedGrid?._clipsaicColumns ??
                chooseColumns(Math.max(0, width / scale - 32), this._mode()),
            selectedId: this._selectedId,
            previewOpen: Boolean(this._previewOpen),
            previewVisible: Boolean(this._preview?.mapped),
            previewLength: this._previewLabel?.text.length ?? 0,
            contextOpen: Boolean(this._contextMenu?.isOpen),
            confirmationOpen: Boolean(this._clearDialog?.visible),
            tooltipVisible: Boolean(this._tooltip?.visible),
            resultIDs: [...this._resultIds],
            cardRects: this._cardRects(),
            searchFocused: focus === this._entryText,
            searchActive: Boolean(this._query),
            actionFocused: this._isActionFocus(focus),
            focusCardId: [...this._cards].find(([, card]) => focus && (card === focus || card.contains(focus)))?.[0] ?? null,
            bounds: {x, y, width, height},
            entryBounds: {x: entryX, y: entryY, width: entryWidth, height: entryHeight},
        };
    }

    confirmClearAll() {
        this.close();
        if (this._clearDialog)
            return;
        const dialog = new ModalDialog.ModalDialog();
        this._clearDialog = dialog;
        dialog.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: 'Clear all clipboard history?',
            description: 'This removes recent and pinned items from Clipsaic. The system clipboard is unchanged.',
        }));
        dialog.setButtons([
            {label: 'Cancel', key: Clutter.KEY_Escape, default: true, action: () => dialog.close()},
            {label: 'Clear all', action: () => { this._actions.clearAll(); dialog.close(); }},
        ]);
        dialog.connect('destroy', () => { this._clearDialog = null; });
        if (!dialog.open())
            dialog.destroy();
    }

    _cancelScheduled() {
        for (const key of ['_renderId', '_scrollId', '_contextDestroyId', '_contextActionId', '_tooltipId']) {
            if (this[key])
                GLib.Source.remove(this[key]);
            this[key] = 0;
        }
    }

    destroy() {
        this.close();
        this._destroyContext();
        this._cancelScheduled();
        this._clearDialog?.destroy();
        this._clearDialog = null;
        Main.layoutManager.disconnect(this._monitorSignal);
        this._themeContext.disconnect(this._scaleSignal);
        this._themeContext.disconnect(this._appearanceSignal);
        this._scroll.vadjustment.disconnect(this._tooltipScrollSignal);
        global.focus_manager.remove_group(this._panel);
        this._tooltip?.destroy();
        this._tooltip = null;
        this._actor.destroy();
        this._cards.clear();
        this._contextManager = null;
        this._actions = null;
        this._settings = null;
    }
}
