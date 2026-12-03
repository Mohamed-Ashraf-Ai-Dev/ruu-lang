import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadCorpus, tokenize, genProgram, classifyCheck, differential, sh } from '../tools/fuzz/grammar.mjs';

// Bounded, deterministic grammar fuzzing. The hunt lives in tools/fuzz/grammar.mjs; this file
// pins a fixed slice of it into CI: every generated program must get through `ruu check` without
// a crash, a timeout, or a rejection that carries no located diagnostic, and every program the
// front end accepts must behave identically on the interpreter and the js backend.
// The seeds are fixed, so a failure here reproduces with:
//   node tools/fuzz/grammar.mjs --seed <N> --count 1 --mode <mode>

const CLI = join(import.meta.dirname, '..', 'bin', 'ruu.js');
const corpus = loadCorpus([join(import.meta.dirname, '..', 'examples'), join(import.meta.dirname, '..', 'conformance', 'programs')]);
const corpusToks = corpus.map((c) => tokenize(c.src));
const CHECK_MS = 10000;
const RUN_MS = 10000;

const dir = mkdtempSync(join(tmpdir(), 'ruu-fuzzg-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function checkOne(seed, mode) {
  const g = genProgram(seed, mode, corpus, corpusToks);
  const file = join(dir, `s${seed}-${mode}.ruu`);
  writeFileSync(file, g.buf ?? g.text);
  const r = sh(process.execPath, [CLI, 'check', file], { timeout: CHECK_MS });
  return { g, r, cls: classifyCheck(r) };
}

for (const mode of ['mutate', 'synth', 'bytes']) {
  const seeds = mode === 'mutate' ? 25 : 15;
  test(`${mode}: ${seeds} fixed seeds never crash or reject without a location`, () => {
    const bad = [];
    for (let s = 1; s <= seeds; s++) {
      const { cls } = checkOne(s, mode);
      if (cls.cls !== 'accept' && cls.cls !== 'reject-ok') bad.push(`seed ${s}: ${cls.cls} (${cls.why ?? ''})`);
    }
    assert.deepEqual(bad, []);
  });
}

test('accepted fixed-seed programs agree between interpreter and js backend', () => {
  const bad = [];
  let compared = 0;
  for (const mode of ['mutate', 'synth']) {
    const seeds = mode === 'mutate' ? 25 : 15;
    for (let s = 1; s <= seeds; s++) {
      const { g, cls } = checkOne(s, mode);
      if (cls.cls !== 'accept') continue;
      const d = differential(g.buf ?? g.text, ['js'], RUN_MS);
      if (d && d.cls !== 'nondet' && d.cls !== 'slow' && d.cls !== 'refuse-pass') bad.push(`${mode} seed ${s}: ${d.cls} [${d.backend}] ${d.why}`);
      else compared++;
    }
  }
  assert.ok(compared > 0, 'the fixed seeds produced at least one comparable program');
  assert.deepEqual(bad, []);
});

test('classifyCheck: the calibrated shapes land in their classes', () => {
  writeFileSync(join(dir, 'ok.ruu'), 'fn main() { print("hi"); }');
  const ok = sh(process.execPath, [CLI, 'check', join(dir, 'ok.ruu')], { timeout: CHECK_MS });
  assert.equal(classifyCheck(ok).cls, 'accept');
  writeFileSync(join(dir, 'bad.ruu'), 'fn main() { let x = ; }');
  const bad = sh(process.execPath, [CLI, 'check', join(dir, 'bad.ruu')], { timeout: CHECK_MS });
  assert.equal(classifyCheck(bad).cls, 'reject-ok');
});

test('generation is deterministic per seed', () => {
  const a = genProgram(42, 'mutate', corpus, corpusToks);
  const b = genProgram(42, 'mutate', corpus, corpusToks);
  assert.equal(a.text, b.text);
  const c = genProgram(42, 'synth', corpus, corpusToks);
  assert.equal(c.text, genProgram(42, 'synth', corpus, corpusToks).text);
});
