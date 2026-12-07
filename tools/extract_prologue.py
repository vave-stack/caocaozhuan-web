"""Export the first two original EEX scripts and their deployment data.

The EEX container and parameter tags are described in
https://github.com/seedds/wagang-godot/blob/main/docs/eex.md . The layouts
below cover the opcodes present in this copy's R_00 and S_00.
"""

import argparse
import json
from pathlib import Path
from struct import unpack_from

from extract_art import Archive
from paths import PROJECT_ROOT, default_source


# The opcode is followed by tagged parameters. 04 holds a dword, 05 holds a
# NUL-terminated string, and each other tag holds a word.
PARAMETERS = {
    0x00: '', 0x02: '05', 0x03: '', 0x08: '2e', 0x09: '04', 0x0A: '',
    0x0B: '04 27', 0x0D: '', 0x0E: '', 0x10: '', 0x12: '05 02', 0x13: '04',
    0x14: '05', 0x15: '02 02 05', 0x16: '05', 0x19: '05', 0x1A: '05',
    0x1C: '', 0x1D: '', 0x21: '04 04 10 26 26', 0x23: '1e 04', 0x24: '09',
    0x25: '02 04 04', 0x27: '2d 0c 1a 1c 15', 0x2E: '02 02 26', 0x2F: '',
    0x30: '02 04 04 2b 0d', 0x31: '2c 02 04 04 04 04 03',
    0x32: '40 02 04 04 04 2b', 0x33: '02 0d 2b', 0x34: '02 0d',
    0x36: '02 23 04 24', 0x3A: '28 34 04', 0x3B: '02 0e 3e',
    0x3D: '17 49 26 02', 0x3E: '02 3b 49 3c 49 3d', 0x3F: '04 24',
    0x40: '48', 0x42: '', 0x43: '', 0x44: '',
    0x45: '26 26 04 3e 32 02 32 02 47 22', 0x48: '02 3b 49 3c 49 3d',
    0x49: '', 0x4A: '04 38 38 38 38 38 39 39 39 39 39', 0x4B: '04 04 04 2b 26',
    0x4C: '40 02 04', 0x4D: '41 02 04 04 04 04 04 03 2f 18 30 04 04',
    0x4E: '2c 02 04 04 04 04 03 07 02 04 04', 0x4F: '02 02 2b 26 26 26',
    0x50: '02 46 26 26', 0x51: '', 0x53: '2c 02 04 04 04 04 03 26',
    0x59: '04 17 49 17 49 17 49 26', 0x5A: '', 0x5C: '02', 0x6B: '04 04 4b 26',
}
ALLY_PARAMETERS = '02 26 04 04 2b 3e 45 07 02 04 04'
ENEMY_PARAMETERS = '02 26 26 04 04 2b 3e 45 07 02 04 04'
MISSING = 0xFFFF


class ScriptReader:
    def __init__(self, file):
        self.name = file.name
        self.data = file.read_bytes()
        self.pos = 0

    def error(self, message):
        return ValueError(f'{self.name} at {self.pos:#06x}: {message}')

    def integer(self, size):
        end = self.pos + size
        if end > len(self.data):
            raise self.error('read past end of file')
        value = int.from_bytes(self.data[self.pos:end], 'little')
        self.pos = end
        return value

    def parameter(self, expected):
        actual = self.integer(2)
        if actual != expected:
            raise self.error(f'parameter tag {actual:#x}, expected {expected:#x}')
        if actual == 5:
            end = self.data.index(0, self.pos)
            value = self.data[self.pos:end].decode('gbk')
            self.pos = end + 1
            return value
        return self.integer(4 if actual == 4 else 2)

    def parameters(self, pattern):
        return [self.parameter(int(tag, 16)) for tag in pattern.split()]

    def flag_group(self):
        return [self.integer(2) for _ in range(self.parameter(0x35))]

    def instruction(self, allow_if=False):
        offset = self.pos
        op = self.integer(2)
        instruction = {'op': op, 'offset': offset}
        if op == 1 and allow_if:
            instruction['args'] = []
            instruction['condition'] = self.instruction()
            length = self.integer(2)
            instruction['children'] = self.block(self.pos + length)
            return instruction
        if op == 5:
            args = [self.flag_group(), self.flag_group()]
        elif op == 0x46:
            args = [self.parameters(ALLY_PARAMETERS) for _ in range(20)]
        elif op == 0x47:
            args = [self.parameters(ENEMY_PARAMETERS) for _ in range(80)]
        elif op in PARAMETERS:
            args = self.parameters(PARAMETERS[op])
        else:
            raise self.error(f'unexpected opcode {op:#x}')
        instruction['args'] = args
        return instruction

    def block(self, end):
        instructions = []
        while self.pos < end:
            instructions.append(self.instruction(allow_if=True))
        if self.pos != end or not instructions or instructions[-1]['op'] != 0:
            raise self.error(f'invalid instruction block ending at {end:#06x}')
        return instructions

    def section(self):
        offset = self.pos
        length = self.integer(2)
        end = self.pos + length
        conditions = [self.instruction()]
        while conditions[-1]['op'] != 0:
            conditions.append(self.instruction())
        body_length = self.integer(2)
        if self.pos + body_length != end:
            raise self.error('section and body lengths disagree')
        return {'offset': offset, 'conditions': conditions, 'body': self.block(end)}

    def script(self):
        if self.data[:10] != b'EEX\0\x01\x02\0\0\0\0':
            raise self.error('expected the EEX 1.2 header with the default encoding')
        self.pos = 10
        offsets = [self.integer(4)]
        while self.pos < offsets[0]:
            offsets.append(self.integer(4))
        scenes = []
        for offset, end in zip(offsets, offsets[1:] + [len(self.data)]):
            if self.pos != offset:
                raise self.error(f'expected scene at {offset:#06x}')
            sections = [self.section() for _ in range(self.integer(2))]
            if self.pos != end:
                raise self.error(f'expected scene to end at {end:#06x}')
            scenes.append({'offset': offset, 'sections': sections})
        return {'scenes': scenes}


