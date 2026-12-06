// os::args must not depend on which way the program was started. `ruu run p.ruu -- one two` gives
// the program two arguments; the artifact given the same command line, `./p -- one two`, used to
// count the -- as a third. One -- separates ruu's own flags from the program's arguments and is
// not an argument of the program, on the js and the llvm backend alike; a second -- is data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-dash-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const SRC = 'fn main() { let a = os::args(); print("n=" + to_string(len(a))); for x in a { print("[" + x + "]"); } }';
const file = join(dir, 'p.ruu');
writeFileSync(file, SRC);

const interp = (...args) => spawnSync(process.execPath, [RUU, 'run', '--cap=args', file, '--', ...args], { encoding: 'utf8' });

for (const backend of ['js', 'llvm']) {
  test(`${backend}: a leading -- is the separator, and the same command line gives the same args`, (t) => {
    const a = getBackend(backend).available();
    if (!a.ok) return t.skip(a.reason);
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [RUU, 'build', file, '--cap=args', `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stderr);
    const run = (args) => backend === 'js'
      ? spawnSync(process.execPath, [join(out, 'program.mjs'), ...args], { encoding: 'utf8' })
      : spawnSync(join(out, 'program'), args, { encoding: 'utf8' });
    const want = interp('one', 'two');
    assert.equal(want.status, 0, want.stderr);
    assert.equal(run(['--', 'one', 'two']).stdout, want.stdout, 'with the separator, as ruu run was invoked');
    assert.equal(run(['one', 'two']).stdout, want.stdout, 'and without it');
    // A second -- is data, not a separator.
    const twice = interp('--', 'x');
    assert.equal(twice.status, 0, twice.stderr);
    assert.equal(run(['--', '--', 'x']).stdout, twice.stdout, 'only one -- is the separator');
  });
}
