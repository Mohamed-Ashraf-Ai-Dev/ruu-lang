// THE FIELD LABEL IS A FIELD NAME, NOT A MENTION OF A LOCAL WITH THE SAME TEXT.
//
// compiler/backend/llvm.js:1124-1139 lists every AST position that can carry an identifier and says
// which of them names a value in scope; a StructLit field key is a field name, and the VALUE is what
// is walked (llvm.js:1198-1199 for the escaping closure, mentionsPath for the free). The rule is in
// the code with its reasoning and had no fixture, so a refactor could have counted the label again
// while every test stayed green.
//
// The pair is the assertion: the SAME program with the field label `s` (the local's own name) and
// with `txt` (a name nothing else uses). If the label counts as a mention, only the colliding one
// leaks, and the two numbers separate - which is exactly how this defect was first measured
// (1.00 block / 11.00 B per iteration on both, before the two halves of the fix).
//
// Exit status is asserted before any number is read, and the printed answer is checked against the
// value the test declares, so a program that exits early cannot print a flat line and pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = join(root, 'tests/label-shadow/label_shadow_free.ruu');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-labelshadow-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

function run(label, n, so) {
  const d = tempDir();
  const src = readFileSync(fixture, 'utf8').replaceAll('FIELDLABEL', label).replace('i < 2000', `i < ${n}`);
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `label ${label}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `label ${label}: exited ${r.status}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `label ${label}: no counter line: ${r.stderr}`);
  // THE ANSWER IS THE OTHER HALF: the program echoes the n it parsed and 4 a call, so a run that
  // stopped early cannot read as a flat line.
  const said = /done label-shadow (\d+)/.exec(r.stdout);
  assert.ok(said, `label ${label}: no summary line: ${r.stdout}`);
  assert.equal(Number(said[1]), 4 * n, `label ${label}: acc ${said[1]} is not 4 x ${n}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

test('a struct-literal field label is not a mention of a local with the same name', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the only guard on the label rule and must not be skipped');
  assert.ok(have('cc'), 'a C compiler is missing (the counter is built from tools/leak/mtrack_live.c)');
  const so = shim();
  const measured = {};
  for (const label of ['s', 'txt']) {
    const a = run(label, 2000, so);
    const b = run(label, 4000, so);
    const blocksPer = (b.blocks - a.blocks) / 2000;
    const bytesPer = (b.bytes - a.bytes) / 2000;
    measured[label] = `${blocksPer.toFixed(2)} blocks / ${bytesPer.toFixed(2)} B a call`;
    assert.equal(blocksPer.toFixed(2), '0.00', `label ${label}: ${blocksPer} blocks per call - the local's free was refused`);
    assert.equal(bytesPer.toFixed(2), '0.00', `label ${label}: ${bytesPer} bytes per call - the local's free was refused`);
  }
  // THE PAIR, STATED: whatever the two runs cost, they must cost the same. A rule that reads the
  // label can only ever move the colliding one, so this line fails on its own if the two separate.
  assert.equal(measured.s, measured.txt, `the field label changed the cost: s reads ${measured.s}, txt reads ${measured.txt}`);
});
