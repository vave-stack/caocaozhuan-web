'use strict';

const screen = document.querySelector('#screen');
const musicButton = document.querySelector('#music-toggle');
const saveDialog = document.querySelector('#save-dialog');
const importFile = document.querySelector('#import-file');
const chapter = window.CaoPrologue;
const rules = window.CaoBattle;
const saves = window.CaoSaves;
const asset = (name) => window.CaoAssets?.[name] ?? `assets/${name}`;
const audio = window.CaoAudio.create({ asset, button: musicButton });
const spriteCache = new Map();
const sideNames = { ally: '我军', friend: '友军', enemy: '黄巾军' };
const sideColors = { ally: '#72df93', friend: '#ffc38d', enemy: '#88c9ff' };
const unitStats = [
  ['攻击', 'attack'],
  ['防御', 'defense'],
  ['精神', 'mind'],
  ['敏捷', 'agility'],
  ['士气', 'morale'],
  ['移动', 'speed'],
];
const phaseNames = {
  player: '我军回合',
  friend: '友军回合',
  enemy: '敌军回合',
  won: '战斗胜利',
  lost: '战斗失败',
};
const weatherNames = ['晴', '阴', '雨', '大雨', '雪'];
const terrainNames = {
  0: '平原',
  1: '草原',
  10: '沼泽',
  14: '栅栏',
  20: '鹿砦',
  22: '兵营',
  23: '民居',
  24: '宝物库',
  26: '火',
};
const strategyArt = {
  10: [64, 17, 50],
  23: [64, 20, 50],
  25: [64, 20, 50],
  33: [75, 13, 100],
  39: [64, 20, 50],
};
let game = null;
let selected = null;
let action = null;
let cursor = null;
let page = 'home';
let animation = 0;
let continuation = 0;
let playbackSpeed = readPlaybackSpeed();
let outcomeState;
let eventIndex = 0;
let combatVisuals = new Map();
let movementStarted = 0;
let autoStored = true;
let endPrompt = false;
let roster;

function html(value) {
  const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (char) => escapes[char]);
}

function on(id, callback) {
  document.getElementById(id)?.addEventListener('click', callback);
}
function visible(unit) {
  return chapter.isUnit(unit);
}
function chosenUnit() {
  return game?.battle?.units.find((unit) => unit.id === selected && visible(unit));
}

function readPlaybackSpeed() {
  try {
    const value = Number(localStorage.getItem('cao-cao-web:story-speed'));
    if ([0, 1, 2, 4].includes(value)) return value;
  } catch {
    /* Playback still works without local storage. */
  }
  return 0;
}

function setPlaybackSpeed(speed) {
  playbackSpeed = speed;
  try {
    localStorage.setItem('cao-cao-web:story-speed', String(speed));
  } catch {
    /* Keep the setting for this page. */
  }
  schedulePlayback();
}

function keepProgress() {
  if (game) autoStored = saves.write('auto', game);
}

function start(options = {}) {
  game = chapter.create(options);
  showGame();
}

function showGame() {
  selected = null;
  cursor = null;
  action = null;
  endPrompt = false;
  eventIndex = game.battle?.events.length ?? 0;
  combatVisuals = new Map();
  delete game.scriptSounds;
  audio.reset(game);
  if (saveDialog.open) saveDialog.close();
  advance();
}

function openHome() {
  clearTimeout(continuation);
  cancelAnimationFrame(animation);
  keepProgress();
  game = null;
  page = 'home';
  const last = saves.read('auto');
  screen.innerHTML = `<section class="hero" aria-labelledby="game-title"><div>
    <p class="prefix">三国志</p><h1 id="game-title">曹操传</h1>
    <p>乱世之奸雄，治世之能臣。</p>
    <div class="hero-actions"><button class="primary" id="new-game">开始序章</button>
      ${last ? '<button id="continue">继续游戏</button>' : ''}<button id="quick-battle">直入颍川</button></div>
  </div><figure><img src="${asset('title.png')}" width="640" height="400" alt="原版《三国志曹操传》标题画面"></figure></section>`;
  on('new-game', () => start());
  on('quick-battle', () => start({ skipStory: true }));
  on('continue', () => loadRecord(last));
  roster = null;
  audio.sync(null);
}

function loadRecord(record) {
  game = saves.duplicate(record);
  showGame();
}

function saveLabel(record) {
  if (!record) return '空';
  const state = record.game;
  const place = state.battle ? `颍川之战 · 第 ${state.battle.turn} 回合` : '许子将论相';
  const time = new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  }).format(new Date(record.savedAt));
  return `${place} · ${time}`;
}

