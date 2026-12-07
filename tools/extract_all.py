"""Regenerate the browser assets from the simplified Chinese V4 game files."""

import argparse
import subprocess
import sys
from pathlib import Path

from paths import PROJECT_ROOT, default_source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=default_source())
    parser.add_argument('--output', type=Path, default=PROJECT_ROOT / 'dist' / 'assets')
    args = parser.parse_args()
    source = args.source.resolve()
    output = args.output.resolve()
    if not (source / 'Data.e5').is_file():
        parser.error('Set --source to a CaoCao directory containing Data.e5.')

    scripts = [
        ('extract_art.py', ['--output', str(output)]),
        ('extract_prologue.py', ['--output', str(output / 'prologue.js')]),
        ('extract_combat.py', ['--output', str(output / 'combat.js')]),
    ]
    for script, options in scripts:
        subprocess.run([
            sys.executable, '-B', str(PROJECT_ROOT / 'tools' / script),
            '--source', str(source), *options,
        ], check=True)
    print(f'Extracted browser assets to {output}')


if __name__ == '__main__':
    main()
