import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The tutorial claims that every program on the page was run to produce the output printed
// under it. This test is what keeps that true: if a block stops compiling or starts printing
// something else, the page is wrong and the build fails.
const md = readFileSync(join(process.cwd(), 'docs', 'TUTORIAL.md'), 'utf8');
const pairs = [...md.matchAll(/```ruu\n([\s\S]*?)```\s*\n```text\n([\s\S]*?)```/g)];
const dir = mkdtempSync(join(tmpdir(), 'ruu-tutorial-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the tutorial has programs to check', () => {
  assert.ok(pairs.length >= 10, `expected at least 10 program/output pairs, found ${pairs.length}`);
});

for (const [i, [, src, expected]] of pairs.entries()) {
  test(`tutorial block ${i + 1} prints exactly what the page shows`, () => {
    const file = join(dir, `block${i}.ruu`);
    writeFileSync(file, src);
    const r = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'run', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, `block ${i + 1} runs: ${r.stderr}`);
    assert.equal(r.stdout.replace(/\n$/, ''), expected.replace(/\n$/, ''), `block ${i + 1} output`);
  });
}

// A compiled block has to agree with the interpreted one, so the page cannot be true for one
// way of running a program and false for another.
for (const [i, [, src, expected]] of pairs.entries()) {
  test(`tutorial block ${i + 1} prints the same through the js backend`, () => {
    const file = join(dir, `js${i}.ruu`);
    writeFileSync(file, src);
    const out = join(dir, `jsbuild${i}`);
    const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', file, `--out=${out}`], { encoding: 'utf8' });
    if (b.status !== 0) {
      // Not every construct is in every backend yet; a refusal must be a located E-BACKEND,
      // never a wrong answer.
      assert.match(b.stderr, /E-BACKEND/, `block ${i + 1} refused honestly: ${b.stderr}`);
      return;
    }
    const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
    assert.equal(r.stdout.replace(/\n$/, ''), expected.replace(/\n$/, ''), `block ${i + 1} output through js`);
  });
}