function renderSaves(message = '', pendingSlot = null) {
  const active = game ? saves.snapshot(game) : saves.read('auto');
  saveDialog.innerHTML = `<div class="save-header"><h2 id="save-title">存档</h2><button id="close-saves">关闭</button></div>
    <p class="save-hint" role="status">${html(message || (autoStored ? '进度会自动保存。也可以保存到指定位置或导出存档文件。' : '浏览器已阻止写入本地存储，请导出存档文件保留进度。'))}</p>
    <div class="save-transfer"><button id="export-save" ${active ? '' : 'disabled'}>导出当前进度</button><button id="import-save">导入存档文件</button></div>
    <div class="save-list">${saves.slots
      .map((slot) => {
        const record = saves.read(slot);
        const pending = slot === pendingSlot;
        return `<div class="save-row"><div><strong>${slot === 'auto' ? '自动存档' : `存档 ${slot}`}</strong><small>${html(saveLabel(record))}</small></div>
        <div class="save-row-actions"><button data-load="${slot}" ${record ? '' : 'disabled'}>读取</button>
        ${slot === 'auto' ? '' : `<button data-save="${slot}" ${game ? '' : 'disabled'}>${pending ? '确认覆盖' : '保存'}</button>`}</div></div>`;
      })
      .join('')}</div>`;
  on('close-saves', () => saveDialog.close());
  on('export-save', () => saves.download(active));
  on('import-save', () => importFile.click());
  for (const button of saveDialog.querySelectorAll('[data-load]')) {
    button.addEventListener('click', () => {
      const record = saves.read(button.dataset.load);
      if (record) loadRecord(record);
    });
  }
  for (const button of saveDialog.querySelectorAll('[data-save]')) {
    button.addEventListener('click', () => {
      const slot = button.dataset.save;
      if (saves.read(slot) && slot !== pendingSlot)
        return renderSaves(`再次点击以覆盖存档 ${slot}。`, slot);
      const persistent = saves.write(slot, game);
      renderSaves(
        persistent
          ? `已保存到存档 ${slot}。`
          : '已暂存在当前页面。导出存档文件可在关闭页面后恢复。',
      );
    });
  }
}

function openSaves() {
  clearTimeout(continuation);
  renderSaves();
  saveDialog.showModal();
}

saveDialog.addEventListener('close', () => {
  schedulePlayback();
  if (page === 'battle') draw();
});

importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  importFile.value = '';
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new TypeError('存档文件过大。');
    loadRecord(saves.decode(await file.text()));
  } catch (error) {
    renderSaves(error.message || '无法读取存档。');
  }
});

function schedulePlayback() {
  clearTimeout(continuation);
  const modal = game?.modal;
  if (saveDialog.open || !modal || modal.kind === 'choice') return;
  const narrative = chapter.isNarrative(game);
  let delay;
  if (modal.kind === 'pause') delay = modal.duration / (narrative ? Math.max(1, playbackSpeed) : 1);
  else if (playbackSpeed > 0 && narrative) {
    const line = modal.lines[modal.index];
    delay = Math.min(4200, 1050 + line.text.length * 65) / playbackSpeed;
  } else return;
  continuation = setTimeout(
    () => {
      chapter.proceed(game);
      advance();
    },
    Math.max(45, delay),
  );
}

function advance(skip = false) {
  clearTimeout(continuation);
  try {
    if (skip) audio.stopEffects();
    outcomeState = skip ? chapter.skipNarrative(game) : chapter.pump(game);
    if (outcomeState === 'player') {
      const available = game.battle.units.find(
        (unit) => visible(unit) && unit.side === 'ally' && !unit.acted && !unit.statuses.confusion,
      );
      if (available && (!chosenUnit() || chosenUnit().side !== 'ally' || chosenUnit().acted)) {
        selected = available.id;
        cursor = { x: available.x, y: available.y };
      }
    }
    endPrompt = false;
    movementStarted = performance.now();
    recordVisuals(skip);
    if (game.battle) renderBattle();
    else renderStory();
    if (skip) delete game.scriptSounds;
    audio.sync(game, { fast: skip || (playbackSpeed >= 2 && chapter.isNarrative(game)) });
    delete game.scriptSounds;
    keepProgress();
    schedulePlayback();
  } catch (error) {
    console.error(error);
    screen.innerHTML = `<div class="card-line"><p>序章无法继续。可以从存档恢复，或回到标题重新开始。</p><p>${html(error.message)}</p></div>`;
  }
}

