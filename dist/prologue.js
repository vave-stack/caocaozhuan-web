(() => {
  'use strict';

  const data = window.CAOCAO_PROLOGUE;
  const engine = window.CaoBattle;
  const absent = 0xffff;
  const phaseCodes = ['player', 'friend', 'enemy'];
  const directions = ['up', 'right', 'down', 'left'];
  const isUnit = (unit) => unit.visible && unit.hp > 0 && !unit.retreated;
  const at = (unit, x, y) => isUnit(unit) && unit.x === x && unit.y === y;

  function create(options = {}) {
    const game = {
      flags: options.choice ? { 300: options.choice === 1 } : {},
      choice: options.choice ?? 0,
      alignment: options.alignment ?? 50,
      gold: 0,
      members: {},
      equipment: {},
      vm: { file: 'R_00', scene: 0, stack: [], section: null, advance: false },
      actors: {},
      sceneArt: null,
      dark: true,
      music: null,
      ambient: null,
      result: 0,
      modal: null,
      outcome: null,
      battle: null,
      seed: options.seed ?? Date.now() >>> 0,
    };
    if (options.skipStory) {
      game.members[0] = { level: 3 };
      game.equipment[0] = [25, 0, 0, 0, 0];
      enterBattle(game);
    }
    return game;
  }

  function enterBattle(game) {
    game.battle = engine.create({
      ...window.CaoTerrain,
      battle: data.battle,
      scripted: true,
      rngSeed: game.seed,
      playerLevel: game.members[0]?.level ?? 3,
      weather: data.battle.initialWeather,
    });
    game.vm = { file: 'S_00', scene: 0, stack: [], section: null, advance: false };
    game.actors = {};
    game.driver = { poll: true, index: 0, ids: null, endRequested: false };
    game.objective = data.battle.conditions;
    game.effects = {};
  }

  function unit(game, pid) {
    return game.battle.units.find((entry) => entry.pid === pid);
  }

  function sideFilter(side, unit) {
    if (side === 0) return unit.side === 'ally';
    if (side === 1) return unit.side === 'friend';
    if (side === 5 || side === 0x402) return unit.side === 'enemy';
    if (side === 0x401) return unit.side !== 'enemy';
    return true;
  }

  function inArea(game, [x1, y1, x2, y2], side) {
    return game.battle.units.filter(
      (entry) =>
        isUnit(entry) &&
        sideFilter(side, entry) &&
        entry.x >= x1 &&
        entry.x <= x2 &&
        entry.y >= y1 &&
        entry.y <= y2,
    );
  }

  function compare(value, expected, mode) {
    if (mode === 0) return value >= expected;
    if (mode === 1) return value < expected;
    return value === expected;
  }

  function condition(game, inst) {
    const [a, b, c] = inst.args;
    const battle = game.battle;
    switch (inst.op) {
      case 0x00:
      case 0x02:
        return true;
      case 0x05:
        return a.every((id) => game.flags[id]) && b.every((id) => !game.flags[id]);
      case 0x13:
        return game.choice === a;
      case 0x25:
        return a >= 0x400
          ? battle.units.some((entry) => sideFilter(a, entry) && at(entry, b, c))
          : Boolean(unit(game, a) && at(unit(game, a), b, c));
      case 0x2e: {
        const first = unit(game, a),
          second = unit(game, b);
        return Boolean(
          first &&
          second &&
          isUnit(first) &&
          isUnit(second) &&
          Math.max(Math.abs(first.x - second.x), Math.abs(first.y - second.y)) === 1 &&
          (c !== 0 ||
            (engine.inRange(battle, first.id, second.id) &&
              engine.inRange(battle, second.id, first.id))),
        );
      }
      case 0x36:
        return compare(unit(game, a)?.hp ?? 0xff, c, inst.args[3]);
      case 0x3f:
        return compare(battle.turn, a, b);
      case 0x40:
        return battle.phase === phaseCodes[a];
      case 0x42:
        return !battle.units.some(
          (entry) => entry.side === 'enemy' && !entry.retreated && entry.hp > 0,
        );
      case 0x43:
        return (
          unit(game, 0)?.hp === 0 || unit(game, 0)?.retreated || battle.turn > battle.turnLimit
        );
      default:
        throw new Error(`无法执行条件 ${inst.op.toString(16)}（${inst.offset.toString(16)}）`);
    }
  }

  function modal(game, kind, lines, options = []) {
    game.modal = { kind, lines, options, index: 0 };
  }

  function dialogue(game, content, speaker = '') {
    const parts = content.startsWith('&') ? content.slice(1).split('&') : [content];
    const lines = parts.map((part) => {
      if (!content.startsWith('&')) return { name: speaker, text: part.trim() };
      const end = part.indexOf('\n');
      return { name: part.slice(0, end), text: part.slice(end + 1).trim() };
    });
    modal(
      game,
      'dialogue',
      lines.filter((line) => line.text),
    );
  }

  function announcement(game, title, text = '') {
    modal(game, 'notice', [{ name: title, text }]);
  }

  function tutorialLines(game, lines) {
    modal(
      game,
      'dialogue',
      lines.map((line) => ({ ...line, name: data.units[line.pid].name })),
    );
  }

  function runTutorial(game) {
    const tutorial = data.tutorial;
    const state = game.tutorial;
    switch (state.stage) {
      case 'offer':
        state.stage = 'acceptance';
        modal(
          game,
          'choice',
          [{ name: '曹操', text: '要请许子将讲解战场要点吗？' }],
          tutorial.firstChoice,
        );
        break;
      case 'acceptance':
        state.stage = state.answer === 1 ? 'lesson' : 'farewell';
        tutorialLines(game, state.answer === 1 ? tutorial.accept : tutorial.decline);
        break;
      case 'lesson':
        state.stage = state.group === tutorial.lessons.length - 1 ? 'thanks' : 'more';
        tutorialLines(game, tutorial.lessons[state.group]);
        break;
      case 'more':
        state.stage = 'nextLesson';
        modal(
          game,
          'choice',
          [{ name: '许子将', text: tutorial.continuePrompt.text }],
          tutorial.continueChoices,
        );
        break;
      case 'nextLesson':
        state.group++;
        state.stage = state.answer === 1 ? 'lesson' : 'thanks';
        runTutorial(game);
        break;
      case 'thanks':
        state.stage = 'farewell';
        tutorialLines(game, tutorial.thanks);
        break;
      case 'farewell':
        state.stage = 'done';
        tutorialLines(game, tutorial.farewell);
        break;
      case 'done':
        game.tutorial = null;
        break;
      default:
        throw new Error('无效的战场教学进度。');
    }
  }

  function pause(game, ticks) {
    game.modal = { kind: 'pause', duration: ticks, lines: [], options: [], index: 0 };
  }

  function soundCue(game, id, offset) {
    game.scriptSounds ??= [];
    game.scriptSounds.push({ id, offset });
  }

  function giveItem(game, id) {
    if (id === absent) return;
    const bag = game.battle.inventory;
    bag[id] = (bag[id] ?? 0) + 1;
    const name =
      window.CaoCombat?.items?.[id]?.name ??
      { 76: '太平清领道', 87: '恢复用豆' }[id] ??
      `物品 ${id}`;
    announcement(game, '获得物品', name);
  }

  function scriptMove(game, inst) {
    const [mode, pid, slot, x, y, dir] = inst.args;
    if (game.battle) {
      const actor =
        mode === 1 ? game.battle.units.find((entry) => entry.slot === slot) : unit(game, pid);
      if (!actor || !isUnit(actor)) return;
      const from = { x: actor.x, y: actor.y };
      engine.setUnit(game.battle, actor.pid, { x, y, facing: directions[dir] ?? actor.facing });
      game.motion ??= [];
      const motion = game.motion.find((entry) => entry.pid === actor.pid);
      if (motion) {
        motion.path.push({ x, y });
        motion.to = { x, y };
      } else game.motion.push({ pid: actor.pid, from, to: { x, y }, path: [{ x, y }] });
      return;
    }
    const actor = game.actors[pid];
    if (actor) {
      if (
        (actor.x !== x || actor.y !== y) &&
        !game.scriptSounds?.some((sound) => sound.id === 23 || sound.id === 24)
      ) {
        soundCue(game, pid === 157 ? 23 : 24, inst.offset);
      }
      Object.assign(actor, { x, y, dir, action: 0 });
    }
  }

  function markFire(game, x, y, mode) {
    const key = `${x},${y}`;
    if (mode === 0) {
      game.effects[key] ??= game.battle.terrain[y][x];
      game.battle.terrain[y][x] = 26;
    } else if (Object.hasOwn(game.effects, key)) {
      game.battle.terrain[y][x] = game.effects[key];
      delete game.effects[key];
    }
  }

  function deploy(game, entry) {
    if (!entry || entry.visible || entry.retreated) return;
    const map = game.battle;
    const blocked = new Set(map.units.filter(isUnit).map((other) => other.y * map.width + other.x));
    const costs = window.CaoCombat?.terrain;
    const family = entry.classId < 39 ? Math.floor(entry.classId / 3) : entry.classId - 26;
    const candidates = [];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (blocked.has(y * map.width + x) || costs?.[family]?.cost[map.terrain[y][x]] === 255)
          continue;
        candidates.push({ x, y, distance: Math.abs(x - entry.x) + Math.abs(y - entry.y) });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    if (candidates.length) {
      const { x, y } = candidates[0];
      engine.setUnit(map, entry.pid, { x, y, visible: true, retreated: false });
    }
  }

  function execute(game, inst) {
    const [a, b, c, d, e] = inst.args;
    const battle = game.battle;
    switch (inst.op) {
      case 0x02:
        break;
      case 0x10:
        game.tutorial = { stage: 'offer', group: 0, answer: null };
        tutorialLines(game, data.tutorial.intro);
        break;
      case 0x08:
        game.result = a;
        break;
      case 0x09:
        pause(game, Math.min(a * 100, 360));
        break;
      case 0x0a:
      case 0x44:
        for (const flag of Object.keys(game.flags)) if (Number(flag) < 256) delete game.flags[flag];
        break;
      case 0x0b:
        game.flags[a] = b !== 0;
        break;
      case 0x0d:
        game.vm.advance = true;
        break;
      case 0x0e:
        game.outcome = 'lost';
        break;
      case 0x12:
        modal(
          game,
          'choice',
          [{ name: data.units[b]?.name ?? '曹操', text: '如何应答许子将？' }],
          a.split('\n'),
        );
        break;
      case 0x14:
        dialogue(game, a);
        break;
      case 0x15:
        dialogue(game, c, data.units[a]?.name ?? data.units[b]?.name ?? '');
        break;
      case 0x16:
        announcement(game, '战败', a);
        break;
      case 0x19:
        game.objective = a;
        break;
      case 0x1a:
        announcement(game, '胜利条件', a);
        break;
      case 0x1c:
        game.dark = false;
        break;
      case 0x1d:
        game.dark = true;
        break;
      case 0x21:
        markFire(game, a, b, c);
        if (!game.scriptSounds?.some((sound) => sound.id === 19)) soundCue(game, 19, inst.offset);
        break;
      case 0x23:
        if (b === 1) soundCue(game, a, inst.offset);
        else game.ambient = b === 0xff ? null : a;
        break;
      case 0x24:
        game.music = a === 0xff ? null : a + 2;
        break;
      case 0x27:
        game.sceneArt = a === 2 ? d : null;
        break;
      case 0x2f:
        game.actors = {};
        break;
      case 0x30:
        game.actors[a] = { pid: a, x: b, y: c, dir: d, action: e };
        break;
      case 0x31:
      case 0x53: {
        if (!battle) {
          delete game.actors[b];
          break;
        }
        const removed =
          a === 0
            ? [unit(game, b)].filter(Boolean)
            : inArea(game, [c, d, e, inst.args[5]], inst.args[6]);
        for (const entry of removed)
          engine.setUnit(battle, entry.pid, { visible: false, retreated: true });
        break;
      }
      case 0x32:
        scriptMove(game, inst);
        break;
      case 0x33:
      case 0x34: {
        const actor = game.actors[a];
        if (actor && b !== absent) actor.action = b;
        if (actor && c != null && c !== absent) actor.dir = c;
        break;
      }
      case 0x3a:
        if (a === 2)
          game.alignment = Math.max(
            0,
            Math.min(100, b === 0 ? c : game.alignment + (b === 1 ? c : -c)),
          );
        break;
      case 0x3b:
        game.members[a] = { level: c + 1 };
        break;
      case 0x3d:
        giveItem(game, a);
        break;
      case 0x3e:
        game.equipment[a] = inst.args.slice(1);
        break;
      case 0x45:
        battle.turnLimit = c;
        break;
      // The combat initializer consumes the deployment and loadout records as a group.
      case 0x46:
      case 0x47:
      case 0x48:
      case 0x4a:
      case 0x4b:
        break;
      case 0x49:
        break; // The retirement from the battle loop follows this section's END.
      case 0x4c: {
        const actor = a === 0 ? unit(game, b) : battle.units.find((entry) => entry.slot === c);
        deploy(game, actor);
        if (actor?.visible && !game.scriptSounds?.some((sound) => sound.id === 15))
          soundCue(game, 15, inst.offset);
        break;
      }
      case 0x4d: {
        const args = inst.args;
        const affected =
          a === 2 ? inArea(game, args.slice(3, 7), args[7]) : [unit(game, b)].filter(Boolean);
        for (const entry of affected) {
          const statusMask = args[10];
          if (statusMask !== absent)
            engine.setUnit(battle, entry.pid, {
              statuses: {
                confusion: statusMask & 8 ? 1 : entry.statuses.confusion,
              },
            });
          const hp = args[11] & 0xffff,
            mp = args[12] & 0xff;
          const after = entry.hp - hp;
          engine.setUnit(battle, entry.pid, {
            hp: hp && after <= 1 ? 0 : after,
            mp: mp ? Math.max(1, entry.mp - mp) : entry.mp,
          });
        }
        break;
      }
      case 0x4e:
        engine.setUnit(battle, b, {
          ai: inst.args[7],
          aiTarget: inst.args[8],
          aiX: inst.args[9],
          aiY: inst.args[10],
        });
        break;
      case 0x4f: {
        const actor = unit(game, a),
          target = unit(game, b);
        if (!actor) break;
        let facing = directions[c];
        if (!facing && target) {
          const dx = target.x - actor.x,
            dy = target.y - actor.y;
          facing =
            Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
        }
        if (facing) engine.setUnit(battle, a, { facing });
        break;
      }
      case 0x50:
        game.pose = b ? { pid: a, action: b } : null;
        if ([5, 6, 7, 8, 9].includes(b))
          soundCue(game, b === 8 ? 6 : b === 6 || b === 7 ? 7 : 8, inst.offset);
        if (b) pause(game, 145);
        break;
      case 0x51:
        for (const entry of battle.units.filter(isUnit))
          engine.setUnit(battle, entry.pid, {
            hp: entry.maxHp,
            moved: false,
            acted: false,
            statuses: Object.fromEntries(Object.keys(entry.statuses).map((key) => [key, 0])),
          });
        break;
      case 0x59: {
        const level = unit(game, 0)?.level ?? game.members[0]?.level ?? 3;
        game.members[0] = { level };
        const reward = level * 100 + 700 + a;
        game.gold += reward;
        announcement(game, '战斗胜利', `获得黄金 ${reward}`);
        break;
      }
      case 0x5a:
        announcement(game, '开始作战', '现在由你指挥曹操。刘备、关羽、张飞与官军由友军自行行动。');
        break;
      case 0x5c:
        game.highlight = a;
        pause(game, 270);
        break;
      case 0x6b:
        if (c === 109) {
          game.flash = { x: a, y: b };
          soundCue(game, 112, inst.offset);
          pause(game, 2100);
        }
        break;
      default:
        throw new Error(`无法执行事件 ${inst.op.toString(16)}（${inst.offset.toString(16)}）`);
    }
  }

  function getSection(game) {
    return data[game.vm.file].scenes[game.vm.scene]?.sections[game.vm.section];
  }

  function childrenAt(section, path) {
    return path.reduce((list, index) => list[index].children, section.body);
  }

  function stepScript(game) {
    const vm = game.vm;
    const scene = data[vm.file].scenes[vm.scene];
    if (!scene) {
      if (vm.file === 'R_00') enterBattle(game);
      else {
        game.outcome ??= 'won';
        engine.setOutcome(game.battle, game.outcome);
      }
      return true;
    }
    if (vm.section === null) {
      const many = scene.sections.length > 1;
      if (many && !game.driver.poll) return false;
      vm.section = scene.sections.findLastIndex((section) =>
        section.conditions.every((inst) => condition(game, inst)),
      );
      if (vm.section < 0) {
        vm.section = null;
        if (many) game.driver.poll = false;
        return false;
      }
      if (many)
        game.battle.events.push({
          type: 'script-event',
          section: vm.section,
          turn: game.battle.turn,
        });
      vm.stack = [{ path: [], next: 0, lastTest: true }];
    }
    const frame = vm.stack.at(-1);
    const list = childrenAt(getSection(game), frame.path);
    const inst = list[frame.next++];
    if (!inst || inst.op === 0x00) {
      vm.stack.pop();
      if (vm.stack.length && !vm.advance) return true;
      vm.stack = [];
      vm.section = null;
      if (vm.advance || scene.sections.length === 1) vm.scene++;
      vm.advance = false;
      return true;
    }
    if (inst.op === 0x01) {
      const test = inst.condition;
      if (test.op === 0x12) {
        execute(game, test);
        vm.stack.push({ path: [...frame.path, frame.next - 1], next: 0, lastTest: true });
      } else {
        const matches = test.op === 0x03 ? !frame.lastTest : condition(game, test);
        if (test.op !== 0x03) frame.lastTest = matches;
        if (matches)
          vm.stack.push({ path: [...frame.path, frame.next - 1], next: 0, lastTest: true });
      }
    } else execute(game, inst);
    return true;
  }

  function pump(game) {
    for (let step = 0; step < 4096 && !game.modal; step++) {
      if (game.battle && ['won', 'lost'].includes(game.battle.phase)) return 'result';
      if (game.tutorial) {
        runTutorial(game);
        continue;
      }
      if (stepScript(game)) continue;
      const battle = game.battle;
      const driver = game.driver;
      if (!battle) return 'story';
      if (battle.phase === 'player') {
        if (
          !driver.endRequested &&
          battle.units.some(
            (entry) =>
              isUnit(entry) && entry.side === 'ally' && !entry.acted && !entry.statuses.confusion,
          )
        )
          return 'player';
        driver.endRequested = false;
        engine.startPhase(battle, 'friend');
        driver.poll = true;
        continue;
      }
      if (!driver.ids) {
        driver.ids = engine.aiIds(battle, battle.phase);
        driver.index = 0;
      }
      if (driver.index < driver.ids.length) {
        const id = driver.ids[driver.index++];
        const start = battle.events.length;
        engine.aiAction(battle, id);
        const visibleActions = battle.events
          .slice(start)
          .filter((event) => ['move', 'attack', 'spell', 'item'].includes(event.type));
        driver.poll = true;
        if (visibleActions.length) pause(game, 285);
        continue;
      }
      const next = battle.phase === 'friend' ? 'enemy' : 'player';
      engine.startPhase(battle, next, next === 'player');
      driver.ids = null;
      driver.poll = true;
    }
    if (game.modal) return game.modal.kind;
    throw new Error('剧本未能到达下一个事件。');
  }

  function proceed(game, choice) {
    if (!game.modal) return;
    if (game.modal.kind === 'choice') {
      if (!Number.isInteger(choice) || choice < 1 || choice > game.modal.options.length) return;
      if (game.tutorial) game.tutorial.answer = choice;
      else game.choice = choice;
    }
    if (game.modal.index + 1 < game.modal.lines.length) game.modal.index++;
    else {
      game.modal = null;
      game.motion = null;
      game.highlight = null;
      game.flash = null;
    }
  }

  function isNarrative(game) {
    return Boolean(
      game?.modal &&
      (game.vm.file === 'R_00' || !game.flags[13] || game.vm.section != null || game.tutorial),
    );
  }

  function skipNarrative(game) {
    let stage = game.modal?.kind ?? pump(game);
    for (let step = 0; step < 1000; step++) {
      if (!isNarrative(game) || stage === 'choice') return stage;
      proceed(game);
      stage = pump(game);
    }
    throw new Error('跳过剧情时未能抵达下一段。');
  }

  function validSave(game) {
    if (!game || !game.vm || !['R_00', 'S_00'].includes(game.vm.file)) return false;
    const vm = game.vm;
    if (
      !Number.isInteger(vm.scene) ||
      vm.scene < 0 ||
      vm.scene > data[vm.file].scenes.length ||
      !Array.isArray(vm.stack) ||
      typeof vm.advance !== 'boolean'
    )
      return false;
    const record = (value) => value != null && typeof value === 'object' && !Array.isArray(value);
    const bounded = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
    if (
      !record(game.flags) ||
      !record(game.actors) ||
      !record(game.members) ||
      !record(game.equipment) ||
      !bounded(game.alignment, 0, 100) ||
      !bounded(game.choice, 0, 2) ||
      !bounded(game.seed, 0, 0xffffffff) ||
      !bounded(game.gold, 0, 9999999) ||
      ![null, 'won', 'lost'].includes(game.outcome) ||
      ![null, 7, 8, 13].includes(game.music) ||
      ![null, 201].includes(game.ambient)
    )
      return false;
    if (
      Object.entries(game.actors).some(
        ([pid, actor]) =>
          ![0, 157, 181, 182].includes(Number(pid)) ||
          !actor ||
          String(actor.pid) !== pid ||
          !bounded(actor.x, 0, 99) ||
          !bounded(actor.y, 0, 99) ||
          !bounded(actor.dir, 0, 3) ||
          !bounded(actor.action, 0, 18),
      )
    )
      return false;
    if (vm.section != null) {
      const section = getSection(game);
      if (!Number.isInteger(vm.section) || !section || !vm.stack.length) return false;
      for (const frame of vm.stack) {
        if (
          !frame ||
          !Array.isArray(frame.path) ||
          !frame.path.every((i) => bounded(i, 0, 1000)) ||
          !Number.isInteger(frame.next) ||
          frame.next < 0
        )
          return false;
        try {
          if (frame.next > childrenAt(section, frame.path).length) return false;
        } catch {
          return false;
        }
      }
    } else if (vm.stack.length) return false;
    const modal = game.modal;
    if (
      modal &&
      (!['choice', 'pause', 'dialogue', 'notice'].includes(modal.kind) ||
        !Array.isArray(modal.lines) ||
        !modal.lines.every(
          (line) => typeof line.text === 'string' && typeof line.name === 'string',
        ) ||
        !Array.isArray(modal.options) ||
        !modal.options.every((option) => typeof option === 'string') ||
        !Number.isInteger(modal.index) ||
        modal.index < 0 ||
        (modal.kind !== 'pause' && modal.index >= modal.lines.length) ||
        (modal.kind === 'pause' && !bounded(modal.duration, 0, 3000)))
    )
      return false;
    if (vm.file === 'R_00') return game.battle === null;
    const battle = game.battle;
    const roster = [...data.battle.player, ...data.battle.allies, ...data.battle.enemies];
    return Boolean(
      battle &&
      record(game.effects) &&
      game.driver &&
      typeof game.driver.poll === 'boolean' &&
      (!game.tutorial ||
        ([
          'offer',
          'acceptance',
          'lesson',
          'more',
          'nextLesson',
          'thanks',
          'farewell',
          'done',
        ].includes(game.tutorial.stage) &&
          bounded(game.tutorial.group, 0, 3))) &&
      [...phaseCodes, 'won', 'lost'].includes(battle.phase) &&
      bounded(battle.turn, 1, 21) &&
      battle.turnLimit === data.battle.turnLimit &&
      bounded(battle.rngSeed, 0, 0xffffffff) &&
      battle.width === 20 &&
      battle.height === 20 &&
      Array.isArray(battle.terrain) &&
      battle.terrain.length === 20 &&
      battle.terrain.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 20 &&
          row.every((n) => Number.isInteger(n) && n >= 0 && n < 30),
      ) &&
      record(battle.inventory) &&
      Array.isArray(battle.log) &&
      battle.log.every((line) => typeof line === 'string') &&
      Array.isArray(battle.events) &&
      Array.isArray(battle.units) &&
      battle.units.length === roster.length &&
      battle.units.every(
        (entry, index) =>
          entry &&
          entry.pid === roster[index].pid &&
          entry.id === entry.pid &&
          Object.hasOwn(data.units, entry.pid) &&
          typeof entry.name === 'string' &&
          bounded(entry.x, 0, 19) &&
          bounded(entry.y, 0, 19) &&
          bounded(entry.level, 1, 50) &&
          bounded(entry.maxHp, 1, 10000) &&
          bounded(entry.hp, 0, entry.maxHp) &&
          bounded(entry.maxMp, 0, 10000) &&
          bounded(entry.mp, 0, entry.maxMp) &&
          bounded(entry.spriteId, 0, 150) &&
          record(entry.statuses) &&
          record(entry.buffs) &&
          Array.isArray(entry.equipment),
      ),
    );
  }

  window.CaoPrologue = {
    create,
    pump,
    proceed,
    isNarrative,
    skipNarrative,
    validSave,
    isUnit,
    data,
  };
})();