def instructions(sequences):
    for instruction in sequences:
        yield instruction
        if instruction['op'] == 1:
            yield instruction['condition']
            yield from instructions(instruction['children'])


def default(value, replacement):
    return replacement if value == MISSING else value


def deployment(slot, pid, x, y, direction, hidden, level, tier, ai, target, ai_x, ai_y):
    return {
        'slot': slot, 'pid': pid, 'x': x, 'y': y, 'direction': default(direction, 2),
        'hidden': bool(default(hidden, 0)), 'levelOffset': default(level, 0),
        'tier': default(tier, 2), 'ai': default(ai, 1),
        'aiTarget': default(target, None), 'aiX': ai_x, 'aiY': ai_y,
    }


def nonplayer_deployment(slot, row, enemy=False):
    pid, *details = row
    if enemy:
        kind, *details = details
    hidden, x, y, direction, level, tier, ai, target, ai_x, ai_y = details
    unit = deployment(slot, pid, x, y, direction, hidden, level, tier, ai, target, ai_x, ai_y)
    if enemy:
        unit['enemyKind'] = 3 if default(kind, 0) else 2
    return unit


def read_units(data):
    units = {}
    for pid, offset in enumerate(range(0, len(data), 32)):
        record = data[offset:offset + 32]
        name = record[:13].split(b'\0', 1)[0].decode('gbk', errors='replace')
        if not name:
            continue
        face = unpack_from('<H', record, 0x0D)[0]
        units[pid] = {
            'pid': pid, 'name': name, 'face': face + (7 if pid else 0),
            'storySprite': record[0x0F], 'classId': record[0x1A],
            'baseHp': unpack_from('<H', record, 0x17)[0], 'baseMp': record[0x19],
        }
    return units


