import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { getBackend, listBackends, BackendError, UnsupportedByBackend } from '../compiler/backend/index.js';
import { compileFileToIr } from '../compiler/ir/run.js';

const dirs = [];
function tempDir() {
  const d = mkdtempSync(join(tmpdir(), 'ruu-backend-'));
  dirs.push(d);
  return d;
}
function tempProgram(src) {
  const p = join(tempDir(), 'main.ruu');
  writeFileSync(p, src);
  return p;
}
const ruu = (...args) => execFileSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

test('the registry lists every backend with a usable interface', () => {
  const backends = listBackends();
  assert.ok(backends.length >= 1);
  for (const b of backends) {
    assert.equal(typeof b.id, 'string');
    assert.equal(typeof b.target, 'string');
    assert.ok(['works', 'missing-toolchain'].includes(b.status), `${b.id} has a real status`);
    assert.equal(typeof b.summary, 'string');
    assert.ok(Array.isArray(b.coverage));
    assert.equal(typeof b.emit, 'function');
    const a = b.available();
    assert.equal(typeof a.ok, 'boolean');
    if (!a.ok) assert.equal(typeof a.reason, 'string', 'an unavailable backend says why');
  }
});

test('an unknown backend fails with the list of known ones', () => {
  assert.throws(() => getBackend('cobol'), (e) => e instanceof Error && /unknown backend 'cobol'/.test(e.message) && /interpreted/.test(e.message));
  assert.equal(getBackend('interpreted').id, 'interpreted');
});

test('the interpreted backend runs the optimized IR', () => {
  const p = tempProgram('fn main() { print(to_string(2 + 3)); }');
  const { optimized } = compileFileToIr(p);
  const out = [];
  getBackend('interpreted').run(optimized, { out: (s) => out.push(s) });
  assert.deepEqual(out, ['5']);
});

test('the interpreted backend emits the IR it will execute', () => {
  const p = tempProgram('fn main() { print("hi"); }');
  const { optimized } = compileFileToIr(p);
  const artifact = getBackend('interpreted').emit(optimized);
  assert.equal(artifact.backend, 'interpreted');
  assert.equal(artifact.files.length, 1);
  assert.equal(artifact.files[0].path, 'program.ir');
  assert.match(artifact.files[0].contents, /fn main\(\)/);
  assert.match(artifact.files[0].contents, /"hi"/);
});

test('ruu backends reports what each backend produces', () => {
  const out = ruu('backends');
  assert.match(out, /interpreted/);
  assert.match(out, /target:/);
});

test('ruu build writes the artifact to --out', () => {
  const p = tempProgram('fn main() { print("built"); }');
  const out = tempDir();
  const log = ruu('build', p, '--backend=interpreted', `--out=${out}`);
  assert.match(log, /wrote /);
  const ir = join(out, 'program.ir');
  assert.ok(existsSync(ir));
  assert.match(readFileSync(ir, 'utf8'), /fn main\(\)/);
});

test('a backend rejection carries the node and the reason', () => {
  const e = new UnsupportedByBackend('js', { type: 'Closure', line: 4, col: 9 }, 'closures are not in this backend yet');
  assert.ok(e instanceof BackendError);
  assert.match(e.message, /js cannot compile Closure at 4:9: closures/);
});
