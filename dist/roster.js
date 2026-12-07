(() => {
  'use strict';

  const sides = { ally: '我军', enemy: '敌军', friend: '友军' };
  const ailments = {
    poison: '中毒',
    confusion: '混乱',
    immobile: '麻痹',
    silence: '禁咒',
    fear: '胆怯',
  };
  const stats = {
    attack: '攻击',
    defense: '防御',
    mind: '精神',
    agility: '敏捷',
    morale: '士气',
    move: '移动',
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function onField(unit) {
    return unit.visible && !unit.retreated && unit.hp > 0;
  }

  function statusNames(unit) {
    if (!onField(unit)) return ['已退场'];
    const statuses = Object.keys(ailments)
      .filter((key) => unit.statuses?.[key])
      .map((key) => ailments[key]);
    for (const [key, amount] of Object.entries(unit.buffs ?? {})) {
      if (stats[key] && Number.isFinite(amount) && amount !== 3)
        statuses.push(`${stats[key]}${amount > 3 ? '↑' : '↓'}`);
    }
    if (unit.acted) statuses.push('已行动');
    else if (unit.moved) statuses.push('已移动');
    else if (unit.side === 'ally' && statuses.length === 0) statuses.push('待行动');
    return statuses;
  }

  function metric(kind, title) {
    const root = element('span', `roster-metric roster-${kind}`);
    const label = element('abbr', '', title);
    label.title = kind === 'hp' ? '生命' : '策略值';
    const value = element('span', 'roster-value');
    const track = element('span', 'roster-track');
    const fill = element('span');
    track.append(fill);
    track.setAttribute('aria-hidden', 'true');
    root.append(label, value, track);
    return {
      root,
      update(current, maximum) {
        value.textContent = `${current}/${maximum}`;
        fill.style.width = `${maximum > 0 ? Math.min(100, Math.max(0, (current * 100) / maximum)) : 0}%`;
      },
    };
  }

  function row(id, select) {
    const button = element('button', 'roster-unit');
    button.type = 'button';
    button.dataset.unitId = String(id);
    button.addEventListener('click', () => select(id));
    const name = element('strong', 'roster-name');
    const level = element('span', 'roster-level');
    const flags = element('span', 'roster-flags');
    const hp = metric('hp', 'HP');
    const mp = metric('mp', 'MP');
    const identity = element('span', 'roster-identity');
    const meters = element('span', 'roster-meters');
    identity.append(name, level);
    meters.append(hp.root, mp.root);
    button.append(identity, meters, flags);
    return {
      button,
      update(unit, selected) {
        const alive = onField(unit);
        const conditions = statusNames(unit);
        name.textContent = unit.name;
        level.textContent = `Lv.${unit.level}`;
        hp.update(unit.hp, unit.maxHp);
        mp.update(unit.mp, unit.maxMp);
        flags.replaceChildren(...conditions.map((text) => element('span', 'roster-flag', text)));
        flags.hidden = conditions.length === 0;
        button.disabled = !alive;
        button.setAttribute('aria-pressed', String(selected === id));
        button.setAttribute(
          'aria-label',
          `${sides[unit.side]} ${unit.name}，${unit.level}级，生命 ${unit.hp}/${unit.maxHp}，策略值 ${unit.mp}/${unit.maxMp}${conditions.length ? '，' + conditions.join('、') : ''}`,
        );
      },
    };
  }

  function group(container, side) {
    const section = element('section', `roster-group roster-${side}`);
    const heading = element('h3', 'roster-group-name', sides[side]);
    const total = element('span', 'roster-count');
    const header = element('div', 'roster-group-header');
    header.append(heading, total);
    const list = element('div', 'roster-rows');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', `${sides[side]}部队`);
    const empty = element('p', 'roster-empty', '暂无在场部队');
    section.append(header, list, empty);
    container.append(section);
    return { list, empty, total, rows: new Map() };
  }

  function revealRow(list, button) {
    const visible = list.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    if (row.top < visible.top) list.scrollTop -= visible.top - row.top;
    if (row.bottom > visible.bottom) list.scrollTop += row.bottom - visible.bottom;
  }

  function mount(root, { onSelect = () => {} } = {}) {
    root.classList.add('battle-roster');
    root.setAttribute('aria-label', '部队状态');
    const header = element('div', 'roster-header');
    const title = element('h2', '', '部队状态');
    const retired = element('label', 'roster-retired');
    const retiredSwitch = element('input');
    retiredSwitch.type = 'checkbox';
    retired.append(retiredSwitch, '显示退场');
    header.append(title, retired);
    const groupsRoot = element('div', 'roster-groups');
    const groups = Object.fromEntries(
      Object.keys(sides).map((side) => [side, group(groupsRoot, side)]),
    );
    root.replaceChildren(header, groupsRoot);

    let battleState;
    let selectedUnit;
    retiredSwitch.addEventListener('change', () => update(battleState, selectedUnit));

    function update(battle, selected) {
      const selectionChanged = selected !== selectedUnit;
      battleState = battle;
      selectedUnit = selected;
      for (const [side, current] of Object.entries(groups)) {
        const units = (battle?.units ?? []).filter((unit) => unit.side === side);
        const active = units.filter(onField);
        const off = units.filter((unit) => unit.retreated);
        current.total.textContent = off.length
          ? `${active.length} 在场 · ${off.length} 退场`
          : `${active.length} 在场`;
        const shown = retiredSwitch.checked ? [...active, ...off] : active;
        const keys = new Set(shown.map((unit) => unit.id));
        for (const [id, existing] of current.rows) {
          if (!keys.has(id)) {
            existing.button.remove();
            current.rows.delete(id);
          }
        }
        current.empty.hidden = shown.length > 0;
        current.list.hidden = shown.length === 0;
        for (const [index, unit] of shown.entries()) {
          const existing = current.rows.get(unit.id) ?? row(unit.id, onSelect);
          current.rows.set(unit.id, existing);
          existing.update(unit, selected);
          const atIndex = current.list.children[index] ?? null;
          if (atIndex !== existing.button) current.list.insertBefore(existing.button, atIndex);
        }
        const chosen = current.rows.get(selected);
        if (chosen && selectionChanged) revealRow(current.list, chosen.button);
      }
    }

    return { update };
  }

  window.CaoRoster = { mount };
})();
