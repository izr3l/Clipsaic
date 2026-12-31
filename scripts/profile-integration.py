# SPDX-License-Identifier: GPL-3.0-or-later
"""Observed whole-compositor profiling inside the existing private test session."""
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import platform
import statistics
import subprocess
import time


UUID = 'clipsaic-phase0@local.invalid'
EXTENSION_INTERFACE = 'org.gnome.Shell.Extensions'
EXTENSION_PATH = '/org/gnome/Shell'
POLL_SECONDS = 0.01
IDLE_SECONDS = 5
LATENCY_SAMPLES = 10
CLEANUP_CYCLES = 20


def _process_sample(shell):
    if shell.poll() is not None:
        raise RuntimeError('Private compositor exited during profiling')
    process = Path('/proc') / str(shell.pid)
    # comm (field 2) can contain spaces or parentheses. The final closing
    # parenthesis separates it from the numeric fields used below.
    fields = (process / 'stat').read_text().rsplit(')', 1)[1].split()
    status = {}
    for line in (process / 'status').read_text().splitlines():
        if line.startswith(('VmRSS:', 'VmHWM:')):
            name, value, units = line.split()
            if units != 'kB':
                raise RuntimeError('Unexpected process memory units')
            status[name.rstrip(':')] = int(value)
    return {'userTicks': int(fields[11]), 'systemTicks': int(fields[12]),
            'rssKiB': status['VmRSS'], 'lifetimeHighWaterRSSKiB': status.get('VmHWM')}


def _idle_window(shell, label, clock_ticks):
    before = _process_sample(shell)
    started = time.perf_counter()
    # Do not poll D-Bus during idle windows: polling itself wakes the compositor.
    time.sleep(IDLE_SECONDS)
    after = _process_sample(shell)
    elapsed = time.perf_counter() - started
    ticks = after['userTicks'] + after['systemTicks'] - before['userTicks'] - before['systemTicks']
    seconds = ticks / clock_ticks
    result = {'name': label, 'elapsedSeconds': round(elapsed, 6),
              'cpuTicks': ticks, 'cpuTimeSeconds': round(seconds, 6),
              'cpuPercentOfOneCore': round(seconds / elapsed * 100, 3),
              'rssStartKiB': before['rssKiB'], 'rssEndKiB': after['rssKiB']}
    print(f"PROFILE whole Shell {label}: {result['cpuPercentOfOneCore']:.3f}% of one core "
          f"over {elapsed:.3f}s; RSS {before['rssKiB']} -> {after['rssKiB']} KiB", flush=True)
    return result


def _version(command, env):
    result = subprocess.run(command, env=env, text=True, capture_output=True, check=True, timeout=5)
    return result.stdout.strip() or result.stderr.strip()


def _environment(shell, env):
    release = Path('/etc/fedora-release')
    cpu_model = None
    for line in Path('/proc/cpuinfo').read_text().splitlines():
        if line.startswith('model name'):
            cpu_model = line.split(':', 1)[1].strip()
            break
    return {
        'distribution': release.read_text().strip() if release.is_file() else platform.system(),
        'kernel': platform.release(), 'architecture': platform.machine(), 'cpuModel': cpu_model,
        'gnomeShell': _version(['gnome-shell', '--version'], env),
        'gjs': _version(['gjs', '--version'], env),
        'compositorArguments': list(shell.args),
        'settingsBackend': env.get('GSETTINGS_BACKEND'),
        'softwareRenderingRequested': env.get('LIBGL_ALWAYS_SOFTWARE') == '1',
        'clockTicksPerSecond': os.sysconf('SC_CLK_TCK'),
    }


