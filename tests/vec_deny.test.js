// VEC_DENY REFUSES THE FREE WHEN A NODE IT NAMES IS IN THE BODY, AND NOTHING ASSERTED THE REFUSAL.
//
// llvm.js:268 lists the statement kinds that end the reads-only proof for a Vec local: a Try, a
// Closure, an AtomicBlock, an UnsafeBlock, an Old, a Pre. The refusal is silent - `ok = false` - so its
// only visible consequence is that the block stays live. This test pins that consequence and the fact
// that it is the SET that produces it, by compiling the same fixture with and without 'Try'.
//
// THE DIFFERENCE RUNS THE OTHER WAY FROM THE GRANT SETS: lifting a deny frees MORE, so the variant
// retains FEWER blocks. Measured on f454d766 with `let x = string::parse_int("1")?` inside the loop that
// owns a Vec<int64>, 2,000 passes: the shipped compiler retains 8,002 blocks / 216,112 B (4.00 blocks a
// pass), and a compiler with 'Try' deleted from VEC_DENY retains 4,002 blocks / 40,112 B (2.00 a pass).
// The two blocks the deny holds back are the Vec's header and its buffer, 88.00 B a pass.
//
// WHAT THE VARIANT PROVES AND WHAT IT DOES NOT: on this shape the lifted deny is safe - the value is
// identical and the freed-page shim reports no fire - which says the refusal is conservative here. It
// does not say the deny is unnecessary; it says this fixture is not the shape the deny was written for,
// and the test asserts the refusal rather than claiming the free would be wrong.
//
// The control is proved live before it is measured: the variant must contain the edited set and must
// fail to build with a syntax error injected into the same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/vec_deny/try_in_body.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vecdeny-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const counter = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
const build = (compilerRoot, out) => spawnSync(process.execPath, [join(compilerRoot, 'bin/ruu.js'), 'build', FIX, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
const measure = (compilerRoot, so) => {
  const out = join(dir(), 'out');
  const b = build(compilerRoot, out);
  assert.equal(b.status, 0, `build with ${compilerRoot}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `run with ${compilerRoot}: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `no counter line from ${compilerRoot}: ${r.stderr}`);
  return { out: r.stdout.trim(), blocks: Number(m[1]) };
};

const MEMBER = "const VEC_DENY = new Set(['Try', 'Closure', 'AtomicBlock', 'UnsafeBlock', 'Old', 'Pre']);";
const MEMBER_EDITED = "const VEC_DENY = new Set(['Closure', 'AtomicBlock', 'UnsafeBlock', 'Old', 'Pre']);";

const variant = () => {
  const d = dir();
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  const src = readFileSync(p, 'utf8');
  assert.equal(src.split(MEMBER).length - 1, 1, 'the VEC_DENY line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
  rmSync(p);
  writeFileSync(p, src.split(MEMBER).join(MEMBER_EDITED));
  const edited = readFileSync(p, 'utf8');
  assert.equal(edited.split(MEMBER).length - 1, 0, 'the variant still contains the unedited VEC_DENY line, so a reading from it would be a reading of the unedited compiler');
  writeFileSync(p, `const BROKEN = ;\n${edited}`);
  const broken = build(d, join(dir(), 'broken'));
  writeFileSync(p, edited);
  assert.notEqual(broken.status, 0, 'a syntax error injected into the variant did not stop the build, so the variant is not the compiler being used and this control cannot be trusted');
  return d;
};

test('a Try in the body keeps the Vec block live, and it is VEC_DENY that keeps it', () => {
  const so = counter();
  const real = measure(root, so);
  assert.equal(real.out, 'done 4000', 'the fixture must run to the end: a try inside the loop must not change what the program prints');
  const control = measure(variant(), so);
  assert.equal(control.out, 'done 4000', 'the variant must print the same value - lifting a deny frees more, and if it also changed the value the deny was protecting correctness and this test would be measuring the wrong thing');
  assert.ok(control.blocks < real.blocks,
    `with 'Try' deleted from VEC_DENY the same fixture must retain FEWER blocks (the refusal is lifted, so the block is freed); it read ${control.blocks} against ${real.blocks}, so the refusal is no longer what is holding the block and this test has nothing left to guard`);
});
