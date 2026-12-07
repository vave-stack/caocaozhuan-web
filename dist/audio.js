(() => {
  'use strict';

  const preferenceKey = 'cao-cao-web:sound';
  const cueIds = { cursor: 0, confirm: 1, dialogue: 1, choice: 1, cancel: 2, item: 41, fire: 19 };
  // Original Meff/Mcall wave addresses and the first frame that sounds them.
  const spellCues = {
    0: [100, 200],
    10: [104, 200],
    20: [123, 0],
    23: [122, 200],
    25: [122, 200],
    33: [119, 100],
    39: [125, 0],
    41: [125, 0],
    44: [125, 0],
    46: [127, 100],
    49: [128, 0],
    51: [128, 0],
    53: [128, 0],
    55: [128, 0],
    61: [128, 0],
    63: [128, 0],
    65: [112, 0],
  };
  const mountFamilies = [0, 3, 5, 7, 11, 12, 13, 15, 16, 17, 20, 24];

  function familyOf(unit) {
    const id = unit?.classId;
    return id < 39 ? Math.floor(id / 3) : id - 26;
  }

  function footstep(terrain, family) {
    const specific = { 2: 27, 7: 26, 9: 29, 10: 28, 13: 29 };
    if (Object.hasOwn(specific, terrain)) return specific[terrain];
    if (mountFamilies.includes(family)) return 24;
    return family >= 21 && family <= 23 ? 25 : 23;
  }

  function readPreference() {
    try {
      return localStorage.getItem(preferenceKey) !== 'off';
    } catch {
      return true;
    }
  }

  function create({ asset, button }) {
    const music = new Audio();
    music.loop = true;
    music.volume = 0.4;
    const ambience = new Audio();
    ambience.loop = true;
    ambience.volume = 0.95;
    const pool = [];
    const timers = new Set();
    const lastCue = new Map();
    let enabled = readPreference();
    let engaged = false;
    let currentGame = null;
    let lastOffset = null;
    let lastScriptCues = null;
    let lastModal = null;
    let nextChannel = 0;

    function play(element) {
      const attempt = element.play();
      if (attempt) attempt.catch(() => {});
    }

    function setLoop(element, name) {
      if (!name || !enabled || !engaged) {
        element.pause();
        return;
      }
      if (element.dataset.track !== name) {
        element.dataset.track = name;
        element.src = asset(name);
        play(element);
      } else if (element.paused) play(element);
    }

    function updateLoops() {
      const game = currentGame;
      const reward = game?.modal?.kind === 'notice' && game.modal.lines?.[0]?.name === '战斗胜利';
      const track = game ? (reward ? 9 : game.music) : 18;
      setLoop(music, track == null ? null : `bgm-${String(track).padStart(2, '0')}.mp3`);
      setLoop(ambience, game?.ambient == null ? null : `sfx-${game.ambient}.wav`);
    }

    function effect(id, volume, minGap) {
      if (!enabled || !engaged || id == null) return;
      const now = performance.now();
      if (now - (lastCue.get(id) ?? -Infinity) < minGap) return;
      lastCue.set(id, now);
      let player = pool.find((element) => element.ended || element.paused);
      if (!player) {
        if (pool.length < 8) {
          player = new Audio();
          pool.push(player);
        } else {
          player = pool[nextChannel++ % pool.length];
          player.pause();
        }
      }
      const name = `sfx-${id}.wav`;
      if (player.dataset.track !== name) {
        player.dataset.track = name;
        player.src = asset(name);
      } else player.currentTime = 0;
      player.volume = volume;
      play(player);
    }

    function enqueue(id, delay = 0, volume = 0.84, minGap = 75) {
      if (!enabled || !engaged || id == null) return;
      if (!delay) {
        effect(id, volume, minGap);
        return;
      }
      const timer = setTimeout(() => {
        timers.delete(timer);
        effect(id, volume, minGap);
      }, delay);
      timers.add(timer);
    }

    function cue(name) {
      const id = cueIds[name];
      enqueue(id, 0, id === 0 ? 0.45 : 0.72, 70);
    }

    function stopEffects() {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const player of pool) player.pause();
      lastCue.clear();
    }

    function reset(game) {
      stopEffects();
      currentGame = game ?? null;
      lastOffset = game?.sound?.offset ?? null;
      lastScriptCues = game?.scriptSounds ?? null;
      lastModal = game?.modal ?? null;
    }

    function sync(game, { fast = false } = {}) {
      currentGame = game ?? null;
      updateLoops();
      const batch = game?.scriptSounds;
      const legacy = game?.sound;
      if (batch?.length && batch !== lastScriptCues) {
        lastScriptCues = batch;
        // A script may set fire or place a group of units at a single yield.
        const distinct = [...new Set(batch.map((entry) => entry.id))];
        const chosen = fast ? distinct.slice(-1) : distinct.slice(0, 4);
        chosen.forEach((id, index) => enqueue(id, index * 100));
      } else if (legacy && legacy.offset !== lastOffset && !batch?.length && !fast) {
        enqueue(legacy.id);
      }
      lastOffset = legacy?.offset ?? null;
      const modal = game?.modal;
      if (modal === lastModal) return;
      lastModal = modal;
      if (modal?.kind !== 'notice' || fast) return;
      const name = modal.lines?.[0]?.name;
      if (name === '战败') enqueue(40);
      else if (name === '获得物品') cue('item');
      else if (name === '开始作战') enqueue(42);
    }

    function battle(events, state, { fast = false } = {}) {
      if (!enabled || !engaged) return;
      let audioTime = 0;
      let heardSpell = false;
      let heardMove = false;
      for (const event of events) {
        const unit = state.units.find((entry) => entry.pid === event.pid);
        const family = familyOf(unit);
        switch (event.type) {
          case 'move': {
            if (fast && heardMove) break;
            heardMove = true;
            const steps = event.path?.slice(1) ?? [event.to];
            const count = fast ? 1 : Math.min(steps.length, 3);
            for (let index = 0; index < count; index++) {
              const { x, y } = steps[index];
              enqueue(footstep(state.terrain[y]?.[x], family), index * 85, 0.67, 80);
            }
            if (count) audioTime = Math.max(audioTime, fast ? 20 : 100);
            break;
          }
          case 'attack': {
            const swing = [2, 4, 7].includes(family)
              ? 37
              : [1, 11, 20, 24].includes(family)
                ? 34
                : 32;
            if (event.critical && !fast) enqueue(33, audioTime, 0.64);
            enqueue(swing, audioTime + (event.critical && !fast ? 40 : 0), 0.78);
            enqueue(event.hit ? (event.critical ? 36 : 35) : 30, audioTime + (fast ? 45 : 90));
            audioTime += fast ? 80 : 155;
            break;
          }
          case 'spell': {
            const [id, delay] = spellCues[event.spellId] ?? [105, 0];
            if (!heardSpell) enqueue(id, audioTime + (fast ? delay / 2 : delay));
            if (!event.hit) enqueue(30, audioTime + 75, 0.64);
            heardSpell = true;
            break;
          }
          case 'defeat':
            if (!fast) enqueue(16, audioTime, 0.72);
            break;
          case 'item':
            enqueue(41, audioTime);
            break;
          case 'level':
            enqueue(11, audioTime);
            break;
          case 'equipmentLevel':
            if (!fast) enqueue(13, audioTime);
            break;
          case 'undo':
            cue('cancel');
            break;
          default:
            break;
        }
      }
    }

    function setEnabled(value) {
      enabled = value;
      try {
        localStorage.setItem(preferenceKey, enabled ? 'on' : 'off');
      } catch {}
      button.textContent = enabled ? '声音：开' : '声音：关';
      button.setAttribute('aria-pressed', String(enabled));
      if (!enabled) stopEffects();
      updateLoops();
    }

    button.addEventListener('click', () => {
      engaged = true;
      setEnabled(!enabled);
      if (enabled) cue('confirm');
    });
    button.textContent = enabled ? '声音：开' : '声音：关';
    button.setAttribute('aria-pressed', String(enabled));

    document.addEventListener(
      'click',
      (event) => {
        if (!event.isTrusted || event.target === button) return;
        engaged = true;
        updateLoops();
        const target = event.target.closest?.('button:not(:disabled), #board');
        if (target?.matches('button')) cue('confirm');
        if (target?.id === 'board') cue('cursor');
      },
      true,
    );
    document.addEventListener(
      'keydown',
      (event) => {
        if (!event.isTrusted || event.altKey || event.ctrlKey || event.metaKey) return;
        if (!engaged) {
          engaged = true;
          updateLoops();
        }
        if (event.target.closest?.('#board') && event.key.startsWith('Arrow')) cue('cursor');
      },
      true,
    );
    document.addEventListener(
      'contextmenu',
      (event) => {
        if (event.isTrusted && event.target.closest?.('#board')) cue('cancel');
      },
      true,
    );

    return { sync, reset, battle, cue, stopEffects };
  }

  window.CaoAudio = { create };
})();
