(() => {
  'use strict';

  const rules = window.CaoCombat;
  const directions = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  const facings = ['up', 'right', 'down', 'left'];
  const statNames = ['attack', 'defense', 'mind', 'agility', 'morale'];
  const names = {
    0: '群雄',
    3: '步兵',
    6: '弓兵',
    9: '轻骑兵',
    24: '策士',
    27: '风水士',
    30: '道士',
    40: '黄巾军',
  };
  const sprites = { 0: 108, 3: 125, 32: 123, 33: 126, 157: 73 };
  const generics = { 3: 1, 6: 19, 9: 10, 24: 64, 27: 73, 30: 83, 40: 102 };
  const leaders = [146, 147];
  const healingTerrain = { 18: 25, 19: 20, 20: 20, 21: 15, 22: 20 };
  // Terrain switches and climate table from the original V4 executable.
  const windTerrain = new Set([0, 1, 3, 4, 7, 8, 9, 10, 13]);
  const fireTerrain = new Set([0, 1, 2, 8, 16, 18, 19, 20, 21, 22, 23, 24]);
  const climates = [
    [0, 0, 0, 1, 2, 3],
    [0, 0, 0, 0, 1, 2],
    [0, 1, 2, 2, 3, 3],
    [0, 0, 1, 1, 4, 4],
    [0, 1, 4, 4, 4, 4],
  ];
  const statusNames = { poison: '中毒', confusion: '混乱', immobile: '麻痹', silence: '禁咒' };
  const magic = {
    0: { kind: 'damage', power: 70 },
    10: { kind: 'damage', power: 50 },
    20: { kind: 'drain', power: 70 },
    23: { kind: 'debuff', stat: 'agility' },
    25: { kind: 'debuff', stat: 'morale' },
    33: { kind: 'poison', power: 70, accuracy: 0.9 },
    39: { kind: 'heal' },
    41: { kind: 'heal' },
    44: { kind: 'mp' },
    46: { kind: 'cure' },
    49: { kind: 'buff', stat: 'agility' },
    51: { kind: 'buff', stat: 'morale' },
    53: { kind: 'buff', stat: 'attack' },
    55: { kind: 'buff', stat: 'defense' },
    61: { kind: 'buff', stat: 'mind' },
    63: { kind: 'boost' },
    65: { kind: 'damage', power: 100 },
  };
  const itemEffects = {
    63: 'heal',
    64: 'mp',
    65: 'confusion',
    66: 'poison',
    67: 'immobile',
    68: 'silence',
    69: 'cure',
  };

  const family = (id) => (id < 39 ? Math.floor(id / 3) : id - 26);
  const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const boxDistance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const friendly = (a, b) => (a.side === 'enemy') === (b.side === 'enemy');
  const onMap = (unit) => unit.visible && !unit.retreated && unit.hp > 0;
  const living = (state) => state.units.filter(onMap);
  const getUnit = (state, id) => state.units.find((unit) => unit.id === Number(id));
  const tile = (state, x, y) => state.terrain?.[y]?.[x] ?? 0;
  const ended = (state) => state.phase === 'won' || state.phase === 'lost';
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

  function random(state, max) {
    state.rngSeed = (Math.imul(state.rngSeed, 214013) + 2531011) >>> 0;
    return ((state.rngSeed >>> 16) & 0x7fff) % max;
  }

  function emit(state, type, fields) {
    state.events.push({ type, turn: state.turn, phase: state.phase, ...fields });
  }

  function equipmentFor(character, classData, level, side, pid) {
    if (side === 'ally') return [23, character.equipment[1], character.equipment[2]];
    const quality = Math.min(2, Math.floor(level / 18));
    const weapon = Math.floor(classData.equipment.find((kind) => kind < 14) / 2) * 3 + quality;
    const armor =
      38 + Math.floor((classData.equipment.find((kind) => kind >= 14) - 14) / 2) * 3 + quality;
    return [weapon, armor, pid === 146 ? 76 : character.equipment[2]];
  }

  function recalculate(unit, starting = false) {
    const character = rules.characters[unit.id];
    const klass = rules.classes[unit.classId];
    const gain = unit.level - (unit.side === 'ally' ? 0 : 1);
    const hp = unit.maxHp ?? 0;
    const mp = unit.maxMp ?? 0;
    const bonuses = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const [slot, id] of unit.equipment.entries()) {
      const item = rules.items[id];
      if (!item) continue;
      const value = Math.min(255, item.value + (unit.equipmentLevel[slot] - 1) * item.growth);
      if (item.type < 10) bonuses[0] += value;
      else if (item.type < 14) bonuses[2] += value;
      else if (item.type < 18) bonuses[1] += value;
      else if (item.type === 29) bonuses[5] += value;
      else if (item.type === 30) bonuses[6] += value;
      else if (item.type === 32) bonuses[7] += value;
    }
    for (const [index, name] of statNames.entries()) {
      const raw = character.stats[index];
      const aptitude = raw >= 45 ? 4 : raw >= 35 ? 3 : raw >= 25 ? 2 : 1;
      const growth = Math.floor((klass.growth[index] + aptitude) / 2);
      unit[name] = raw + gain * growth + bonuses[index];
    }
    unit.power = unit.attack;
    unit.maxHp = character.baseHp + gain * klass.growth[5] + bonuses[5];
    unit.maxMp = character.baseMp + gain * klass.growth[6] + bonuses[6];
    unit.hp = starting ? unit.maxHp : Math.min(unit.maxHp, unit.hp + unit.maxHp - hp);
    unit.mp = starting ? unit.maxMp : Math.min(unit.maxMp, unit.mp + unit.maxMp - mp);
    unit.speed = klass.speed + bonuses[7];
    unit.rangeCode = klass.range;
    unit.range = [1, 1, 2, 3, 4, 2, 2, 4, 5, 3, 99, 0, 3, 4, 4, 6][klass.range];
  }

  function prepare(entry, side, baseLevel) {
    const character = rules.characters[entry.pid];
    const offset = entry.levelOffset > 50 ? 50 - entry.levelOffset : entry.levelOffset || 0;
    const level = side === 'ally' ? clamp(baseLevel, 1, 50) : clamp(baseLevel + offset, 1, 50);
    const classId = character.classId;
    const eqLevel = Math.min(3, 1 + Math.floor((level % 18) / 6));
    const unit = {
      ...entry,
      id: entry.pid,
      dataId: entry.pid,
      name: character.name,
      faceId: character.face,
      spriteId: sprites[entry.pid] ?? generics[classId],
      side,
      classId,
      role: names[classId] ?? '部队',
      level,
      exp: character.exp,
      rawStats: character.stats.map((value) => value * 2),
      facing: facings[entry.direction] ?? 'down',
      deployment: { x: entry.x, y: entry.y },
      visible: !entry.hidden,
      retreated: false,
      moved: false,
      acted: false,
      statuses: {},
      buffs: {},
      equipment: equipmentFor(character, rules.classes[classId], level, side, entry.pid),
      equipmentLevel: side === 'ally' ? [1, 1, 1] : [eqLevel, eqLevel, 1],
      equipmentExp: [0, 0, 0],
    };
    recalculate(unit, true);
    return unit;
  }

  function create({
    width = 20,
    height = 20,
    terrain = window.CaoTerrain?.terrain,
    battle = window.CAOCAO_PROLOGUE?.battle,
    turnLimit = battle?.turnLimit ?? 20,
    scripted = false,
    seed = Date.now(),
    rngSeed = seed,
    inventory = {},
    playerLevel = 3,
    weather = battle?.initialWeather ?? 1,
  } = {}) {
    if (!battle || !rules) throw new Error('Missing first battle data');
    const enemyBase = Math.max(1, playerLevel + (battle.levelOffset ?? -2));
    const units = [
      ...battle.player.map((entry) => prepare(entry, 'ally', playerLevel)),
      ...battle.allies.map((entry) => prepare(entry, 'friend', enemyBase)),
      ...battle.enemies.map((entry) => prepare(entry, 'enemy', enemyBase)),
    ];
    if (!scripted) {
      for (const [id, x, y] of [
        [0, 10, 6],
        [32, 9, 6],
        [3, 8, 5],
        [33, 12, 5],
        [258, 9, 7],
        [259, 10, 7],
      ]) {
        Object.assign(
          units.find((unit) => unit.id === id),
          { x, y, visible: true },
        );
      }
      for (const id of [235, 334])
        Object.assign(
          units.find((unit) => unit.id === id),
          { visible: false, retreated: true, hp: 0 },
        );
    }
    return {
      width,
      height,
      terrain: terrain?.map((row) => row.slice()),
      units,
      turn: scripted ? 1 : 2,
      turnLimit,
      phase: 'player',
      weatherLevel: weather,
      climate: battle.climate ?? 1,
      weather: climates[battle.climate ?? 1][weather],
      scripted,
      rngSeed: rngSeed >>> 0,
      inventory: { ...inventory },
      log: [],
      events: [],
    };
  }

  function setUnit(state, pid, changes) {
    const unit = getUnit(state, pid);
    if (!unit) return undefined;
    const { statuses, buffs, direction, ...values } = changes;
    Object.assign(unit, values);
    if (statuses) Object.assign(unit.statuses, statuses);
    if (buffs) Object.assign(unit.buffs, buffs);
    if (direction !== undefined) unit.facing = facings[direction] ?? unit.facing;
    unit.hp = clamp(unit.hp, 0, unit.maxHp);
    unit.mp = clamp(unit.mp, 0, unit.maxMp);
    if (unit.retreated) unit.visible = false;
    return unit;
  }

  function moveCost(state, unit, x, y) {
    const cost = rules.terrain[family(unit.classId)].cost[tile(state, x, y)];
    return cost === 255 ? Infinity : cost;
  }

  function movement(state, unit, budget = Math.max(0, unit.speed + (unit.buffs.move?.value ?? 0))) {
    const index = (x, y) => y * state.width + x;
    const inside = (x, y) => x >= 0 && x < state.width && y >= 0 && y < state.height;
    const occupants = new Map(living(state).map((other) => [index(other.x, other.y), other]));
    const start = { x: unit.x, y: unit.y, cost: 0, parent: null };
    const discovered = new Map([[index(start.x, start.y), start]]);
    const open = [start];
    const options = [start];
    if (
      unit.statuses.immobile ||
      unit.statuses.confusion ||
      moveCost(state, unit, unit.x, unit.y) === Infinity
    )
      return options;
    while (open.length) {
      open.sort((a, b) => b.cost - a.cost || b.y - a.y || b.x - a.x);
      const current = open.pop();
      if (discovered.get(index(current.x, current.y)) !== current) continue;
      if (current !== start) {
        if (!occupants.has(index(current.x, current.y))) options.push(current);
        if (inEnemyZone(current)) continue;
      }
      for (const [dx, dy] of directions) {
        const x = current.x + dx;
        const y = current.y + dy;
        if (!inside(x, y)) continue;
        const key = index(x, y);
        const other = occupants.get(key);
        if (other && !friendly(unit, other)) continue;
        const cost = current.cost + moveCost(state, unit, x, y);
        if (cost > budget || cost >= (discovered.get(key)?.cost ?? Infinity)) continue;
        const next = { x, y, cost, parent: current };
        discovered.set(key, next);
        open.push(next);
      }
    }
    return options;
    function inEnemyZone(point) {
      return directions.some(([dx, dy]) => {
        const x = point.x + dx;
        const y = point.y + dy;
        const neighbour = inside(x, y) ? occupants.get(index(x, y)) : undefined;
        return neighbour && !friendly(unit, neighbour);
      });
    }
  }

  function active(state, id) {
    const unit = getUnit(state, id);
    return state.phase === 'player' &&
      unit?.side === 'ally' &&
      onMap(unit) &&
      !unit.acted &&
      !unit.statuses.confusion
      ? unit
      : undefined;
  }

  function reachable(state, id) {
    const unit = active(state, id);
    return unit && !unit.moved ? inspectReachable(state, id) : [];
  }

  function inspectReachable(state, id) {
    const unit = getUnit(state, id);
    if (!unit || !onMap(unit)) return [];
    return movement(state, unit, unit.ai === 2 ? 0 : undefined)
      .slice(1)
      .map(({ x, y, cost }) => ({ x, y, cost }));
  }

  function facing(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (!dx && !dy) return a.facing;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'right' : 'left';
    return dy > 0 ? 'down' : 'up';
  }

  function relocate(state, unit, point) {
    if (!distance(unit, point)) return;
    const from = { x: unit.x, y: unit.y };
    const fromFacing = unit.facing;
    const path = [];
    for (let cell = point; cell; cell = cell.parent) path.push({ x: cell.x, y: cell.y });
    path.reverse();
    unit.facing = facing(point.parent ?? unit, point);
    unit.x = point.x;
    unit.y = point.y;
    unit.moved = true;
    emit(state, 'move', { pid: unit.id, from, fromFacing, to: { x: unit.x, y: unit.y }, path });
  }

  function move(state, id, x, y) {
    const unit = active(state, id);
    if (!unit || unit.moved) return false;
    const point = movement(state, unit).find(
      (cell) => cell.cost > 0 && cell.x === x && cell.y === y,
    );
    if (!point) return false;
    relocate(state, unit, point);
    return true;
  }

  function undoMove(state, id) {
    const unit = active(state, id);
    if (!unit?.moved) return false;
    const event = state.events.findLast(
      (event) => event.type === 'move' && event.pid === unit.id && event.turn === state.turn,
    );
    if (!event || living(state).some((other) => other !== unit && !distance(other, event.from)))
      return false;
    Object.assign(unit, event.from, { moved: false, facing: event.fromFacing });
    emit(state, 'undo', { pid: unit.id, to: event.from });
    return true;
  }

  function inRange(code, a, b, self = false) {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    const dist = dx + dy;
    if (!dist) return self;
    switch (code) {
      case 0:
        return dist === 1;
      case 1:
        return Math.max(dx, dy) === 1;
      case 2:
        return dist === 2;
      case 3:
        return dist >= 2 && dist <= 3;
      case 4:
        return dist >= 2 && dist <= 4;
      case 5:
        return Math.min(dx, dy) === 0 && dist <= 2;
      case 6:
        return dist <= 2;
      case 7:
        return dist >= 3 && dist <= 4;
      case 8:
        return dist >= 3 && dist <= 5;
      case 9:
        return dist === 3;
      case 10:
        return true;
      case 12:
        return dist <= 3;
      case 13:
        return dist <= 4;
      case 14:
        return Math.max(dx, dy) === 3 && Math.min(dx, dy) <= 1;
      case 15:
        return Math.max(dx, dy) === 3 && Math.min(dx, dy) < 3;
      default:
        return false;
    }
  }

  function attackTargets(state, unit, position = unit) {
    if (unit.statuses.fear) return [];
    return living(state).filter(
      (target) => !friendly(unit, target) && inRange(unit.rangeCode, position, target),
    );
  }

  function targets(state, id) {
    const unit = active(state, id);
    return unit ? attackTargets(state, unit) : [];
  }

  function inspectAttack(state, id) {
    const unit = getUnit(state, id);
    if (!unit || !onMap(unit) || unit.statuses.fear || unit.statuses.confusion) return [];
    const positions = [unit, ...inspectReachable(state, id)];
    const cells = [];
    for (let y = 0; y < state.height; y += 1) {
      for (let x = 0; x < state.width; x += 1) {
        const cell = { x, y };
        if (positions.some((position) => inRange(unit.rangeCode, position, cell))) cells.push(cell);
      }
    }
    return cells;
  }

  function stat(unit, name) {
    const adjustment = unit.buffs[name];
    return Math.trunc(unit[name] * (adjustment > 3 ? 1.2 : adjustment < 3 ? 0.7 : 1));
  }

  function tileModifier(state, unit) {
    return rules.terrain[family(unit.classId)].effect[tile(state, unit.x, unit.y)] / 10;
  }

  function effect(unit, id) {
    return unit.equipment.reduce((amount, itemId) => {
      const item = rules.items[itemId];
      if (item?.effect === id) return amount + item.effectValue;
      if (item?.type === id) return amount + item.value;
      return amount;
    }, 0);
  }

  function damage(state, actor, target, counter = false) {
    const a = family(actor.classId);
    const d = family(target.classId);
    let factor = 1;
    if (a === 1 && [2, 7].includes(d)) factor = 1.5;
    if ([2, 4, 7].includes(a) && [3, 16, 17].includes(d)) factor = 1.5;
    if (a === 1 && d === 3) factor = 0.6;
    const atk = Math.trunc(stat(actor, 'attack') * tileModifier(state, actor));
    const def = Math.trunc(stat(target, 'defense') * tileModifier(state, target));
    const amount = (Math.trunc((atk - def) / 2) + actor.level + 25) * factor * (counter ? 0.75 : 1);
    return Math.max(1, Math.trunc(amount));
  }

  function hitCurve(a, d) {
    const ratio = a / Math.max(1, d);
    if (ratio >= 1) return Math.min(100, Math.floor(10 * ratio + 80));
    if (ratio >= 0.5) return Math.floor(60 * ratio + 30);
    return Math.max(30, Math.floor(90 * ratio));
  }

  function hitRate(actor, target) {
    if (target.statuses.confusion) return 100;
    return clamp(
      hitCurve(stat(actor, 'agility'), stat(target, 'agility')) +
        effect(actor, 39) -
        effect(target, 53) -
        effect(target, 55),
      0,
      100,
    );
  }

  function extraRate(actor, target, name) {
    const ratio = stat(actor, name) / Math.max(1, stat(target, name));
    if (ratio >= 2) return Math.min(100, Math.trunc((ratio - 2) * 80 + 20));
    if (ratio >= 1) return Math.trunc((ratio - 1) * 18 + 2);
    return 1;
  }

  function setOutcome(state, phase) {
    if (ended(state) || !['won', 'lost'].includes(phase)) return false;
    state.phase = phase;
    emit(state, 'outcome', { outcome: phase });
    return true;
  }

  function checkResult(state) {
    if (ended(state)) return state.phase;
    if (getUnit(state, 0)?.retreated || state.turn > state.turnLimit) {
      if (!state.scripted) setOutcome(state, 'lost');
      return 'lost';
    }
    if (leaders.every((pid) => getUnit(state, pid)?.retreated)) {
      if (!state.scripted) setOutcome(state, 'won');
      return 'won';
    }
    return state.phase;
  }

  function takeDamage(state, target, amount, actor) {
    target.hp = Math.max(0, target.hp - amount);
    if (target.hp > 0) return;
    target.visible = false;
    target.retreated = true;
    state.log.push(target.name + '退场。');
    emit(state, 'defeat', { pid: target.id, byPid: actor?.id ?? null, side: target.side });
    checkResult(state);
  }

  function experience(state, actor, target, defeated, spell = false) {
    if (actor.side !== 'ally' || actor.level >= 50) return;
    const delta = target.level - actor.level;
    const kill = delta > 0 ? Math.min(200, 32 + delta * 8) : Math.max(10, 32 + delta * 4);
    const normal =
      delta > 0
        ? Math.min(100, (spell ? 10 : 8) + delta * (spell ? 4 : 2))
        : spell
          ? Math.max(5, 10 + Math.trunc(delta / 2))
          : Math.max(1, 8 + delta);
    const amount = defeated ? kill * (leaders.includes(target.id) ? 2 : 1) : normal;
    actor.exp += amount;
    emit(state, 'experience', { pid: actor.id, amount });
    while (actor.exp >= 100 && actor.level < 50) {
      actor.exp -= 100;
      actor.level += 1;
      recalculate(actor);
      state.log.push(actor.name + '升为' + actor.level + '级。');
      emit(state, 'level', { pid: actor.id, level: actor.level });
    }
    if (actor.level >= 50) actor.exp = 255;
  }

  function equipmentExperience(state, unit, slot, amount) {
    const item = rules.items[unit.equipment[slot]];
    const maxLevel = item?.unique ? 9 : 3;
    if (unit.side !== 'ally' || !item || unit.equipmentLevel[slot] >= maxLevel) return;
    unit.equipmentExp[slot] += amount;
    if (unit.equipmentExp[slot] < 100) return;
    unit.equipmentExp[slot] -= 100;
    unit.equipmentLevel[slot] += 1;
    if (unit.equipmentLevel[slot] === maxLevel) unit.equipmentExp[slot] = 255;
    recalculate(unit);
    emit(state, 'equipmentLevel', {
      pid: unit.id,
      itemId: item.id,
      level: unit.equipmentLevel[slot],
    });
  }

  function strike(state, actor, target, counter = false, second = false) {
    actor.facing = facing(actor, target);
    target.facing = facing(target, actor);
    const hit = random(state, 100) < hitRate(actor, target);
    const critical = hit && random(state, 100) < extraRate(actor, target, 'morale');
    const base = damage(state, actor, target, counter) * (critical ? 1.5 : 1);
    const amount = hit ? clamp(Math.trunc(base) + damageJitter(state), 1, target.hp) : 0;
    const label = counter ? '反击' : second ? '连击' : '攻击';
    state.log.push(
      actor.name +
        label +
        target.name +
        '，' +
        (hit ? (critical ? '致命一击，' : '') + amount + ' 点伤害。' : '未命中。'),
    );
    emit(state, 'attack', {
      pid: actor.id,
      targetPid: target.id,
      damage: amount,
      hit,
      critical,
      counter,
      second,
    });
    if (amount) takeDamage(state, target, amount, actor);
    return amount;
  }

  function damageJitter(state) {
    const roll = random(state, 7);
    return roll > 2 ? roll - 2 : -roll;
  }

  function rewardAttack(state, actor, target, landed) {
    experience(state, actor, target, target.retreated);
    equipmentExperience(state, actor, 0, landed ? (actor.level > target.level ? 2 : 3) : 1);
    equipmentExperience(state, target, 1, landed ? (target.level > actor.level ? 2 : 3) : 1);
  }

  function exchange(state, actor, target) {
    actor.acted = true;
    let landed = strike(state, actor, target);
    if (onMap(target) && random(state, 100) < extraRate(actor, target, 'agility'))
      landed += strike(state, actor, target, false, true);
    rewardAttack(state, actor, target, landed);
    if (
      onMap(target) &&
      !target.statuses.confusion &&
      !target.statuses.fear &&
      inRange(target.rangeCode, target, actor)
    ) {
      rewardAttack(state, target, actor, strike(state, target, actor, true));
    }
  }

  function attack(state, id, targetId) {
    const unit = active(state, id);
    const target = targets(state, id).find((other) => other.id === Number(targetId));
    if (!unit || !target) return false;
    exchange(state, unit, target);
    return true;
  }

  function wait(state, id) {
    const unit = active(state, id);
    if (!unit) return false;
    unit.acted = true;
    emit(state, 'wait', { pid: unit.id });
    return true;
  }

  function learned(unit) {
    if (unit.statuses.silence) return [];
    return rules.spells.filter(
      (spell) =>
        magic[spell.id] &&
        spell.learnAt[unit.classId] > 0 &&
        spell.learnAt[unit.classId] <= unit.level,
    );
  }

  function actions(state, id) {
    const unit = active(state, id);
    if (!unit) return { spells: [], items: [] };
    const spells = learned(unit).map((spell) => ({
      ...spell,
      ...magic[spell.id],
      enabled: spell.cost <= unit.mp,
    }));
    const items = Object.entries(state.inventory)
      .filter(([id, count]) => count > 0 && itemEffects[rules.items[id]?.type])
      .map(([id, count]) => ({
        ...rules.items[id],
        count,
        kind: itemEffects[rules.items[id].type],
      }));
    return { spells, items };
  }

  function canCastOn(state, unit, spell, target, position = unit) {
    if (!onMap(target) || friendly(unit, target) !== spell.friendly) return false;
    const terrain = tile(state, target.x, target.y);
    if (spell.type === 3 && !windTerrain.has(terrain)) return false;
    if (spell.type === 0 && (state.weather >= 2 || !fireTerrain.has(terrain))) return false;
    if (spell.range === 11) return unit === target;
    if (spell.id === 44 && unit === target) return false;
    return inRange(spell.range, position, target, spell.friendly);
  }

  function itemTargets(state, unit, item) {
    const kind = itemEffects[item?.type];
    if (!kind) return [];
    return living(state).filter(
      (target) =>
        friendly(unit, target) &&
        distance(unit, target) <= 1 &&
        ((kind === 'heal' && target.hp < target.maxHp) ||
          (kind === 'mp' && target.mp < target.maxMp) ||
          (kind === 'cure' && Object.values(target.statuses).some(Boolean)) ||
          target.statuses[kind]),
    );
  }

  function actionTargets(state, id, kind, actionId) {
    const unit = active(state, id);
    if (!unit) return [];
    if (kind === 'spell') {
      const spell = learned(unit).find(
        (action) => action.id === Number(actionId) && action.cost <= unit.mp,
      );
      return spell ? living(state).filter((target) => canCastOn(state, unit, spell, target)) : [];
    }
    if (kind === 'item' && state.inventory[actionId] > 0)
      return itemTargets(state, unit, rules.items[actionId]);
    return [];
  }

  function spellDamage(unit, target, spellEffect) {
    const amount =
      ((Math.trunc((stat(unit, 'mind') - stat(target, 'mind')) / 3) + unit.level + 25) *
        spellEffect.power) /
      100;
    return Math.max(1, Math.trunc(amount));
  }

  function spellHitRate(unit, target, spellEffect) {
    if (
      target.statuses.confusion ||
      ['heal', 'mp', 'cure', 'boost', 'buff'].includes(spellEffect.kind)
    )
      return 100;
    const source = stat(unit, 'mind') + stat(unit, 'morale');
    const destination = stat(target, 'mind') + stat(target, 'morale');
    return Math.floor(hitCurve(source, destination) * (spellEffect.accuracy ?? 1));
  }

  function spellForecast(state, id, spellId, targetId) {
    const unit = getUnit(state, id);
    const target = getUnit(state, targetId);
    const spell = rules.spells[spellId];
    const spellEffect = magic[spellId];
    if (!unit || !target || !spellEffect || !canCastOn(state, unit, spell, target))
      return { amount: 0, chance: 0 };
    let amount = 0;
    if (spellEffect.power) amount = Math.min(target.hp, spellDamage(unit, target, spellEffect));
    else if (spellEffect.kind === 'heal')
      amount = Math.min(target.maxHp - target.hp, 40 + Math.floor(stat(unit, 'mind') / 10));
    else if (spellEffect.kind === 'mp') amount = Math.min(target.maxMp - target.mp, 24);
    return { amount, chance: spellHitRate(unit, target, spellEffect) };
  }

  function recover(target, key, amount) {
    const field = key === 'hp' ? 'maxHp' : 'maxMp';
    const recovered = Math.min(amount, target[field] - target[key]);
    target[key] += recovered;
    return recovered;
  }

  function clearStatus(target, kind) {
    if (kind === 'cure') target.statuses = {};
    else delete target.statuses[kind];
  }

  function useItem(state, id, itemId, targetId) {
    const unit = active(state, id);
    const target = actionTargets(state, id, 'item', itemId).find(
      (other) => other.id === Number(targetId),
    );
    if (!unit || !target) return false;
    const item = rules.items[itemId];
    const kind = itemEffects[item.type];
    const amount =
      kind === 'heal'
        ? recover(target, 'hp', item.value)
        : kind === 'mp'
          ? recover(target, 'mp', item.value)
          : 0;
    if (kind !== 'heal' && kind !== 'mp') clearStatus(target, kind);
    state.inventory[itemId] -= 1;
    unit.acted = true;
    state.log.push(unit.name + '对' + target.name + '使用了' + item.name + '。');
    emit(state, 'item', { pid: unit.id, targetPid: target.id, itemId: item.id, amount, kind });
    return true;
  }

  function castSpell(state, unit, spell, target, scripted = false) {
    const spellEffect = magic[spell.id];
    unit.facing = facing(unit, target);
    if (!scripted) {
      unit.mp -= spell.cost;
      unit.acted = true;
    }
    const affected = living(state).filter((other) => {
      if (friendly(unit, other) !== spell.friendly) return false;
      if (other === target) return true;
      if (spell.area === 1) return distance(other, target) <= 1;
      return spell.area === 2 && boxDistance(other, target) <= 1;
    });
    for (const other of affected) {
      const hit = random(state, 100) < spellHitRate(unit, other, spellEffect);
      let damage = 0;
      let healed = 0;
      if (hit && spellEffect.power)
        damage = clamp(spellDamage(unit, other, spellEffect) + damageJitter(state), 1, other.hp);
      if (hit) {
        switch (spellEffect.kind) {
          case 'heal':
            healed = recover(
              other,
              'hp',
              40 + Math.floor(stat(unit, 'mind') / 10) + random(state, 7),
            );
            break;
          case 'drain':
            healed = recover(unit, 'hp', damage);
            break;
          case 'poison':
            other.statuses.poison = 1;
            break;
          case 'mp':
            healed = recover(other, 'mp', 24);
            break;
          case 'cure':
            clearStatus(other, 'cure');
            break;
          case 'debuff':
            other.buffs[spellEffect.stat] = 0;
            break;
          case 'buff':
            other.buffs[spellEffect.stat] = 6;
            break;
          case 'boost':
            for (const name of ['attack', 'defense', 'agility', 'morale']) other.buffs[name] = 6;
            break;
        }
      }
      state.log.push(
        unit.name +
          '→' +
          other.name +
          ' · ' +
          spell.name +
          ' · ' +
          (!hit ? '未命中' : damage ? damage + ' 点伤害' : healed ? '+' + healed : '生效'),
      );
      emit(state, 'spell', {
        pid: unit.id,
        targetPid: other.id,
        spellId: spell.id,
        damage,
        healed,
        hit,
        kind: spellEffect.kind,
      });
      if (damage) takeDamage(state, other, damage, unit);
      if (other === target && !scripted) experience(state, unit, other, other.retreated, true);
    }
  }

  function cast(state, id, spellId, targetId) {
    const unit = active(state, id);
    const target = actionTargets(state, id, 'spell', spellId).find(
      (other) => other.id === Number(targetId),
    );
    if (!unit || !target) return false;
    castSpell(state, unit, rules.spells[spellId], target);
    return true;
  }

  function scriptCast(state, pid, spellId, targetPid) {
    const unit = getUnit(state, pid);
    const target = getUnit(state, targetPid);
    if (!unit || !target || !magic[spellId]) return false;
    castSpell(state, unit, rules.spells[spellId], target, true);
    return true;
  }

  function recoverForPhase(state, unit) {
    const morale = unit.rawStats[4];
    for (const status of Object.keys(statusNames)) {
      if (!unit.statuses[status]) continue;
      const chance = status === 'confusion' ? Math.max(10, morale - 15) : morale;
      if (unit.equipment.includes(76) || random(state, 100) < chance) {
        delete unit.statuses[status];
        state.log.push(unit.name + '解除' + statusNames[status] + '。');
        emit(state, 'status', { pid: unit.id, status, active: false });
      }
    }
    for (const [name, value] of Object.entries(unit.buffs)) {
      if (value >= 5) unit.buffs[name] -= 1;
      else if (value <= 1) unit.buffs[name] += 1;
      else if (
        (value === 4 && random(state, 100) < (morale > 50 ? 10 : 60 - morale)) ||
        (value === 2 && (unit.equipment.includes(76) || random(state, 100) < morale))
      )
        delete unit.buffs[name];
    }
    if (unit.statuses.poison && unit.hp > 1) {
      const amount = Math.min(
        unit.hp - 1,
        Math.floor(unit.maxHp / (unit.side === 'enemy' && unit.id < 210 ? 10 : 5)),
      );
      unit.hp -= amount;
      emit(state, 'poison', { pid: unit.id, damage: amount });
    }
    const heal = Math.trunc(
      (unit.maxHp * (healingTerrain[tile(state, unit.x, unit.y)] ?? 0)) / 100,
    );
    const healed = recover(unit, 'hp', heal);
    if (healed) emit(state, 'recover', { pid: unit.id, hp: healed, mp: 0 });
  }

  function startPhase(state, phase, advanceRound = false) {
    if (ended(state) || !['player', 'friend', 'enemy'].includes(phase)) return false;
    if (advanceRound) state.turn += 1;
    state.phase = phase;
    if (!state.scripted && checkResult(state) !== phase) return false;
    if (phase === 'player' && advanceRound) {
      const old = state.weather;
      const level = state.weatherLevel + 1;
      const roll = random(state, 8);
      state.weatherLevel = (level + Math.sign(roll - level) + 5) % 6;
      state.weather = climates[state.climate][state.weatherLevel];
      if (state.weather !== old) emit(state, 'weather', { weather: state.weather });
    }
    const label = { player: '我军', friend: '友军', enemy: '敌军' }[phase];
    state.log.push('第 ' + state.turn + ' 回合 · ' + label + '行动。');
    emit(state, 'phase', { side: phase });
    for (const unit of living(state)) {
      if (
        (phase === 'player' && unit.side !== 'enemy') ||
        (phase === 'enemy' && unit.side === 'enemy')
      ) {
        unit.moved = false;
        unit.acted = false;
        recoverForPhase(state, unit);
      }
    }
    return true;
  }

  function priority(state, unit) {
    if (healingTerrain[tile(state, unit.x, unit.y)]) return 0;
    if (unit.hp <= unit.maxHp * 0.4) return 1;
    const kind = family(unit.classId);
    if ([8, 9, 10].includes(kind)) return 2;
    if ([2, 4, 7].includes(kind)) return 3;
    if ([0, 3].includes(kind)) return 4;
    return 5;
  }

  function aiIds(state, side) {
    return living(state)
      .filter((unit) => unit.side === side && !unit.acted)
      .sort((a, b) => priority(state, a) - priority(state, b) || a.slot - b.slot)
      .map((unit) => unit.id);
  }

  function physicalScore(state, unit, position, target) {
    const amount = damage(state, unit, target);
    let score =
      amount >= target.hp
        ? 80
        : amount >= target.maxHp * 0.1 || target.hp <= target.maxHp * 0.4
          ? 16
          : unit.ai === 1
            ? 10
            : 2;
    if (score < 75 && [8, 9, 10].includes(family(unit.classId))) return 0;
    if (target.statuses.confusion) score += 8;
    score += target.id === 0 || target.id === 146 ? 8 : 4;
    if (inRange(target.rangeCode, target, position)) score -= 1;
    return score;
  }

  function spellScore(unit, target, spell) {
    const spellEffect = magic[spell.id];
    if (spellEffect.kind === 'heal') return target.hp < target.maxHp * 0.7 ? 60 : 0;
    if (spellEffect.kind === 'drain' && unit.hp === unit.maxHp) return 0;
    if (spellEffect.kind === 'poison' && target.statuses.poison) return 0;
    if (spellEffect.kind === 'cure') return Object.values(target.statuses).some(Boolean) ? 54 : 0;
    if (spellEffect.kind === 'mp') return target.maxMp - target.mp >= 12 ? 23 : 0;
    if (spellEffect.kind === 'buff' || spellEffect.kind === 'debuff') {
      if (Object.hasOwn(target.buffs, spellEffect.stat)) return 0;
      return spellEffect.kind === 'buff' ? 18 : 11;
    }
    if (spellEffect.power) {
      const amount = spellDamage(unit, target, spellEffect);
      if (amount >= target.hp) return 76;
      return (
        (amount >= target.maxHp * 0.3 ? 30 : amount >= target.maxHp * 0.1 ? 10 : 1) +
        (spellEffect.kind === 'poison' && target.hp >= target.maxHp * 0.4 ? 8 : 0)
      );
    }
    return 0;
  }

  function aiAction(state, id) {
    const unit = getUnit(state, id);
    if (!unit || !onMap(unit) || unit.acted || unit.side !== state.phase || ended(state))
      return false;
    if (unit.statuses.confusion) {
      unit.acted = true;
      emit(state, 'wait', { pid: unit.id, status: 'confusion' });
      return true;
    }
    let mode = unit.ai === 0xffff ? 0 : unit.ai;
    const focus = [3, 5].includes(mode) ? getUnit(state, unit.aiTarget) : null;
    if ([3, 5].includes(mode) && (!focus || !onMap(focus))) mode = 1;
    const visible = living(state);
    const opponents = visible.filter((other) => !friendly(unit, other));
    const positions = movement(state, unit, mode === 2 || unit.moved ? 0 : undefined);
    const spells = learned(unit).filter((spell) => spell.cost <= unit.mp);
    let choice = { position: positions[0], score: 0 };
    if (mode < 5) {
      for (const position of positions) {
        const resting = healingTerrain[tile(state, position.x, position.y)]
          ? unit.hp <= unit.maxHp * 0.4 && mode !== 2
            ? 58
            : 8
          : 0;
        for (const target of attackTargets(state, unit, position)) {
          const score = physicalScore(state, unit, position, target);
          if (score > 0 && score + resting > choice.score)
            choice = { position, target, score: score + resting };
        }
        for (const spell of spells) {
          for (const target of visible) {
            if (!canCastOn(state, unit, spell, target, position)) continue;
            const score = spellScore(unit, target, spell);
            if (score > 0 && score + resting > choice.score)
              choice = { position, target, spell, score: score + resting };
          }
        }
        if (resting > choice.score && mode !== 0) choice = { position, score: resting };
      }
    }
    if (!choice.target && positions.length > 1 && mode !== 0 && (choice.score < 50 || mode >= 3)) {
      const point = [4, 6].includes(mode) ? { x: unit.aiX, y: unit.aiY } : focus;
      const goals = point ? [point] : opponents;
      if (goals.length) {
        const goalDistance = (position) =>
          Math.min(...goals.map((target) => distance(position, target)));
        const shortest = positions.reduce((best, position) =>
          goalDistance(position) < goalDistance(best) ? position : best,
        );
        if (shortest.cost) choice.position = shortest;
      }
    }
    relocate(state, unit, choice.position);
    if (choice.target && choice.spell) castSpell(state, unit, choice.spell, choice.target);
    else if (choice.target) exchange(state, unit, choice.target);
    else {
      unit.acted = true;
      emit(state, 'wait', { pid: unit.id });
    }
    return true;
  }

  function endTurn(state) {
    if (state.scripted || state.phase !== 'player') return false;
    for (const phase of ['friend', 'enemy']) {
      startPhase(state, phase);
      for (const id of aiIds(state, phase)) {
        if (ended(state)) return true;
        aiAction(state, id);
      }
    }
    startPhase(state, 'player', true);
    return true;
  }

  function unitInRange(state, attackerId, defenderId) {
    const unit = getUnit(state, attackerId);
    const target = getUnit(state, defenderId);
    return Boolean(
      unit &&
      target &&
      onMap(unit) &&
      onMap(target) &&
      !unit.statuses.fear &&
      inRange(unit.rangeCode, unit, target),
    );
  }

  window.CaoBattle = {
    create,
    setUnit,
    setOutcome,
    checkResult,
    startPhase,
    aiAction,
    aiIds,
    reachable,
    targets,
    move,
    cancelMove: undoMove,
    undoMove,
    attack,
    wait,
    endTurn,
    damage,
    hitRate,
    actions,
    actionTargets,
    cast,
    useItem,
    scriptCast,
    inRange: unitInRange,
    inspectReachable,
    inspectAttack,
    spellForecast,
  };
})();
