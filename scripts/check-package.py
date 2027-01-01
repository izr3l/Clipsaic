#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Validate the installable ZIP without enabling it or reading user data."""
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile


def main():
    if not __debug__:
        raise RuntimeError('Run package validation without Python optimization flags')
    project = Path(__file__).resolve().parent.parent
    archive = Path(sys.argv[1]) if len(sys.argv) == 2 else project / 'dist/clipsaic-phase0@local.invalid.shell-extension.zip'
    with zipfile.ZipFile(archive) as package:
        names = set(package.namelist())
        required = {'extension.js', 'prefs.js', 'metadata.json', 'stylesheet.css', 'LICENSE',
                    'icons/clipsaic-symbolic.svg', 'schemas/gschemas.compiled',
                    'schemas/org.gnome.shell.extensions.clipsaic.dev.gschema.xml',
                    'src/core/clipboard-monitor.js', 'src/core/history-store.js',
                    'src/core/persistence.js', 'src/ui/overlay.js'}
        assert required <= names, f'Missing package inputs: {required - names}'
        for name in names:
            path = PurePosixPath(name)
            assert not path.is_absolute() and '..' not in path.parts, 'Unsafe archive path'
            assert not any(part in {'tests', 'scripts', 'docs', '.git', 'node_modules'} for part in path.parts), 'Development files in package'
            assert path.name not in {'fixtures.js', 'application.js', 'qa-driver.js'}, 'Test adapter in package'
            assert not name.endswith('.override'), 'Test settings override in package'
        for name in names:
            if name.endswith('.js'):
                source = package.read(name).decode()
                for token in ['DBusExportedObject', 'create_virtual_device', 'ClipsaicPhase0', 'CLIPSAIC_PHASE0_ISOLATED', 'FIXTURES']:
                    assert token not in source, f'Diagnostic control in {name}'
        metadata = json.loads(package.read('metadata.json'))
        assert metadata['uuid'] == 'clipsaic-phase0@local.invalid'
        assert metadata['shell-version'] == ['51']
        assert metadata == json.loads((project / 'metadata.json').read_text()), 'Package metadata differs from the project'
        schema = ET.fromstring(package.read('schemas/org.gnome.shell.extensions.clipsaic.dev.gschema.xml'))
        diagnostic = schema.find(".//key[@name='test-interface-enabled']/default")
        assert diagnostic is None or diagnostic.text == 'false', 'Diagnostics enabled by default'
        if diagnostic is not None:
            with tempfile.TemporaryDirectory(prefix='clipsaic-package-check-') as directory:
                (Path(directory) / 'gschemas.compiled').write_bytes(package.read('schemas/gschemas.compiled'))
                result = subprocess.run(['gsettings', '--schemadir', directory, 'get',
                                         metadata['settings-schema'], 'test-interface-enabled'],
                                        env=dict(os.environ, GSETTINGS_BACKEND='memory'),
                                        text=True, capture_output=True, timeout=5, check=True)
                assert result.stdout.strip() == 'false', 'Compiled diagnostics default is enabled'
                age = subprocess.run(['gsettings', '--schemadir', directory, 'get',
                                      metadata['settings-schema'], 'history-max-age'],
                                     env=dict(os.environ, GSETTINGS_BACKEND='memory'),
                                     text=True, capture_output=True, timeout=5, check=True)
                assert age.stdout.strip() == 'uint32 0', 'Compiled automatic expiration must default off'
        age_default = schema.find(".//key[@name='history-max-age']/default")
        assert age_default is not None and age_default.text == '0', 'Automatic expiry must default off'
        assert 'GNU GENERAL PUBLIC LICENSE' in package.read('LICENSE').decode()
        assert package.testzip() is None, 'ZIP checksum failure'
    print('PASS release ZIP inputs, namespace, license, schema defaults, checksums, and diagnostic exclusion')


if __name__ == '__main__':
    main()