def run_profile_checks(call, status, wait_for, check, root, env, project, shell):
    """Profile only the caller's private Shell, using its injected test helpers."""
    if env.get('CLIPSAIC_PHASE0_ISOLATED') != '1' or env.get('GSETTINGS_BACKEND') != 'memory':
        raise RuntimeError('Profiling requires the isolated test session and memory settings')
    root = Path(root).resolve()
    runtime = Path(env.get('XDG_RUNTIME_DIR', '/')).resolve()
    if not runtime.is_relative_to(root):
        raise RuntimeError('Profiling requires the private runtime directory')
    command = (Path('/proc') / str(shell.pid) / 'cmdline').read_bytes().split(b'\0')
    if b'--headless' not in command or b'--wayland-display=clipsaic-test' not in command:
        raise RuntimeError('Profiling requires the private headless compositor')

    def poll(predicate, message, timeout=20):
        deadline = time.perf_counter() + timeout
        while time.perf_counter() < deadline:
            if shell.poll() is not None:
                raise RuntimeError('Private compositor exited during profiling')
            value = status()
            if predicate(value):
                return value
            time.sleep(POLL_SECONDS)
        raise AssertionError(message)

    def cleanly_closed(value):
        ui = value['ui']
        return (not value['panelOpen'] and not ui['resultIDs'] and not ui['cardRects']
                and not ui['contextOpen'] and not ui['previewOpen'] and not ui['tooltipVisible']
                and value['modalCount'] == 0)

    def ready(value):
        ui = value['ui']
        rects = ui['cardRects']
        return (value['panelOpen'] and ui['opacity'] == 255 and len(rects) == 100
                and len(ui['resultIDs']) == 100 and all(
                    all(isinstance(rect.get(key), (int, float)) and math.isfinite(rect[key])
                        for key in ['x', 'y', 'width', 'height'])
                    and rect['width'] > 0 and rect['height'] > 0 for rect in rects))

    def open_once():
        started = time.perf_counter()
        if call('PressShortcut') != '(true,)':
            raise AssertionError('Profile shortcut event could not be delivered')
        poll(ready, 'The 100-item overlay did not finish opening')
        return (time.perf_counter() - started) * 1000

    def close_once():
        call('PressShortcut')
        return poll(cleanly_closed, 'Overlay actors or modal state remained after close')

    initial = status()
    if initial['panelOpen']:
        close_once()
    # Closing the final native test window can leave GNOME's own Overview
    # active. Its modal grab is unrelated to the extension under profile.
    call('PrepareTest')
    wait_for(lambda value: value['actionMode'] == 1 and value['modalCount'] == 0,
             'Overview did not settle before profiling')
    check(cleanly_closed(status()), 'profiling starts with no overlay actors or modal grab')
    call('ClearAll')
    call('DisableExtension', UUID, interface=EXTENSION_INTERFACE, path=EXTENSION_PATH)
    deadline = time.perf_counter() + 10
    disabled = False
    while time.perf_counter() < deadline:
        try:
            status()
        except RuntimeError:
            disabled = True
            break
        time.sleep(POLL_SECONDS)
    check(disabled, 'profiling baseline disables the private Clipsaic instance')

    environment = _environment(shell, env)
    clock_ticks = environment['clockTicksPerSecond']
    time.sleep(2)
    baseline = _idle_window(shell, 'extension-disabled', clock_ticks)

    call('EnableExtension', UUID, interface=EXTENSION_INTERFACE, path=EXTENSION_PATH)
    wait_for(lambda value: value['enabled'] and value['shortcutRegistered'], 'Profiling could not re-enable Clipsaic')
    call('SetPaused', 'false')
    call('SetPersistence', 'true')
    call('SetLayout', 'masonry')
    call('SetPanelWidth', '520')
    call('SetIndicator', 'true')
    call('ClearAll')
    check(call('SeedHistory', '100') == '(true,)', '100 public synthetic profile items seeded')
    seeded = wait_for(lambda value: value['counts']['total'] == 100 and value['lastSaveSucceeded']
                      and value['storageStatus'] == 'loaded', 'Profile history did not finish saving')
    dataset = {'items': seeded['counts']['total'], 'contentBytes': seeded['counts']['bytes'],
               'layout': 'masonry', 'panelWidthLogicalPixels': 520,
               'source': 'Built-in public synthetic text/URL generator; no personal clipboard data'}
    warmup_open = open_once()
    close_once()
    time.sleep(2)
    enabled = _idle_window(shell, 'enabled-closed-100-items', clock_ticks)
    warm_rss = enabled['rssStartKiB']

    samples = []
    for _ in range(LATENCY_SAMPLES):
        samples.append(open_once())
        close_once()
    check(True, 'ten timed opens reach 100 allocated cards and release their modal state')
    for _ in range(CLEANUP_CYCLES):
        open_once()
        close_once()
    after_cycles = _process_sample(shell)
    check(cleanly_closed(status()), 'twenty repeated cycles leave no cards, preview, context, tooltip, or modal grab')
    after_idle = _idle_window(shell, 'enabled-closed-after-20-cycles', clock_ticks)

    ordered = sorted(samples)
    report = {
        'recordedAtUTC': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'measurementScope': 'Whole isolated GNOME Shell process; not extension-only resource accounting',
        'environment': environment, 'dataset': dataset,
        'cpuWindows': [baseline, enabled, after_idle],
        'wholeShellRSSKiB': {
            'disabledBaseline': baseline['rssEndKiB'],
            'enabledClosedAfterWarmup': warm_rss,
            'immediatelyAfterTwentyCleanupCycles': after_cycles['rssKiB'],
            'afterFinalIdleWindow': after_idle['rssEndKiB'],
            'processLifetimeHighWaterAfterCycles': after_cycles['lifetimeHighWaterRSSKiB'],
        },
        'latencyMs': {
            'setupWarmupOpen': round(warmup_open, 3),
            'samples': [round(value, 3) for value in samples],
            'min': round(min(samples), 3), 'median': round(statistics.median(samples), 3),
            'p95': round(ordered[math.ceil(0.95 * len(ordered)) - 1], 3),
            'percentileMethod': 'Nearest rank; p95 of ten samples is their maximum',
            'pollIntervalRequestedMs': POLL_SECONDS * 1000,
            'readyCondition': '100 finite positive card allocations and final overlay opacity 255',
        },
        'timedOpenClosePairs': LATENCY_SAMPLES, 'cleanupOpenClosePairs': CLEANUP_CYCLES,
        'totalOpenClosePairsIncludingWarmup': 1 + LATENCY_SAMPLES + CLEANUP_CYCLES,
        'limitations': [
            'CPU percentages use process user+system ticks divided by wall time and one CPU core; they can exceed 100% for multiple threads.',
            'Five-second windows and clock-tick resolution do not establish zero idle cost or predict all desktop workloads.',
            'RSS measures the whole Shell process, including compositor, allocator, font, renderer and diagnostic-interface caches; it is not isolated extension memory.',
            'RSS growth alone does not prove a leak; no forced garbage collection is used. GPU and child-process memory are not fully represented.',
            'Opening observations include D-Bus subprocess/polling overhead and the normal 100ms opening fade; ten warm samples are not an SLA or a cold-login benchmark.',
            'This is a headless virtual-monitor test on this machine, not physical display, multi-monitor, HiDPI or input-method certification.',
            'The software-rendering environment flag is recorded as a request, not proof of which renderer was selected.',
        ],
    }
    call('ClearAll')
    check(cleanly_closed(status()), 'profiling leaves its synthetic history cleared and overlay closed')
    report_path = Path(project) / 'docs/phase-3-profile.json'
    report_path.write_text(json.dumps(report, indent=2) + '\n')
    print(f"PROFILE 100-item warm opens: median {report['latencyMs']['median']:.1f}ms; "
          f"p95 {report['latencyMs']['p95']:.1f}ms; whole Shell RSS "
          f"{warm_rss} KiB warm / {after_cycles['rssKiB']} KiB after cycles", flush=True)
    return report
