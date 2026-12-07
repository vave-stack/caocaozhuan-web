import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const project = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(project, 'dist');

function checkDirectory(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      checkDirectory(path);
      continue;
    }
    if (/\.(?:js|cjs|mjs)$/.test(entry.name)) {
      const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr || `Cannot check ${path}`);
    }
    if (entry.name.endsWith('.json')) JSON.parse(readFileSync(path, 'utf8'));
    if (entry.name.endsWith('.css')) {
      for (const [, , asset] of readFileSync(path, 'utf8').matchAll(/url\((['"])([^'"\n]+)\1\)/g)) {
        assert(existsSync(resolve(directory, asset)), `Missing CSS asset: ${asset}`);
      }
    }
  }
}

for (const directory of ['dist', 'tools', 'tests']) checkDirectory(resolve(project, directory));
const html = readFileSync(resolve(dist, 'index.html'), 'utf8');
for (const [, asset] of html.matchAll(/(?:src|href)="([^"\n]+)"/g)) {
  assert(existsSync(resolve(dist, asset)), `Missing HTML asset: ${asset}`);
}
console.log('JavaScript syntax, JSON and page asset references passed.');
