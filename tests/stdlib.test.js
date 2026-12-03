import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRegistry, loadStdRegistry } from '../compiler/semantic/stdlib.js';

const dirs = [];
function tempStd(files) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-std-'));
  dirs.push(d);
  for (const [name, src] of Object.entries(files)) writeFileSync(join(d, name), src);
  return pathToFileURL(d + '/');
}

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('a registry rejects a definition it cannot use', () => {
  const reg = createRegistry();
  assert.throws(() => reg.define('', 1, () => {}), /name/);
  assert.throws(() => reg.define('x', -1, () => {}), /arity/);
  assert.throws(() => reg.define('x', 1, 42), /implementation/);
  reg.define('demo::add', 2, (args) => args[0] + args[1]);
  assert.equal(reg.fns.get('demo::add').arity, 2);
});

test('a missing std/registry.js is reported, not thrown', async () => {
  const { registry, problems } = await loadStdRegistry(tempStd({}));
  assert.equal(registry.fns.size, 0);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /std\/registry\.js is not present/);
});

test('every listed module is loaded and can define natives', async () => {
  const root = tempStd({
    'registry.js': "export default ['demo.js'];\n",
    'demo.js': "export function register(reg) { reg.define('demo::double', 1, (args) => args[0] * 2n); }\n",
  });
  const { registry, problems } = await loadStdRegistry(root);
  assert.deepEqual(problems, []);
  assert.equal(registry.fns.get('demo::double').fn([21n]), 42n);
});

test('a module without register, or one that throws, is a problem not a crash', async () => {
  const root = tempStd({
    'registry.js': "export default ['noreg.js', 'boom.js', 'ok.js'];\n",
    'noreg.js': 'export const nothing = 1;\n',
    'boom.js': "export function register() { throw new Error('kaboom'); }\n",
    'ok.js': "export function register(reg) { reg.define('demo::ok', 0, () => null); }\n",
  });
  const { registry, problems } = await loadStdRegistry(root);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /does not export register/);
  assert.match(problems[1], /kaboom/);
  assert.ok(registry.fns.has('demo::ok'), 'a broken neighbour does not stop the rest');
});

test('a registry.js that is not an array is reported', async () => {
  const { problems } = await loadStdRegistry(tempStd({ 'registry.js': 'export default 7;\n' }));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /array of module specifiers/);
});

test('the real std/ directory loads without throwing whatever it contains', async () => {
  const { problems } = await loadStdRegistry();
  for (const p of problems) assert.equal(typeof p, 'string');
});