function nextDialog(option) {
  chapter.proceed(game, option);
  advance();
}

function faceFor(name, pid) {
  const person =
    chapter.data.units[pid] ?? Object.values(chapter.data.units).find((unit) => unit.name === name);
  return person?.face;
}

function portrait(name, pid) {
  const face = faceFor(name, pid);
  return face == null
    ? html(name?.slice(0, 1))
    : `<img src="${asset(`face-${face}.png`)}" alt="${html(name)}" onerror="this.hidden=true">`;
}

function dialogContents() {
  const event = game.modal;
  if (!event || event.kind === 'pause') return '';
  const line = event.lines[event.index];
  if (!line) return '';
  const options =
    event.kind === 'choice'
      ? event.options
          .map((option, index) => `<button data-option="${index + 1}">${html(option)}</button>`)
          .join('')
      : '<button class="primary" data-option="0">继续 <span aria-hidden="true">›</span></button>';
  const hasPortrait = line.name && event.kind === 'dialogue';
  return `<div class="event-dialog${hasPortrait ? ' with-portrait' : ''}${event.kind === 'choice' ? ' event-choice' : ''}">
    <div class="event-copy" aria-live="polite">
      ${hasPortrait ? `<div class="portrait">${portrait(line.name, line.pid)}</div>` : ''}
      <div class="event-text" tabindex="0"><p class="speaker">${html(line.name)}</p><p class="dialogue-text">${html(line.text)}</p>${tutorialHint(line.offset)}</div>
    </div>
    <div class="dialogue-actions">${options}</div></div>`;
}

function playbackControls() {
  return `<div class="playback-controls" data-playback hidden>
    <label><span class="visually-hidden">剧情播放速度</span><select aria-label="剧情播放速度">
      <option value="0">手动播放</option><option value="1">自动播放 1×</option>
      <option value="2">自动快进 2×</option><option value="4">自动快进 4×</option>
    </select></label>
    <button type="button" data-skip title="跳至下一个选择或恢复操作">跳过剧情</button>
  </div>`;
}

function bindPlayback() {
  const panel = screen.querySelector('[data-playback]');
  panel
    .querySelector('select')
    .addEventListener('change', (event) => setPlaybackSpeed(Number(event.target.value)));
  panel.querySelector('[data-skip]').addEventListener('click', () => {
    if (chapter.isNarrative(game) && game.modal.kind !== 'choice') advance(true);
  });
}

function updatePlayback() {
  const panel = screen.querySelector('[data-playback]');
  const narrative = chapter.isNarrative(game);
  panel.hidden = !narrative;
  panel.querySelector('select').value = String(playbackSpeed);
  const skip = panel.querySelector('[data-skip]');
  skip.disabled = !narrative || game.modal.kind === 'choice';
  skip.title =
    skip.disabled && narrative ? '请先选择，自动播放会在选项处等候' : '跳至下一个选择或恢复操作';
}

function tutorialHint(offset) {
  const hints = {
    0x8b7ec: '网页操作：点击部队，在右侧查看情报。',
    0x8bd10: '网页操作：在右侧指令中选择「撤销移动」。',
    0x8bf7c: '网页操作：查看光标所在格时，右侧显示地形信息。',
    0x8bfd0: '网页操作：情报显示在战况栏，不会遮住地图。',
  };
  return hints[offset] ? `<small class="tutorial-hint">${hints[offset]}</small>` : '';
}

function tutorialFocus() {
  const line = game.tutorial && game.modal?.lines[game.modal.index];
  if (!line?.offset || line.offset < 0x8b6b4 || line.offset > 0x8c1fc) return null;
  const pid = (line.offset >= 0x8b858 && line.offset <= 0x8bb58) || line.offset >= 0x8c174 ? 32 : 0;
  return game.battle.units.find((unit) => unit.pid === pid);
}

function bindEvent(restoreFocus) {
  for (const button of screen.querySelectorAll('[data-option]'))
    button.addEventListener('click', () => nextDialog(Number(button.dataset.option)));
  if (restoreFocus || (game.modal?.kind === 'choice' && document.activeElement === document.body)) {
    screen.querySelector('[data-option]')?.focus({ preventScroll: true });
  }
}

