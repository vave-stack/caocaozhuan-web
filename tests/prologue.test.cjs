const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const runtimeDirectory = resolve(__dirname, '..', 'dist');
const scripts = [
  'assets/terrain.js',
  'assets/prologue.js',
  'assets/combat.js',
  'battle.js',
  'prologue.js',
  'saves.js',
];

function loadRuntime() {
  const context = vm.createContext({ console });
  context.window = context;
  for (const filename of scripts) {
    const code = readFileSync(resolve(runtimeDirectory, filename), 'utf8');
    vm.runInContext(code, context, { filename });
  }
  return {
    prologue: context.CaoPrologue,
    battle: context.CaoBattle,
    saves: context.CaoSaves,
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function continueToInput(runtime, game) {
  for (let step = 0; step < 1500; step++) {
    const stage = runtime.prologue.pump(game);
    assert.equal(runtime.prologue.validSave(game), true, `valid save while ${stage}`);
    if (stage === 'player' || stage === 'result') return stage;
    runtime.prologue.proceed(game, stage === 'choice' ? 2 : undefined);
  }
  assert.fail('The scenario did not reach player input or a result.');
}

function startBattle(runtime) {
  const game = runtime.prologue.create({ skipStory: true, seed: 42 });
  assert.equal(continueToInput(runtime, game), 'player');
  assert.equal(game.battle.turn, 2);
  return game;
}

function restore(runtime, game) {
  const serialized = JSON.stringify(runtime.saves.snapshot(game));
  return runtime.saves.duplicate(runtime.saves.decode(serialized));
}

function completeComputerTurn(runtime, game, action) {
  const turn = game.battle.turn;
  const firstEvent = game.battle.events.length;
  assert.equal(action(game.battle), true, 'the player command succeeds');
  game.driver.poll = true;
  assert.notEqual(runtime.prologue.pump(game), 'player', 'the completed action yields to the AI');
  assert.equal(continueToInput(runtime, game), 'player');
  const events = game.battle.events.slice(firstEvent);
  const phases = events.filter((event) => event.type === 'phase').map((event) => event.side);
  assert.deepEqual(plain(phases), ['friend', 'enemy', 'player']);
  assert.equal(game.battle.turn, turn + 1);
  assert.equal(game.battle.units[0].acted, false, 'the commander can act in the next round');
  assert.equal(
    events.some((event) => ['attack', 'spell'].includes(event.type) && event.pid !== 0),
    true,
  );
}

for (const choice of [1, 2]) {
  test(`opening choice ${choice} survives skipping and all tutorial choices`, () => {
    const runtime = loadRuntime();
    const { prologue } = runtime;
    const game = prologue.create({ seed: 42 });
    assert.equal(prologue.skipNarrative(game), 'choice');
    assert.equal(game.choice, 0);
    const options = plain(game.modal.options);
    assert.equal(prologue.skipNarrative(game), 'choice', 'skipping cannot choose a route');
    assert.deepEqual(plain(game.modal.options), options);

    prologue.proceed(game, choice);
    assert.equal(prologue.skipNarrative(game), 'choice', 'the next choice is the tutorial offer');
    assert.equal(game.choice, choice);
    assert.equal(game.alignment, choice === 1 ? 60 : 40);
    assert.equal(game.battle.turn, 2);
    assert.equal(Object.keys(game.effects).length, 27);

    prologue.proceed(game, 1);
    for (let lesson = 0; lesson < 3; lesson++) {
      assert.equal(prologue.skipNarrative(game), 'choice');
      assert.deepEqual(plain(game.modal.options), ['非常想听', '不太想听']);
      prologue.proceed(game, 1);
    }
    assert.equal(prologue.skipNarrative(game), 'player');
    assert.equal(game.choice, choice, 'tutorial choices do not overwrite the story choice');
    assert.equal(game.gold, 0, 'a fresh game receives no returning-player bonus');
    assert.equal(prologue.validSave(game), true);
  });
}

test('the first round runs automatically while the commander is hidden', () => {
  const runtime = loadRuntime();
  const game = runtime.prologue.create({ skipStory: true, seed: 42 });
  assert.equal(game.battle.units[0].visible, false);
  assert.equal(continueToInput(runtime, game), 'player');
  const commander = game.battle.units[0];
  assert.deepEqual([commander.x, commander.y, commander.visible], [10, 6, true]);
  assert.equal(game.battle.turn, 2);
  assert.equal(game.flags[11], true);
  assert.equal(game.flags[13], true);
  assert.equal(
    game.battle.events.some((event) => event.type === 'attack' && event.phase === 'enemy'),
    true,
  );
});

test('movement alone preserves the opportunity to attack or wait', () => {
  const runtime = loadRuntime();
  const game = startBattle(runtime);
  assert.equal(runtime.battle.move(game.battle, 0, 10, 8), true);
  game.driver.poll = true;
  assert.equal(runtime.prologue.pump(game), 'player');
  assert.equal(game.battle.turn, 2);
  assert.equal(game.battle.units[0].moved, true);
  assert.equal(game.battle.units[0].acted, false);
});

test('waiting automatically runs the friendly and enemy turns', () => {
  const runtime = loadRuntime();
  completeComputerTurn(runtime, startBattle(runtime), (state) => runtime.battle.wait(state, 0));
});

test('attacking automatically runs the friendly and enemy turns', () => {
  const runtime = loadRuntime();
  const game = startBattle(runtime);
  runtime.battle.setUnit(game.battle, 0, { x: 10, y: 12 });
  game.driver.poll = true;
  continueToInput(runtime, game);
  completeComputerTurn(runtime, game, (state) => runtime.battle.attack(state, 0, 147));
});

test('casting automatically runs the friendly and enemy turns', () => {
  const runtime = loadRuntime();
  const game = startBattle(runtime);
  assert.equal(runtime.battle.move(game.battle, 0, 10, 8), true);
  game.driver.poll = true;
  assert.equal(continueToInput(runtime, game), 'player');
  const target = runtime.battle.actionTargets(game.battle, 0, 'spell', 10)[0];
  assert.ok(target, 'a legal wind target is in range');
  completeComputerTurn(runtime, game, (state) => runtime.battle.cast(state, 0, 10, target.id));
  assert.equal(game.battle.units[0].mp, 27);
});

test('using an item automatically runs the friendly and enemy turns', () => {
  const runtime = loadRuntime();
  const game = startBattle(runtime);
  runtime.battle.setUnit(game.battle, 0, { hp: 60 });
  game.battle.inventory[87] = 1;
  completeComputerTurn(runtime, game, (state) => runtime.battle.useItem(state, 0, 87, 0));
  assert.equal(game.battle.inventory[87], 0);
  assert.equal(game.battle.units[0].hp, 90);
});

test('a save from an already completed player action automatically resumes the AI', () => {
  const runtime = loadRuntime();
  const game = startBattle(runtime);
  assert.equal(runtime.battle.wait(game.battle, 0), true);
  const reloaded = restore(runtime, game);
  assert.equal(reloaded.battle.units[0].acted, true);
  assert.notEqual(runtime.prologue.pump(reloaded), 'player');
  assert.equal(continueToInput(runtime, reloaded), 'player');
  assert.equal(reloaded.battle.turn, 3);
});

test('ground rewards remain one-time across reloads and both boss events settle the battle', () => {
  const runtime = loadRuntime();
  let game = startBattle(runtime);
  runtime.battle.setUnit(game.battle, 0, { x: 13, y: 12 });
  game.driver.poll = true;
  assert.equal(continueToInput(runtime, game), 'player');
  assert.equal(game.battle.inventory[87], 1);
  game = restore(runtime, game);
  game.driver.poll = true;
  continueToInput(runtime, game);
  assert.equal(game.battle.inventory[87], 1);

  runtime.battle.setUnit(game.battle, 146, { hp: 0 });
  game.driver.poll = true;
  assert.equal(continueToInput(runtime, game), 'player');
  assert.equal(game.flags[50], true);
  assert.equal(game.battle.inventory[76], 1);

  runtime.battle.setUnit(game.battle, 147, { hp: 0 });
  game.driver.poll = true;
  assert.equal(continueToInput(runtime, game), 'result');
  assert.equal(game.flags[51], true);
  assert.equal(game.battle.phase, 'won');
  assert.equal(game.gold, 1000);
  assert.equal(game.battle.inventory[76], 1);
});

for (const reason of ['commander defeated', 'turn limit exceeded']) {
  test(`the scenario reports defeat when ${reason}`, () => {
    const runtime = loadRuntime();
    const game = startBattle(runtime);
    if (reason === 'commander defeated') runtime.battle.setUnit(game.battle, 0, { hp: 0 });
    else game.battle.turn = 21;
    game.driver.poll = true;
    assert.equal(continueToInput(runtime, game), 'result');
    assert.equal(game.outcome, 'lost');
    assert.equal(game.battle.phase, 'lost');
  });
}

test('restoring before a random action reproduces combat and the following AI turn', () => {
  const runtime = loadRuntime();
  const original = startBattle(runtime);
  assert.equal(runtime.battle.move(original.battle, 0, 10, 8), true);
  original.driver.poll = true;
  assert.equal(continueToInput(runtime, original), 'player');
  const target = runtime.battle.actionTargets(original.battle, 0, 'spell', 10)[0];
  assert.ok(target);
  const reloaded = restore(runtime, original);
  for (const game of [original, reloaded]) {
    assert.equal(runtime.battle.cast(game.battle, 0, 10, target.id), true);
    game.driver.poll = true;
    assert.equal(continueToInput(runtime, game), 'player');
  }
  assert.deepEqual(plain(reloaded), plain(original));
});
