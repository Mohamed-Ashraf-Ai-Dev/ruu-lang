// THE ANSWER CHECK'S COVERAGE, AS A RULE RATHER THAN AS A HABIT.
//
// A row that declares the value its fixture prints is judged on that value as well as on its count.
// A row that declares nothing is judged on the pair of exact block counts, and a pair of counts
// cannot see a free that landed on the wrong block, a load that read before the store, or arithmetic
// that stopped while the allocation count stayed right. That is the defect this file keeps closed:
// not "does the leak still leak" but "does the program still compute what it says it computes".
//
// IT IS A RULE BECAUSE THE LAST VERSION OF THIS WAS A HABIT. Of the 33 expect-leak rows, 8 declared
// an answer and which 8 was whoever remembered. Every leak row now either declares one or is named
// in ECHO_ONLY_ROWS with its reason, and the first test below reds a row that carries neither - so a
// row cannot be exempt by saying nothing, and a row that starts printing a derived number has to
// leave the echo-only list before it can be measured.
//
// THE DECLARATION IS CHECKED AT SIZES NOBODY TUNED TO. The gate runs each row at its own n and at 2n;
// this runs the fixture at 137 and at 1,001 and compares the lines it prints to the declaration. A
// pasted constant, a formula fitted to the two sizes the gate happens to use, and a fixture whose
// text drifted away from its declaration all fail here, and they fail naming the row.
//
// AND THE DECLARATION IS COMPUTED, NOT RECORDED. The ownership family's acc is digitLen(n) + 6n (7n
// for the question pair) in tools/leak/shapes.mjs, so a change to the fixture's arithmetic has to be
// answered there rather than absorbed by a total that was pasted when the row was written.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES, ECHO_ONLY_ROWS } from '../tools/leak/shapes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leakanswer-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const LEAK = SHAPES.filter((s) => s.expect === 'leak');
const declares = (s) => typeof s.ranAnswer === 'function' || typeof s.answerLines === 'function';
// The two sizes this file measures at. Neither is the gate's n, neither is a power of two, and both
// cross a decimal length boundary (137 crosses 100, 1,001 crosses 1,000) - which is where a total
// that is really a digit sum stops being a straight multiple of n.
const SIZES = [137, 1001];

test('every expect-leak row declares its answer or names why it cannot', () => {
  const neither = LEAK.filter((s) => !declares(s) && !s.answerNone);
  const both = LEAK.filter((s) => declares(s) && s.answerNone);
  const named = LEAK.filter((s) => s.answerNone).map((s) => s.shape).sort();
  assert.deepEqual(neither.map((s) => s.shape), [],
    `rows that make a count-only claim without saying so: ${neither.map((s) => s.shape).join(', ')} - declare the value the fixture prints, or name it in ECHO_ONLY_ROWS with the reason`);
  assert.deepEqual(both.map((s) => s.shape), [],
    `rows that both declare an answer and claim they cannot: ${both.map((s) => s.shape).join(', ')}`);
  assert.deepEqual(named, [...ECHO_ONLY_ROWS].sort(),
    'the echo-only list and the rows carrying answerNone are two copies of one fact and they disagree');
  assert.deepEqual(named, ['callee-local-string', 'generic-field-literal-box', 'generic-field-local-bound-box', 'once-at-module-scope', 'struct-vec-field-integration-nested'],
    'the echo-only set moved: a row that starts printing a value derived from n must be declared, not left exempt');
  // A DECLARED ANSWER HAS TO MOVE WITH n, or it is a constant that happens to match one run. This is
  // the property the whole change rests on, checked here where it costs nothing.
  for (const s of LEAK.filter(declares)) {
    const at = (k) => (typeof s.answerLines === 'function' ? s.answerLines(k).join(' | ') : s.ranAnswer(k));
    assert.notEqual(at(SIZES[0]), at(SIZES[1]), `${s.shape}: the declared answer is the same at n=${SIZES[0]} and n=${SIZES[1]}, so it does not depend on n`);
  }
});

test('every declared answer is the answer its fixture prints, at two sizes nobody tuned to', { timeout: 900000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the coverage guard for the answer check and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing: the fixtures that declare ruu_probe_phase need the shim in examples/leak/alloc_probe.c, and this test must not be skipped silently');
  const work = tempDir();
  const probe = join(work, 'liballoc_probe.a');
  const o = join(work, 'alloc_probe.o');
  assert.equal(spawnSync(process.env.CC || 'cc', ['-c', '-fPIC', '-O1', '-o', o, join(root, 'examples/leak/alloc_probe.c')], { encoding: 'utf8' }).status, 0,
    'could not compile examples/leak/alloc_probe.c');
  assert.equal(spawnSync('ar', ['rcs', probe, o], { encoding: 'utf8' }).status, 0, 'could not archive examples/leak/alloc_probe.c');

  // One build per fixture: several rows share one, and a build is the slow part.
  const programs = new Map();
  const programFor = (src) => {
    const file = src || 'examples/leak/leakcheck.ruu';
    if (programs.has(file)) return programs.get(file);
    const out = join(work, file.replace(/[^a-z0-9]+/gi, '_'));
    const link = readFileSync(join(root, file), 'utf8').includes('ruu_probe_phase') ? [`--link=${probe}`] : [];
    const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`, '--cap=args', ...link], { encoding: 'utf8', cwd: root });
    const prog = r.status === 0 ? join(out, 'program') : null;
    if (!prog) throw new Error(`could not build ${file} for the answer check: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-2).join(' | ')}`);
    programs.set(file, prog);
    return prog;
  };

  const failures = [];
  let checked = 0;
  for (const s of LEAK.filter(declares)) {
    const prog = programFor(s.src);
    const printed = [];
    for (const k of SIZES) {
      const r = spawnSync(prog, s.args(String(k)), { encoding: 'utf8' });
      const lines = (r.stdout || '').trim().split('\n');
      if (r.status !== 0 || !lines.length || lines[0] === '') { failures.push(`${s.shape} at n=${k}: the fixture did not print (exit ${r.status})`); continue; }
      printed.push(lines.join(' | '));
      checked++;
      if (typeof s.answerLines === 'function') {
        const want = s.answerLines(k);
        for (let i = 0; i < want.length; i++) {
          if (lines[i] !== want[i]) { failures.push(`${s.shape} at n=${k}: line ${i + 1} is "${lines[i] ?? ''}", the row declares "${want[i]}"`); break; }
        }
      } else {
        const want = s.ranAnswer(k);
        const last = lines[lines.length - 1];
        if (last !== want) failures.push(`${s.shape} at n=${k}: last line is "${last}", the row declares "${want}"`);
      }
    }
    // The fixture's own output has to move between the two sizes, or the answer it declares is not a
    // function of n and this file measured nothing about the dependence.
    if (printed.length === 2 && printed[0] === printed[1]) failures.push(`${s.shape}: printed the same line at n=${SIZES[0]} and n=${SIZES[1]}`);
  }
  assert.deepEqual(failures, [], `the row and its fixture disagree (${checked} row-sizes measured):\n  ${failures.join('\n  ')}`);
  assert.ok(checked >= 2 * LEAK.filter(declares).length, `measured ${checked} row-sizes, expected at least ${2 * LEAK.filter(declares).length}: a row that did not print is not a row that passed`);
});
