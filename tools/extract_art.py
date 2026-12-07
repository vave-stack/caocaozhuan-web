"""Extract the opening and first battle's media from a local copy of Cao Cao Zhuan.

Format references:
https://github.com/yinchuan/LSReader#archive-format
https://www.xycq.org.cn/forum/viewthread.php?page=2&tid=35276
https://github.com/seedds/wagang-godot/blob/main/docs/gfx.md
https://xycq.org.cn/forum/archiver/tid-57588.html
"""

import argparse
import json
from pathlib import Path
from shutil import copyfile
from struct import unpack_from

from PIL import Image
from paths import PROJECT_ROOT, default_source


class Archive:
    def __init__(self, path):
        self.data = path.read_bytes()
        if not self.data.startswith(b"Ls12"):
            raise ValueError(f"{path.name} isn't an Ls12 archive")
        self.dictionary = self.data[16:272]
        self.entries = []
        offset = 272
        while self.data[offset:offset + 4] != bytes(4):
            packed, size, start = unpack_from(">III", self.data, offset)
            if packed > size or start + packed > len(self.data):
                raise ValueError(f"{path.name} has an invalid entry at {offset}")
            self.entries.append((packed, size, start))
            offset += 12

    def __getitem__(self, index):
        packed, size, start = self.entries[index]
        payload = self.data[start:start + packed]
        if packed == size:
            return payload

        bit_position = 0

        def read_bit():
            nonlocal bit_position
            byte, bit = divmod(bit_position, 8)
            bit_position += 1
            return (payload[byte] >> (7 - bit)) & 1

        def read_symbol():
            width = 1
            while read_bit():
                width += 1
            tail = 0
            for _ in range(width):
                tail = tail * 2 + read_bit()
            return (1 << width) - 2 + tail

        result = bytearray()
        while len(result) < size:
            symbol = read_symbol()
            if symbol < 256:
                result.append(self.dictionary[symbol])
                continue
            distance = symbol - 256
            length = read_symbol() + 3
            if not 0 < distance <= len(result) or len(result) + length > size:
                raise ValueError(f"Invalid Ls12 back reference in entry {index}")
            for _ in range(length):
                result.append(result[-distance])
        return bytes(result)


def rgb_palette(raw):
    # The 246-colour palettes omit the ten Windows-reserved entries on either
    # side. Some palettes explicitly include the two blocks as placeholders.
    low_system = [
        (0, 0, 0), (128, 0, 0), (0, 128, 0), (128, 128, 0), (0, 0, 128),
        (128, 0, 128), (0, 128, 128), (192, 192, 192), (192, 220, 192), (166, 202, 240),
    ]
    high_system = [
        (255, 251, 240), (160, 160, 164), (128, 128, 128), (255, 0, 0), (0, 255, 0),
        (255, 255, 0), (0, 0, 255), (255, 0, 255), (0, 255, 255), (255, 255, 255),
    ]
    if len(raw) == 738:
        raw = raw[30:]
    elif len(raw) == 768:
        raw = raw[30:-30]
    else:
        raise ValueError(f"Unexpected palette with {len(raw)} bytes")
    colors = low_system + [(r, g, b) for b, r, g in zip(raw[::3], raw[1::3], raw[2::3])] + high_system
    return bytes(channel for pixel in colors for channel in pixel)


def untile(raw, columns, rows, cell):
    width = columns * cell
    pixels = bytearray(width * rows * cell)
    if len(raw) < len(pixels):
        raise ValueError("The source doesn't contain enough pixels")
    for y in range(rows):
        for x in range(columns):
            tile = (y * columns + x) * cell * cell
            for row in range(cell):
                source = tile + row * cell
                destination = (y * cell + row) * width + x * cell
                pixels[destination:destination + cell] = raw[source:source + cell]
    return bytes(pixels)


def indexed_image(pixels, width, height, palette, transparent=False):
    image = Image.frombytes("P", (width, height), pixels)
    image.putpalette(palette)
    if transparent:
        image.info["transparency"] = 0
    return image


def save_png(path, pixels, width, height, palette, transparent=False):
    indexed_image(pixels, width, height, palette, transparent).save(path)