def read_tutorial(source):
    # S_00's 10 instruction invokes a native procedure in this V4 build.
    # Dialogue strings are in the executable's .data section. The caller at
    # file offset 0x32759 links the lesson groups and gates the bonuses on
    # completion history; the empty history of a new game gets no bonus.
    data = (source / 'ekd5.YK000').read_bytes()
    if data[0x32759:0x32761] != bytes.fromhex('55 8b ec e8 23 1c 00 00'):
        raise ValueError('The native tutorial address does not match the V4 executable')

    def string(offset):
        end = data.index(0, offset)
        return data[offset:end].decode('gbk')

    def teacher(start, end):
        lines = []
        offset = start
        while offset < end:
            if data[offset]:
                lines.append(line(157, offset))
                offset = data.index(0, offset) + 1
            else:
                offset += 1
        return lines

    def line(pid, offset):
        return {'pid': pid, 'text': string(offset), 'offset': offset}

    def choices(offset):
        return [option.split('.', 1)[1] for option in string(offset).splitlines()]

    def reward(intro, prompt, accept, decline, announcement, levels, gold):
        return {
            'intro': teacher(intro, prompt), 'choices': choices(prompt),
            'accept': [line(0, accept[0]), line(157, accept[1])],
            'decline': [line(0, decline[0]), line(157, decline[1])],
            'announcement': string(announcement), 'levels': levels, 'gold': gold,
        }

    return {
        'intro': [line(157, 0x8B3C4), line(0, 0x8B3DC), line(157, 0x8B410), line(157, 0x8B448)],
        'returningIntro': teacher(0x8B498, 0x8B550),
        'firstChoice': choices(0x8B550),
        'accept': [line(0, 0x8B570)],
        'decline': [line(0, 0x8B594), line(157, 0x8B5E0)],
        'lessons': [
            teacher(0x8B698, 0x8B83C), teacher(0x8B83C, 0x8BB7C),
            teacher(0x8BB7C, 0x8BEA8), teacher(0x8BEA8, 0x8C364),
        ],
        'continuePrompt': line(157, 0x8B394), 'continueChoices': choices(0x8B3AC),
        'thanks': [line(0, 0x8B624), line(157, 0x8B650)],
        'farewell': [line(157, 0x8B370)],
        'rewardsByEndingCount': {
            1: reward(0x8C364, 0x8C3E0, (0x8C400, 0x8C41C), (0x8C434, 0x8C460), 0x8C488, [1], 2000),
            2: reward(0x8C49C, 0x8C524, (0x8C544, 0x8C560), (0x8C578, 0x8C5A4), 0x8C5CC, [2], 4000),
            3: reward(0x8C5E0, 0x8C674, (0x8C6A4, 0x8C6C0), (0x8C6D8, 0x8C704), 0x8C72C, [6, 3], 10000),
        },
        'bonusFarewell': line(157, 0x8C740),
        'completedAlbum': {
            'intro': teacher(0x8C774, 0x8C860), 'choices': choices(0x8C860),
            'accept': [line(0, 0x8C880), line(157, 0x8C894)], 'treasureAnnouncement': string(0x8C8CC),
            'decline': [line(0, 0x8C8E0), line(157, 0x8C90C)], 'goldAnnouncement': string(0x8C934), 'gold': 30000,
        },
    }


def read_battle(source, script):
    setup = list(instructions(script['scenes'][0]['sections'][0]['body']))
    settings = next(i['args'] for i in setup if i['op'] == 0x45)
    allies = next(i['args'] for i in setup if i['op'] == 0x46)
    enemies = next(i['args'] for i in setup if i['op'] == 0x47)
    scene = next(i['args'] for i in setup if i['op'] == 0x27)
    map_id = scene[4]
    terrain = Archive(source / 'Hexzmap.e5')[map_id]
    width, height = (value // 3 for value in terrain[:2])
    if width * height != len(terrain) - 2:
        raise ValueError('Invalid battle map dimensions')
    title_offset = 50000 + map_id * 200
    title = (source / 'Imsg.e5').read_bytes()[title_offset:title_offset + 200]
    slot, x, y, direction, hidden = next(i['args'] for i in setup if i['op'] == 0x4B)
    level = default(settings[3], 0)
    return {
        'title': title.split(b'\0', 1)[0].decode('gbk'),
        'mapId': map_id, 'width': width, 'height': height, 'turnLimit': settings[2],
        'levelOffset': level if level <= 50 else 50 - level,
        'climate': settings[8], 'initialWeather': settings[9], 'lossIfDefeated': settings[7],
        'player': [deployment(slot, 0, x, y, direction, hidden, 0, 0, 7, MISSING, 0, 0)],
        # Placement levels offset the average level of the starting party.
        'allies': [nonplayer_deployment(i, row) for i, row in enumerate(allies, 15) if row[0] != MISSING],
        'enemies': [nonplayer_deployment(i, row, enemy=True) for i, row in enumerate(enemies, 35) if row[0] != MISSING],
        'conditions': next(i['args'][0] for i in setup if i['op'] == 0x19),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', nargs='?', type=Path)
    parser.add_argument('--source', dest='source_option', type=Path)
    parser.add_argument('--output', type=Path, default=PROJECT_ROOT / 'dist' / 'assets' / 'prologue.js')
    args = parser.parse_args()
    args.source = args.source_option or args.source or default_source()
    opening = ScriptReader(args.source / 'R_00.eex').script()
    battle = ScriptReader(args.source / 'S_00.eex').script()
    data = {
        'version': 1, 'R_00': opening, 'S_00': battle,
        'units': read_units(Archive(args.source / 'Data.e5')[0]),
        'battle': read_battle(args.source, battle), 'tutorial': read_tutorial(args.source),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    args.output.write_text(f'window.CAOCAO_PROLOGUE = {payload};\n', encoding='utf-8')


if __name__ == '__main__':
    main()
