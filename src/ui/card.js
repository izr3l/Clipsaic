// SPDX-License-Identifier: GPL-3.0-or-later
import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

const PREVIEW_CHARACTERS = 800;
const PREVIEW_LINES = 8;

// This is display text only. The engine retains the unmodified original.
export function getCardPreview(content) {
    const source = typeof content === 'string' ? content : '';
    // The bounded UTF-16 sample contains at least 801 complete code points,
    // unless it is already the complete value. Slicing then joining by code
    // point avoids showing a broken surrogate pair at the preview boundary.
    const characters = Array.from(source.slice(0, (PREVIEW_CHARACTERS + 1) * 2));
    const sample = characters.slice(0, PREVIEW_CHARACTERS).join('');
    const lines = sample.split('\n');
    const truncated = source.length > (PREVIEW_CHARACTERS + 1) * 2 ||
        characters.length > PREVIEW_CHARACTERS || lines.length > PREVIEW_LINES;
    const text = lines.slice(0, PREVIEW_LINES).join('\n');
    return {text: `${text}${truncated ? '…' : ''}`, truncated};
}

function relativeTime(isoTime) {
    const copiedAt = Date.parse(isoTime);
    if (!Number.isFinite(copiedAt))
        return '';
    const minutes = Math.max(0, Math.floor((Date.now() - copiedAt) / 60000));
    if (minutes < 1)
        return 'Just now';
    if (minutes < 60)
        return `${minutes}m`;
    if (minutes < 1440)
        return `${Math.floor(minutes / 60)}h`;
    return `${Math.floor(minutes / 1440)}d`;
}

function kindLabel(type, content) {
    if (type !== 'url')
        return 'Text';
    const authority = /^https?:\/\/([^/?#]+)/iu.exec(content.trim())?.[1];
    return authority ? authority.slice(authority.lastIndexOf('@') + 1) : 'Link';
}

function actionButton(iconName, label, id, onFocus, action) {
    const button = new St.Button({
        style_class: 'clipsaic-action clipsaic-card-action',
        accessible_name: label,
        can_focus: true,
        track_hover: true,
        child: new St.Icon({icon_name: iconName, icon_size: 16}),
    });
    button._clipsaicAction = true;
    button._clipsaicId = id;
    button.connect('key-focus-in', () => onFocus?.(id));
    button.connect('clicked', () => action?.(id));
    return button;
}

/**
 * A measured card with one restore surface and separate sibling action buttons.
 * No click gesture is installed on the outer actor: clicking an action can
 * never bubble into a second clipboard restoration.
 */
export function createCard(item, {onRestore, onPin, onDelete, onExpand, onFocus, onContext} = {}) {
    const {id, type, pinned, lastCopiedAt} = item;
    const preview = getCardPreview(item.content);
    const card = new St.BoxLayout({
        style_class: 'clipsaic-card',
        orientation: Clutter.Orientation.VERTICAL,
        reactive: true,
        can_focus: true,
        track_hover: true,
        x_expand: true,
        accessible_role: Atk.Role.LIST_ITEM,
        accessible_name: `${pinned ? 'Pinned ' : ''}${type === 'url' ? 'Link' : 'Text'} clipboard item`,
    });
    card._clipsaicId = id;
    card._clipsaicTruncated = preview.truncated;
    card._clipsaicSetSelected = selected => {
        if (selected)
            card.add_style_pseudo_class('selected');
        else
            card.remove_style_pseudo_class('selected');
    };
    card.connect('key-focus-in', () => onFocus?.(id));
    card.connect('popup-menu', () => { onFocus?.(id); onContext?.(id); });
    const contextGesture = new Clutter.ClickGesture({
        required_button: Clutter.BUTTON_SECONDARY,
        recognize_on_press: true,
    });
    contextGesture.connect('recognize', () => { onFocus?.(id); onContext?.(id); });
    card.add_action(contextGesture);

    const body = new St.BoxLayout({
        style_class: 'clipsaic-card-body',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    const metadata = new St.BoxLayout({style_class: 'clipsaic-card-meta', x_expand: true});
    const kind = new St.Label({
        text: kindLabel(type, item.content),
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    kind.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    metadata.add_child(kind);
    metadata.add_child(new St.Label({text: relativeTime(lastCopiedAt), y_align: Clutter.ActorAlign.CENTER}));
    body.add_child(metadata);

    const label = new St.Label({
        text: preview.text,
        style_class: 'clipsaic-card-preview',
        x_expand: true,
        y_align: Clutter.ActorAlign.START,
    });
    label.clutter_text.set_line_wrap(true);
    label.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
    label.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
    body.add_child(label);
    card.label_actor = label;

    const restore = new St.Button({
        style_class: 'clipsaic-card-restore',
        accessible_name: 'Restore to clipboard',
        can_focus: false,
        track_hover: true,
        x_expand: true,
        child: body,
    });
    restore.label_actor = label;
    restore._clipsaicId = id;
    restore.connect('clicked', () => {
        onFocus?.(id);
        onRestore?.(id);
    });
    card.add_child(restore);

    const actions = new St.BoxLayout({
        style_class: 'clipsaic-card-actions',
        x_align: Clutter.ActorAlign.END,
        x_expand: true,
    });
    const pin = actionButton('view-pin-symbolic',
        pinned ? 'Unpin item' : 'Pin item', id, onFocus, () => onPin?.(id, !pinned));
    if (pinned)
        pin.add_style_pseudo_class('checked');
    // Expand remains available for all cards: line wrapping at narrow widths can
    // truncate visually even when the bounded text sample itself is complete.
    const expand = actionButton('view-fullscreen-symbolic', 'Expand full item', id, onFocus, onExpand);
    const remove = actionButton('user-trash-symbolic', 'Delete item', id, onFocus, onDelete);
    for (const button of [pin, expand, remove]) {
        button.connect('popup-menu', () => { onFocus?.(id); onContext?.(id); });
        actions.add_child(button);
    }
    card.add_child(actions);
    card._clipsaicMainButton = restore;
    card._clipsaicActionButtons = [pin, expand, remove];
    return card;
}
