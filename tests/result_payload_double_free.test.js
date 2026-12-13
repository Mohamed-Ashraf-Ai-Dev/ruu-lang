// The double-free control for the Result rule, in the suite BEFORE the rule lands.
//
// A Result carries a 16-byte box and a payload that may own blocks of its own. The box and the
// payload have different lifetimes - on the success edge the payload is moved out by identity and
// the box is destroyed - so a fix that frees both at the same moment, or frees the payload twice,
// corrupts memory instead of leaking. That is worse than the leak it replaces and it does not show
// up in a block count, so it gets a program that must keep printing the right answer under a
// poisoned allocator.
//
// Today this program leaks (the box is never freed). It must not start failing when that changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const fixture = join(root, 'tests/result/payload_string.ruu');
const dir = mkdtempSync(join(tmpdir(), 'resultctrl-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('a Result payload that owns a string survives being matched and used', { timeout: 300000 }, () => {
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stdout}${b.stderr}`);
  for (const perturb of ['0', '165']) {
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_PERTURB_: perturb } });
    assert.equal(r.status, 0, `the program died with MALLOC_PERTURB_=${perturb}: ${r.stderr}`);
    assert.equal(r.stdout.trim(), '6', `printed value with MALLOC_PERTURB_=${perturb} (41 is two bytes, three rounds)`);
  }
});
