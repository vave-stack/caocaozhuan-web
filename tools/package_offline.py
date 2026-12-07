"""Embed the browser assets, styles and classic scripts in one offline page."""

import argparse
import base64
import json
import re
from pathlib import Path

from paths import PROJECT_ROOT

CONTENT_TYPES = {'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.png': 'image/png'}


def package(dist):
    def data_url(name):
        path = dist / 'assets' / name
        content_type = CONTENT_TYPES[path.suffix]
        encoded = base64.b64encode(path.read_bytes()).decode('ascii')
        return f'data:{content_type};base64,{encoded}'

    def inline_styles(match):
        css = (dist / match[1]).read_text(encoding='utf-8')
        css = re.sub(r"""url\((['"])assets/([^'"\n]+)\1\)""",
                     lambda asset: f'url("{data_url(asset[2])}")', css)
        return f'<style>\n{css}\n</style>'

    html = (dist / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<link rel="stylesheet" href="([^"\n]+)"\s*/?>', inline_styles, html)
    assets = {
        path.name: data_url(path.name)
        for path in sorted((dist / 'assets').iterdir())
        if path.suffix in CONTENT_TYPES and path.name not in {'map.png', 'scene-30.png'}
    }
    scripts = ['window.CaoAssets = ' + json.dumps(assets) + ';']
    for name in re.findall(r'<script defer src="([^"\n]+)"></script>', html):
        scripts.append((dist / name).read_text(encoding='utf-8'))
    html = re.sub(r'\s*<script defer src="[^"\n]+"></script>', '', html)
    script = '\n'.join(scripts).replace('</script', '<\\/script')
    return html.replace('</body>', f'<script>\n{script}\n</script>\n</body>')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, default=PROJECT_ROOT / 'dist')
    parser.add_argument('--output', type=Path, default=PROJECT_ROOT / '曹操传-网页试玩.html')
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('w', encoding='utf-8', newline='\n') as stream:
        stream.write(package(args.dist))
    print(f'Offline page: {args.output} ({args.output.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
