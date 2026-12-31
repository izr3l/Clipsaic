// SPDX-License-Identifier: GPL-3.0-or-later
// Only the private QA compositor may receive this temporary configuration.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DESTINATION = 'org.gnome.Mutter.DisplayConfig';
const PATH = '/org/gnome/Mutter/DisplayConfig';
const STATE_TYPE = '(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})';
const APPLY_TYPE = '(uua(iiduba(ssa{sv}))a{sv})';

function unpack(value) {
    if (value instanceof GLib.Variant)
        return unpack(value.deep_unpack());
    if (Array.isArray(value))
        return value.map(unpack);
    if (value && typeof value === 'object')
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, unpack(child)]));
    return value;
}

function requirePrivateSession() {
    const parent = GLib.getenv('CLIPSAIC_PHASE0_PARENT_BUS');
    const current = GLib.getenv('DBUS_SESSION_BUS_ADDRESS');
    if (GLib.getenv('CLIPSAIC_PHASE0_ISOLATED') !== '1' ||
        GLib.getenv('GSETTINGS_BACKEND') !== 'memory' || !parent || !current || current === parent)
        throw new Error('Private display configuration refused');
}

function queryState() {
    const [serial, rawMonitors, rawLogical, properties] = unpack(Gio.DBus.session.call_sync(
        DESTINATION, PATH, DESTINATION, 'GetCurrentState', null,
        new GLib.VariantType(STATE_TYPE), Gio.DBusCallFlags.NONE, 5000, null));
    const monitors = rawMonitors.map(([specification, modes]) => ({
        connector: specification[0],
        modes: modes.map(([id, width, height, refreshRate, preferredScale, supportedScales, modeProperties]) => ({
            id, width, height, refreshRate, preferredScale, supportedScales, properties: modeProperties,
        })),
    }));
    return {serial, monitors, logical: rawLogical, properties};
}

function currentMode(monitor) {
    return monitor?.modes.find(mode => mode.properties['is-current']) ?? null;
}

function publicState(state) {
    const layoutMode = state.properties['layout-mode'] ?? 1;
    return state.logical.map(([x, y, scale, transform, primary, specifications]) => {
        const mode = currentMode(state.monitors.find(monitor => monitor.connector === specifications[0]?.[0]));
        let width = mode?.width ?? 0;
        let height = mode?.height ?? 0;
        if (transform % 2 === 1)
            [width, height] = [height, width];
        if (layoutMode === 1) {
            width /= scale;
            height /= scale;
        }
        return {x, y, width, height, scale, primary};
    });
}

function result(state, capabilities, applied, reason) {
    // Connector names, mode IDs, vendors, products and serials stay inside this process.
    print(JSON.stringify({capabilities, applied, reason, logicalMonitors: publicState(state)}));
}

function main() {
    requirePrivateSession();
    const state = queryState();
    const layoutMode = state.properties['layout-mode'] ?? 1;
    const supportsChangingLayoutMode = state.properties['supports-changing-layout-mode'] === true;
    const globalScaleRequired = state.properties['global-scale-required'] === true;
    const target = state.monitors.find(monitor => monitor.modes.some(mode =>
        mode.width === 2560 && mode.height === 1440 && mode.supportedScales.includes(2)));
    const capabilities = {
        monitorCount: state.monitors.length,
        logicalMonitorCount: state.logical.length,
        layoutMode,
        supportsChangingLayoutMode,
        globalScaleRequired,
        scale2Supported: Boolean(target),
        modes: state.monitors.map(monitor => monitor.modes.map(mode => ({
            width: mode.width, height: mode.height, supportedScales: mode.supportedScales,
        }))),
    };
    const skip = reason => result(state, capabilities, false, reason);
    if (state.monitors.length !== 2 || state.logical.length !== 2)
        return skip('unexpected-monitor-count');
    if (!state.logical.every(logical => logical[5].length === 1 && logical[3] === 0))
        return skip('unsupported-logical-topology');
    if (layoutMode !== 1 && layoutMode !== 2)
        return skip('unsupported-layout-mode');
    if (!target)
        return skip('scale-2-not-supported');
    if (globalScaleRequired)
        return skip('global-scale-required');

    const primaryConnector = state.logical.find(logical => logical[4])?.[5][0]?.[0];
    const selections = state.monitors.map(monitor => ({
        monitor,
        scale: monitor === target ? 2 : 1,
        mode: monitor === target ? monitor.modes.find(mode =>
            mode.width === 2560 && mode.height === 1440 && mode.supportedScales.includes(2)) : currentMode(monitor),
    }));
    if (selections.some(selection => !selection.mode || !selection.mode.supportedScales.includes(selection.scale)))
        return skip('scale-1-not-supported');
    let x = 0;
    const logical = selections.map(({monitor, mode, scale}, index) => {
        const width = layoutMode === 1 ? mode.width / scale : mode.width;
        const height = layoutMode === 1 ? mode.height / scale : mode.height;
        if (!Number.isInteger(width) || !Number.isInteger(height))
            throw new Error('Private display geometry is not integral');
        const configuration = [x, 0, scale, 0,
            primaryConnector ? monitor.connector === primaryConnector : index === 0,
            [[monitor.connector, mode.id, {}]]];
        x += width;
        return configuration;
    });
    // Preserve the queried layout mode; setting this property requires explicit support.
    const properties = supportsChangingLayoutMode ? {'layout-mode': new GLib.Variant('u', layoutMode)} : {};
    try {
        Gio.DBus.session.call_sync(DESTINATION, PATH, DESTINATION, 'ApplyMonitorsConfig',
            new GLib.Variant(APPLY_TYPE, [state.serial, 1, logical, properties]),
            null, Gio.DBusCallFlags.NONE, 5000, null);
    } catch {
        return skip('temporary-configuration-rejected');
    }
    const after = queryState();
    const applied = after.logical.length === 2 &&
        after.logical.some(logicalMonitor => logicalMonitor[2] === 2) &&
        after.logical.some(logicalMonitor => logicalMonitor[2] === 1);
    result(after, capabilities, applied, applied ? 'applied' : 'scale-2-not-observed');
}

try {
    main();
} catch {
    // Never expose a bus address or monitor identifiers in diagnostic output.
    print(JSON.stringify({capabilities: null, applied: false, reason: 'private-display-query-failed', logicalMonitors: []}));
    imports.system.exit(1);
}