def extract_battle_art(source, output):
    map_data = Archive(source / "Hexzmap.e5")[0]
    columns, rows = (value // 3 for value in map_data[:2])
    terrain = map_data[2:]
    if len(terrain) != columns * rows:
        raise ValueError("The map terrain grid has an unexpected size")
    map_palette = rgb_palette(Archive(source / "Spalet.e5")[0])
    cell = 48
    pixels = untile((source / "Hm00.e5").read_bytes(), columns, rows, cell)
    save_png(output / "map.png", pixels, columns * cell, rows * cell, map_palette)
    terrain_json = json.dumps({
        "width": columns,
        "height": rows,
        "cell": cell,
        "terrain": [list(terrain[i:i + columns]) for i in range(0, len(terrain), columns)],
    }, separators=(",", ":"))
    (output / "terrain.json").write_text(terrain_json + "\n", encoding="utf-8")
    (output / "terrain.js").write_text(f"window.CaoTerrain = {terrain_json};\n", encoding="utf-8")

    units = (1, 10, 19, 64, 73, 83, 102, 108, 123, 125, 126)
    for action, size, frames in (("mov", 48, 11), ("atk", 64, 12), ("spc", 48, 5)):
        archive = Archive(source / f"Unit_{action}.e5")
        for unit in units:
            pixels = archive[unit]
            save_png(output / f"unit-{unit}-{action}.png", pixels, size, size * frames,
                     map_palette, transparent=True)

    marks = (source / "Mark.e5").read_bytes()
    fire_start = 0x8BC0
    save_png(output / "effect-fire.png", marks[fire_start:fire_start + 48 * 192],
             48, 192, map_palette, transparent=True)

    effects = Archive(source / "Meff.e5")
    # Strategy ID to original effect archive entry, with repeated pictures
    # expanded into the exact sequence of animation records.
    for strategy, index in {10: 4, 23: 20, 25: 21, 33: 23, 39: 9}.items():
        animation = effects[index]
        frames, pictures, _, own_palette, _, width, height, _ = unpack_from("<4B4I", animation)
        if own_palette:
            raise ValueError(f"Unexpected individual palette in strategy effect {index}")
        frame_size = width * height
        start = 20 + frames * 20
        sequence = bytearray()
        for tick in range(frames):
            image = animation[20 + tick * 20]
            if image >= pictures:
                raise ValueError(f"Invalid image reference in strategy effect {index}")
            offset = start + image * frame_size
            sequence.extend(animation[offset:offset + frame_size])
        save_png(output / f"effect-strategy-{strategy}.png", bytes(sequence), width, height * frames,
                 map_palette, transparent=True)

    # Effect 105 shows the original Phoenix animation. It uses the same battle
    # palette. Screen blending and its timing are chosen by the renderer.
    phoenix = (source / "Mcall05.e5").read_bytes()
    records, pictures, _, own_palette, _, width, height, _ = unpack_from("<4B4I", phoenix)
    if own_palette or pictures != 30 or (width, height) != (300, 300):
        raise ValueError("Unexpected Phoenix animation format")
    frame_size = width * height
    start = 20 + records * 20
    atlas = Image.new("P", (width * 6, height * 5))
    atlas.putpalette(map_palette)
    atlas.info["transparency"] = 0
    for index in range(pictures):
        frame = phoenix[start + index * frame_size:start + (index + 1) * frame_size]
        image = indexed_image(frame, width, height, map_palette)
        atlas.paste(image, ((index % 6) * width, (index // 6) * height))
    atlas.save(output / "effect-105.png")


def extract_story_art(source, output):
    logo_palette = rgb_palette(Archive(source / "Logo_p.e5")[0])
    title = Archive(source / "Logo.e5")[0]
    save_png(output / "title.png", title, 640, 400, logo_palette)

    faces = Archive(source / "Face.e5")
    for face in (0, 13, 39, 40, 153, 154, 175, 177, 178, 179, 180, 181, 184, 185, 191, 213):
        save_png(output / f"face-{face}.png", faces[face], 64, 80, logo_palette)

    # Scene type 2 points to room 30, in the room block starting at 40.
    scene = 30
    entry = 40 + scene
    scene_palette = rgb_palette(Archive(source / "Pmpalet.e5")[entry])
    raw_scene = Archive(source / "Mmap.e5")[entry]
    pixels = untile(raw_scene, 80, 50, 8)
    save_png(output / f"scene-{scene}.png", pixels, 640, 400, scene_palette)

    actors = Archive(source / "Pmapobj.e5")
    people = Archive(source / "Data.e5")[0]
    frame_width, frame_height, frames = 48, 64, 20
    frame_size = frame_width * frame_height
    for person in (0, 157, 181, 182):
        sprite = unpack_from("<H", people, person * 32 + 0x0F)[0]
        front, back = actors[sprite * 2], actors[sprite * 2 + 1]
        atlas = Image.new("P", (frame_width * frames, frame_height * 4))
        atlas.putpalette(scene_palette)
        atlas.info["transparency"] = 0
        # R directions are NE (back), SE (mirrored front), SW (front),
        # NW (mirrored back). Place the original frame sequence on each row.
        for direction, (pixels, mirror) in enumerate(((back, False), (front, True),
                                                        (front, False), (back, True))):
            for index in range(frames):
                frame = pixels[index * frame_size:(index + 1) * frame_size]
                image = indexed_image(frame, frame_width, frame_height, scene_palette)
                if mirror:
                    image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                atlas.paste(image, (index * frame_width, direction * frame_height))
        atlas.save(output / f"actor-{person}-sheet.png")


def extract_audio(source, output):
    for track in (7, 8, 9, 13, 18):
        copyfile(source / "SoundTrk" / f"{track:02d}-AudioTrack {track:02d}.mp3",
                 output / f"bgm-{track:02d}.mp3")
    cues = (0, 1, 2, 4, 6, 7, 8, 9, 11, 13, 15, 16, 17, 18, 19, 23, 24, 25,
            26, 27, 28, 29, 30, 32, 33, 34, 35, 36, 37, 39, 40, 41, 42)
    waves = {effect: f"Se{effect:02d}.wav" for effect in cues}
    for effect in (0, 1, 3, 4, 5, 12, 19, 22, 23, 25, 27, 28):
        waves[100 + effect] = f"Se_m_{effect:02d}.wav"
    waves[201] = "Se_e_01.wav"
    for effect, filename in waves.items():
        copyfile(source / filename, output / f"sfx-{effect}.wav")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=default_source())
    parser.add_argument("--output", type=Path, default=PROJECT_ROOT / "dist" / "assets")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    extract_battle_art(args.source, args.output)
    extract_story_art(args.source, args.output)
    extract_audio(args.source, args.output)


if __name__ == "__main__":
    main()
