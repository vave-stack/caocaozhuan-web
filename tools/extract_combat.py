"""Read the combat tables from the local Cao Cao Zhuan Data.e5 archive.

Record sizes and fields: https://xycq.org.cn/forum/viewthread.php?action=printable&tid=35258
"""

import argparse
import json
from pathlib import Path
from struct import unpack_from

from extract_art import Archive
from paths import PROJECT_ROOT, default_source


def name(data):
    return data.split(b"\0", 1)[0].decode("gbk", "replace").strip()


def records(data, size):
    assert len(data) % size == 0
    return (data[offset:offset + size] for offset in range(0, len(data), size))


def extract(source):
    archive = Archive(source / "Data.e5")
    characters = {
        number: {
            "name": name(row[:13]),
            "face": face + (7 if face else 0),
            "storySprite": row[15],
            "stats": list(row[18:23]),
            "baseHp": unpack_from("<H", row, 23)[0],
            "baseMp": row[25],
            "classId": row[26],
            "level": row[27] or 1,
            "exp": row[28],
            "equipment": [None if value == 255 else value for value in row[29:32]],
        }
        for number, row in enumerate(records(archive[0], 32))
        if row[0]
        for face in [unpack_from("<H", row, 13)[0]]
    }
    items = [
        {
            "id": number, "name": name(row[:17]), "type": row[17],
            "effect": row[18], "icon": row[20], "value": row[21],
            "effectValue": row[22], "growth": row[23], "unique": bool(row[24]),
        }
        for number, row in enumerate(records(archive[1], 25))
    ]
    classes = [
        {"speed": row[0], "range": row[1], "growth": list(row[2:9]),
         "equipment": [kind for kind, allowed in enumerate(row[9:]) if allowed]}
        for row in records(archive[3], 27)
    ]
    terrain = [{"effect": list(row[:30]), "cost": list(row[30:])}
               for row in records(archive[4], 60)]
    spells = [
        {"id": number, "name": name(row[:11]), "type": row[11],
         "friendly": bool(row[12]), "range": row[13], "area": row[14],
         "cost": row[15], "icon": row[16], "learnAt": list(row[17:])}
        for number, row in enumerate(records(archive[5], 70))
    ]
    return {
        "characters": characters, "items": items, "classes": classes,
        "terrain": terrain, "spells": spells,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=default_source())
    parser.add_argument("--output", type=Path,
                        default=PROJECT_ROOT / "dist" / "assets" / "combat.js")
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(extract(args.source), ensure_ascii=False, separators=(",", ":"))
    args.output.write_text(f"window.CaoCombat = {data};\n", encoding="utf-8")


if __name__ == "__main__":
    main()