function storyActors() {
  return Object.values(game.actors)
    .filter((actor) => actor.action !== 18)
    .sort((a, b) => a.x + a.y - b.x - b.y)
    .map((actor) => {
      const x = 8 * (actor.x - actor.y) + 312;
      const y = 4 * (actor.x + actor.y) - 256;
      const frame = actor.action ? Math.min(19, actor.action + 2) : 0;
      const art = asset(`actor-${actor.pid}-sheet.png`);
      return `<span class="story-actor" data-pid="${actor.pid}" style="left:${x / 6.4}%;top:${y / 4}%;--actor-art:url('${art}');--col:${(frame / 19) * 100}%;--row:${((actor.dir % 4) / 3) * 100}%;z-index:${actor.x + actor.y}"></span>`;
    })
    .join('');
}

function renderStory() {
  if (page !== 'story') {
    page = 'story';
    screen.innerHTML = `<section class="scene" aria-label="序章剧情">
      <div class="scene-header"><div><h2>许子将论相</h2><p>路线倾向 <strong id="alignment"></strong></p></div>${playbackControls()}</div>
      <div class="scenery"><div class="scene-art" role="img" aria-label="许子将论相的村庄"></div></div>
      <div id="story-dialogue" class="story-dialogue"></div></section>`;
    bindPlayback();
  }
  const art = screen.querySelector('.scene-art');
  const currentActors = new Set();
  const buffer = document.createElement('template');
  buffer.innerHTML = storyActors();
  for (const sprite of Array.from(buffer.content.children)) {
    const pid = sprite.dataset.pid;
    currentActors.add(pid);
    const existing = art.querySelector(`[data-pid="${pid}"]`);
    if (existing) existing.style.cssText = sprite.style.cssText;
    else art.append(sprite);
  }
  for (const sprite of Array.from(art.children))
    if (!currentActors.has(sprite.dataset.pid)) sprite.remove();
  art.classList.toggle('dark', game.dark);
  document.querySelector('#alignment').textContent = game.alignment;
  const restoreFocus = document.activeElement?.hasAttribute('data-option');
  document.querySelector('#story-dialogue').innerHTML = dialogContents();
  updatePlayback();
  bindEvent(restoreFocus);
}

const arrow = { ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowLeft: [-1, 0] };

