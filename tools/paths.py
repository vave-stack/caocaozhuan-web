"""Default locations for this checkout and an external copy of the game data."""

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]


def default_source():
    configured = os.environ.get('CAOCAO_SOURCE')
    if configured:
        return Path(configured).expanduser()
    candidates = [
        PROJECT_ROOT.parent / 'resources' / 'caocaozhuan' / 'CaoCao',
        PROJECT_ROOT.parent / 'caocaozhuan' / 'CaoCao',
    ]
    return next((path for path in candidates if path.is_dir()), candidates[0])
