(() => {
  'use strict';

  const prefix = 'cao-cao-web:prologue:v2:';
  const format = 'caocaozhuan-web/prologue';
  const revision = 1;
  const slots = ['auto', ...Array.from({ length: 10 }, (_, index) => String(index + 1))];
  const memory = new Map();

  function read(slot) {
    if (!slots.includes(slot)) return null;
    if (memory.has(slot)) return memory.get(slot);
    try {
      return decode(localStorage.getItem(prefix + slot));
    } catch {
      return null;
    }
  }

  function snapshot(game) {
    return {
      format,
      revision,
      savedAt: new Date().toISOString(),
      game: JSON.parse(JSON.stringify(game)),
    };
  }

  function write(slot, game) {
    if (!slots.includes(slot)) throw new TypeError('无效的存档位置。');
    const record = snapshot(game);
    return store(slot, record);
  }

  function store(slot, record) {
    if (!slots.includes(slot)) throw new TypeError('无效的存档位置。');
    try {
      localStorage.setItem(prefix + slot, JSON.stringify(record));
      memory.delete(slot);
      return true;
    } catch {
      memory.set(slot, record);
      return false;
    }
  }

  function decode(text) {
    const record = JSON.parse(text);
    if (!record || record.format !== format || record.revision !== revision) {
      throw new TypeError('这个文件不是当前版本的网页序章存档。');
    }
    if (
      !Number.isFinite(Date.parse(record.savedAt)) ||
      !window.CaoPrologue.validSave(record.game)
    ) {
      throw new TypeError('存档数据不完整或已损坏。');
    }
    return record;
  }

  function duplicate(record) {
    return JSON.parse(JSON.stringify(record.game));
  }

  function download(record) {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `曹操传-序章-${record.savedAt.slice(0, 19).replaceAll(':', '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.CaoSaves = { slots, read, write, store, snapshot, decode, duplicate, download };
})();