function mountBattle() {
  page = 'battle';
  screen.innerHTML = `<section class="battle-layout" aria-label="颍川之战">
    <div class="battle-header"><h2>颍川之战</h2>${playbackControls()}<button id="restart">重开战斗</button></div>
    <div class="battle-main">
      <div class="battle-stage"><div id="board" class="board" tabindex="0" role="group" aria-label="战棋地图。方向键移动光标，回车选择。"><canvas id="map-layer" width="960" height="960"></canvas></div></div>
      <div id="battle-dialogue"></div></div>
    <aside class="side" id="battle-panel" aria-label="战况"></aside>
    <aside class="side" id="battle-roster" aria-label="敌我部队状态"></aside></section>`;
  bindPlayback();
  roster = window.CaoRoster.mount(screen.querySelector('#battle-roster'), {
    onSelect(id) {
      const unit = game.battle.units.find((entry) => entry.id === id && visible(entry));
      if (!unit) return;
      selected = unit.id;
      cursor = { x: unit.x, y: unit.y };
      action = null;
      endPrompt = false;
      renderBattle();
    },
  });
  on('restart', () => start({ skipStory: true, alignment: game.alignment, choice: game.choice }));
  const board = document.querySelector('#board');
  board.addEventListener('click', (event) => {
    if (!canPlay()) return;
    const rect = board.getBoundingClientRect();
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * 20);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * 20);
    if (x >= 0 && x < 20 && y >= 0 && y < 20) chooseCell(x, y);
  });
  board.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (!canPlay()) return;
    audio.cue('cancel');
    if (action || selected != null) {
      action = null;
      selected = null;
      endPrompt = false;
    } else endPrompt = true;
    renderBattle();
  });
  board.addEventListener('keydown', (event) => {
    if (!canPlay()) return;
    if (!arrow[event.key] && !['Enter', ' ', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    const commander = game.battle.units.find((unit) => unit.pid === 0);
    cursor ??= { x: commander.x, y: commander.y };
    if (arrow[event.key]) {
      const [dx, dy] = arrow[event.key];
      cursor.x = Math.max(0, Math.min(19, cursor.x + dx));
      cursor.y = Math.max(0, Math.min(19, cursor.y + dy));
      audio.cue('cursor');
      renderBattle();
    } else if (event.key === 'Escape') {
      audio.cue('cancel');
      action = null;
      selected = null;
      endPrompt = false;
      renderBattle();
    } else chooseCell(cursor.x, cursor.y);
  });
}

function canPlay() {
  return outcomeState === 'player' && game.battle?.phase === 'player' && !game.modal;
}

function selectedTargets() {
  if (!canPlay() || selected == null) return [];
  if (action) return rules.actionTargets(game.battle, selected, action.kind, action.id);
  return rules.targets(game.battle, selected);
}

function actOn(target) {
  const battle = game.battle;
  if (action?.kind === 'spell') return rules.cast(battle, selected, action.id, target);
  if (action?.kind === 'item') return rules.useItem(battle, selected, action.id, target);
  return rules.attack(battle, selected, target);
}

function chooseCell(x, y) {
  endPrompt = false;
  cursor = { x, y };
  const battle = game.battle;
  const occupant = battle.units.find((unit) => visible(unit) && unit.x === x && unit.y === y);
  if (occupant) {
    if (selectedTargets().some((target) => target.id === occupant.id) && actOn(occupant.id))
      return afterAction();
    selected = occupant.id;
    action = null;
  } else if (!action && selected != null && rules.move(battle, selected, x, y))
    return afterAction();
  renderBattle();
}

function afterAction() {
  action = null;
  game.driver.poll = true;
  advance();
}

function commandButtons(unit) {
  if (!canPlay() || unit.side !== 'ally' || unit.acted) return '';
  const options = rules.actions(game.battle, unit.id);
  const targets = selectedTargets();
  return `${action && targets.length === 0 ? '<p>当前没有可选目标。</p>' : ''}<div class="unit-actions">${targets.map((target) => `<button data-target="${target.id}">${html(action ? target.name : `攻击 ${target.name}`)}${forecast(unit, target)}</button>`).join('')}
    ${
      action
        ? '<button id="cancel-action">返回指令</button>'
        : `
      ${options.spells.map((spell) => `<button data-spell="${spell.id}" ${spell.enabled ? '' : 'disabled'}>${html(spell.name)} · ${spell.cost} MP</button>`).join('')}
      ${options.items.map((item) => `<button data-item="${item.id}">${html(item.name)} ×${item.count}</button>`).join('')}
      ${unit.moved && canUndo() ? '<button id="cancel-move">撤销移动</button>' : ''}<button id="wait">待命</button>`
    }</div>`;
}

function forecast(unit, target) {
  if (action?.kind === 'item') return '';
  const estimate =
    action?.kind === 'spell'
      ? rules.spellForecast(game.battle, unit.id, action.id, target.id)
      : { amount: rules.damage(game.battle, unit, target), chance: rules.hitRate(unit, target) };
  return `<small>${estimate.amount ? `预估 ${estimate.amount} HP · ` : ''}命中 ${estimate.chance}%</small>`;
}

function terrainText(point, unit) {
  if (!point) return '';
  const tile = game.battle.terrain[point.y]?.[point.x];
  if (tile == null) return '';
  const family = unit && (unit.classId < 39 ? Math.floor(unit.classId / 3) : unit.classId - 26);
  const entry = window.CaoCombat.terrain[family];
  const cost = entry?.cost[tile];
  return `<p>第 ${point.x + 1} 列，第 ${point.y + 1} 行 · ${terrainNames[tile] ?? '地形'}${cost == null ? '' : cost === 255 ? ' · 无法通行' : ` · 移动消耗 ${cost} · 地形效果 ${entry.effect[tile] * 10}%`}</p>`;
}

function describeStats(unit) {
  return `<dl class="unit-stats">${unitStats
    .map(([label, field]) => `<div><dt>${label}</dt><dd>${html(unit[field])}</dd></div>`)
    .join('')}</dl>`;
}

function canUndo() {
  const battle = game.battle;
  const moveIndex = battle.events.findLastIndex(
    (event) => event.type === 'move' && event.pid === selected && event.turn === battle.turn,
  );
  return (
    moveIndex >= 0 &&
    !battle.events.slice(moveIndex + 1).some((event) => event.type === 'script-event')
  );
}

function renderBattle() {
  if (page !== 'battle') mountBattle();
  const battle = game.battle;
  const current = chosenUnit() ?? tutorialFocus();
  const result = outcomeState === 'result';
  const playing = canPlay();
  const restoreFocus = document.activeElement?.hasAttribute('data-option');
  const battleDialogue = document.querySelector('#battle-dialogue');
  battleDialogue.classList.toggle('in-narrative', chapter.isNarrative(game));
  battleDialogue.innerHTML = dialogContents();
  updatePlayback();
  roster.update(battle, selected);
  const panel = document.querySelector('#battle-panel');
  const unitInfo = current
    ? `<div class="unit-card">${portrait(current.name, current.pid)}<div>
    <div class="unit-heading"><strong>${html(current.name)}</strong><small>${sideNames[current.side]}</small></div>
    <p>等级 ${html(current.level)} · ${html(current.role)}</p><p>HP ${html(current.hp)} / ${html(current.maxHp)}　MP ${html(current.mp)} / ${html(current.maxMp)}</p>
    <p>${html(
      current.equipment
        .map((id) => window.CaoCombat.items[id]?.name)
        .filter(Boolean)
        .join(' · '),
    )}</p>
    ${current.statuses.confusion ? '<p class="status-alert">混乱</p>' : ''}</div></div>${describeStats(current)}
    ${current.side !== 'ally' ? '<p>该部队由电脑控制。</p>' : ''}${commandButtons(current)}`
    : '<p>选中曹操可查看移动范围、攻击、策略和道具。</p>';
  const loot = Object.entries(battle.inventory)
    .filter(([, count]) => count > 0)
    .map(([id, count]) => {
      const name = window.CaoCombat?.items?.[id]?.name ?? `物品 ${id}`;
      return `${name} ×${count}`;
    });
  panel.innerHTML = `<div><div class="eyebrow">${phaseNames[battle.phase]}　${weatherNames[battle.weather] ?? ''}</div><h2>第 ${battle.turn} 回合</h2></div>
    <p>击退张宝、张梁。曹操阵亡或超过 ${battle.turnLimit} 回合即失败。</p>
    <div class="legend"><span>我军</span><span>友军</span><span>黄巾军</span></div>
    ${
      result
        ? `<div class="card-line"><h3>${battle.phase === 'won' ? '序章完成' : '曹操败在黄巾军手下'}</h3>
      ${battle.phase === 'won' ? `<p>黄金 ${game.gold} · 路线倾向 ${game.alignment}</p><p>${html(loot.join('、'))}</p>` : ''}
      <div class="unit-actions"><button id="result-home">返回标题</button></div></div>`
        : `<div class="card-line">${unitInfo}${terrainText(cursor ?? current, current)}</div>`
    }
    ${playing ? (endPrompt ? '<div><p>确定结束我军回合吗？</p><div class="unit-actions"><button class="primary" id="confirm-turn">结束我军回合</button><button id="keep-turn">返回</button></div></div>' : '<button class="primary" id="end-turn">结束我军回合</button>') : ''}
    <div class="card-line"><h3>战报</h3><ol class="log">${battle.log
      .slice(-7)
      .reverse()
      .map((entry) => `<li>${html(entry)}</li>`)
      .join('')}</ol></div>`;
  on('result-home', openHome);
  on('cancel-action', () => {
    action = null;
    renderBattle();
  });
  on('cancel-move', () => {
    if (canUndo() && rules.undoMove(battle, selected)) afterAction();
  });
  on('wait', () => {
    if (rules.wait(battle, selected)) afterAction();
  });
  on('end-turn', () => {
    endPrompt = true;
    renderBattle();
  });
  on('keep-turn', () => {
    endPrompt = false;
    renderBattle();
  });
  on('confirm-turn', () => {
    endPrompt = false;
    game.driver.endRequested = true;
    action = null;
    selected = null;
    advance();
  });
  for (const button of panel.querySelectorAll('[data-target]'))
    button.addEventListener('click', () => {
      if (actOn(Number(button.dataset.target))) afterAction();
    });
  for (const kind of ['spell', 'item']) {
    for (const button of panel.querySelectorAll(`[data-${kind}]`))
      button.addEventListener('click', () => {
        action = { kind, id: Number(button.dataset[kind]) };
        renderBattle();
      });
  }
  bindEvent(restoreFocus);
  draw();
}

function recordVisuals(skip = false) {
  if (!game.battle) return;
  const now = performance.now();
  const events = game.battle.events.slice(eventIndex);
  eventIndex = game.battle.events.length;
  if (skip) {
    combatVisuals.clear();
    return;
  }
  audio.battle(events, game.battle, { fast: playbackSpeed >= 2 && chapter.isNarrative(game) });
  for (const event of events) {
    if (event.type === 'move') combatVisuals.set(event.pid, { ...event, start: now });
    if (event.type === 'undo') combatVisuals.delete(event.pid);
    if (event.type === 'attack' || event.type === 'spell') {
      combatVisuals.set(event.pid, { ...event, start: now });
      combatVisuals.set(event.targetPid, {
        type: 'hurt',
        amount: event.damage,
        spellId: event.spellId,
        hit: event.hit,
        start: now,
      });
    }
  }
}

function imageFor(name) {
  if (!spriteCache.has(name)) {
    const picture = new Image();
    picture.onload = () => {
      if (page === 'battle') draw();
    };
    picture.src = asset(name);
    spriteCache.set(name, picture);
  }
  const picture = spriteCache.get(name);
  return picture.complete && picture.naturalWidth ? picture : null;
}

function draw() {
  cancelAnimationFrame(animation);
  const ctx = document.querySelector('#map-layer')?.getContext('2d');
  if (!ctx || !game?.battle) return;
  const now = performance.now();
  const size = 48;
  const battle = game.battle;
  let animate = false;
  const fill = (x, y, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
  };
  const outline = (x, y, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(x * size + 2, y * size + 2, size - 4, size - 4);
  };
  ctx.clearRect(0, 0, 960, 960);
  ctx.imageSmoothingEnabled = false;
  ctx.strokeStyle = '#141a1370';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (let i = 1; i < 20; i++) {
    ctx.moveTo(i * size, 0);
    ctx.lineTo(i * size, 960);
    ctx.moveTo(0, i * size);
    ctx.lineTo(960, i * size);
  }
  ctx.stroke();
  for (const coordinate of Object.keys(game.effects)) {
    const [x, y] = coordinate.split(',').map(Number);
    const flames = imageFor('effect-fire.png');
    if (flames)
      ctx.drawImage(
        flames,
        0,
        (Math.floor(now / 150) % 4) * size,
        size,
        size,
        x * size,
        y * size,
        size,
        size,
      );
    else fill(x, y, '#e13b1d85');
    animate = true;
  }
  if (canPlay() && selected != null) {
    const focus = chosenUnit();
    if (!action && focus?.side !== 'ally') {
      for (const cell of rules.inspectAttack(battle, selected)) fill(cell.x, cell.y, '#ff634c58');
      for (const cell of rules.inspectReachable(battle, selected))
        fill(cell.x, cell.y, '#9bf2ab78');
    } else if (!action)
      for (const cell of rules.reachable(battle, selected)) fill(cell.x, cell.y, '#74bbff88');
    for (const target of selectedTargets())
      fill(target.x, target.y, target.side === 'enemy' ? '#ff634c99' : '#80cfff99');
  }
  const guidedUnit = tutorialFocus();
  const guideLine = game.modal?.lines[game.modal.index]?.offset;
  if (guidedUnit) {
    outline(guidedUnit.x, guidedUnit.y, '#fff2cb');
    if (
      (guideLine >= 0x8b9c0 && guideLine <= 0x8ba50) ||
      (guideLine >= 0x8bbf8 && guideLine <= 0x8bce4)
    ) {
      if (guidedUnit.side !== 'ally')
        for (const cell of rules.inspectAttack(battle, guidedUnit.id))
          fill(cell.x, cell.y, '#ff634c58');
      for (const cell of rules.inspectReachable(battle, guidedUnit.id)) {
        fill(cell.x, cell.y, guidedUnit.side === 'ally' ? '#74bbff88' : '#9bf2ab78');
      }
    }
  }
  for (const unit of battle.units.filter(visible).sort((a, b) => a.y - b.y)) {
    const responsive = combatVisuals.get(unit.pid);
    let motion = responsive?.type === 'move' && now - responsive.start < 320 ? responsive : null;
    const scripted = game.motion?.find((entry) => entry.pid === unit.pid);
    if (scripted && now - movementStarted < 320) motion = { ...scripted, start: movementStarted };
    const elapsed = motion ? Math.min(1, (now - motion.start) / 320) : 1;
    let point = unit;
    if (motion) {
      const steps = motion.path?.length ? motion.path : [motion.to];
      const path = [
        motion.from,
        ...steps.filter(
          (point, index) => index > 0 || point.x !== motion.from.x || point.y !== motion.from.y,
        ),
      ];
      if (path.length === 1) path.push(motion.to);
      const index = Math.min(path.length - 2, Math.floor(elapsed * (path.length - 1)));
      const part = elapsed * (path.length - 1) - index;
      point = {
        x: path[index].x + (path[index + 1].x - path[index].x) * part,
        y: path[index].y + (path[index + 1].y - path[index].y) * part,
      };
      animate = true;
    }
    const x = point.x * size,
      y = point.y * size;
    const art = imageFor(`unit-${unit.spriteId}-mov.png`);
    const strike =
      responsive && ['attack', 'spell'].includes(responsive.type) && now - responsive.start < 360;
    const hurt = responsive?.type === 'hurt' && now - responsive.start < 420;
    const scriptPose = game.pose?.pid === unit.pid ? game.pose.action : 0;
    const flip = unit.facing === 'right';
    const facing = unit.facing === 'up' ? 1 : unit.facing === 'left' || flip ? 2 : 0;
    ctx.save();
    ctx.globalAlpha = unit.acted && unit.side === 'ally' ? 0.67 : 1;
    if (unit.statuses.confusion) fill(unit.x, unit.y, '#950dc44f');
    if (flip) {
      ctx.translate(x * 2 + size, 0);
      ctx.scale(-1, 1);
    }
    const attackArt =
      strike || [5, 6, 7].includes(scriptPose) ? imageFor(`unit-${unit.spriteId}-atk.png`) : null;
    const poseArt =
      hurt || [3, 4, 9].includes(scriptPose) ? imageFor(`unit-${unit.spriteId}-spc.png`) : null;
    if (attackArt) {
      const frame = strike ? Math.min(3, Math.floor((now - responsive.start) / 90)) : 2;
      ctx.drawImage(attackArt, 0, (facing * 4 + frame) * 64, 64, 64, x - 8, y - 13, 64, 64);
    } else if (poseArt && (hurt || scriptPose === 3))
      ctx.drawImage(poseArt, 0, 3 * size, size, size, x, y - 5, size, size);
    else if (art) {
      const frame = [4, 9].includes(scriptPose)
        ? facing === 1
          ? 10
          : 9
        : motion
          ? facing * 2 + (Math.floor(now / 95) % 2)
          : 6 + facing;
      ctx.drawImage(art, 0, frame * size, size, size, x, y - 5, size, size);
    } else {
      ctx.fillStyle = '#303526';
      ctx.fillRect(x + 7, y + 4, 34, 37);
      ctx.font = '24px SimSun, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = sideColors[unit.side];
      ctx.fillText(unit.name[0], x + 24, y + 32);
    }
    ctx.restore();
    ctx.fillStyle = '#22251a';
    ctx.fillRect(x + 4, y + 41, 40, 5);
    ctx.fillStyle = sideColors[unit.side];
    ctx.fillRect(x + 4, y + 41, (40 * unit.hp) / unit.maxHp, 5);
    if (hurt) {
      const effect = strategyArt[responsive.spellId];
      if (effect) {
        const [width, frames, duration] = effect;
        const picture = imageFor(`effect-strategy-${responsive.spellId}.png`);
        const frame = Math.min(frames - 1, Math.floor((now - responsive.start) / duration));
        if (picture) {
          const frameHeight = picture.naturalHeight / frames;
          ctx.drawImage(
            picture,
            0,
            frame * frameHeight,
            width,
            frameHeight,
            x + (size - width) / 2,
            y + (size - frameHeight) / 2,
            width,
            frameHeight,
          );
        }
      }
      ctx.fillStyle = '#fff4d4';
      ctx.textAlign = 'center';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(responsive.hit === false ? '闪避' : `${responsive.amount ?? ''}`, x + 24, y + 9);
    }
    if (strike || hurt) animate = true;
    if (unit.id === selected || game.highlight === unit.pid) outline(unit.x, unit.y, '#ffdd85');
  }
  if (cursor && canPlay()) outline(cursor.x, cursor.y, '#fff1cc');
  if (game.flash) {
    const atlas = imageFor('effect-105.png');
    if (atlas) {
      const frame = Math.min(29, Math.floor((now - movementStarted) / 100));
      ctx.drawImage(
        atlas,
        (frame % 6) * 300,
        Math.floor(frame / 6) * 300,
        300,
        300,
        game.flash.x * size - 125,
        game.flash.y * size - 160,
        300,
        300,
      );
    }
    animate = true;
  }
  if (animate && !saveDialog.open) animation = requestAnimationFrame(draw);
}

on('home', openHome);
on('save-menu', openSaves);
if (chapter && rules && saves) openHome();
else screen.textContent = '序章数据未能加载，请重新打开完整的游戏文件。';
