// FRESH_BYTES_NATIVES DECIDES WHETHER A bytes BLOCK IS FREED, AND NOTHING ASSERTED IT.
//
// llvm.js:4940 lists the runtime natives whose every return path builds a new bin block. At :14621
// that membership is what marks the call's result fresh, and a fresh result bound to a `let` is freed
// at scope end. The table's own comment names the asymmetry the test has to respect: "an unmarked
// fresh native leaks, a wrongly marked one is freed twice" - so removing a member moves a leak, and
// adding a wrong one corrupts memory.
//
// THE WITNESS IS A DIFFERENCE BETWEEN TWO COMPILERS. Measured on this tree with binary::from_utf8 in
// a loop: the shipped compiler retains 2 blocks / 4,112 B at 2,000 passes (flat against n=0), and a
// compiler with 'ruu_std_bin_from_utf8' deleted from the set retains 2,002 blocks / 32,112 B - the
// member is worth 1.00 block / 14.00 B a pass. An absolute count would pin this test to every other
// leak in the tree, so it asserts the difference and the printed value in both arms.
//
// THE CONTROL IS PROVED LIVE BEFORE ANY MEASUREMENT IS TAKEN: the variant must contain the edited set
// and must fail to build when a syntax error is injected into the same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/fresh_bytes_natives/from_utf8_let.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-freshbytes-')); dirs.push(d); return d; };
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

// One member, removed by its exact line, asserted present exactly once so the control cannot silently
// edit nothing.
const MEMBER_LINE = "  'ruu_std_bin_from_utf8',\n";

const variant = () => {
  const d = dir();
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  const src = readFileSync(p, 'utf8');
  assert.equal(src.split(MEMBER_LINE).length - 1, 1, 'the FRESH_BYTES_NATIVES member line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
  rmSync(p);
  writeFileSync(p, src.split(MEMBER_LINE).join(''));
  const edited = readFileSync(p, 'utf8');
  assert.equal(edited.split(MEMBER_LINE).length - 1, 0, 'the variant still contains the member line, so a reading from it would be a reading of the unedited compiler');
  // Liveness: a syntax error in the same file must stop the build, or the variant is not what runs.
  writeFileSync(p, `const BROKEN = ;\n${edited}`);
  const broken = build(d, join(dir(), 'broken'));
  writeFileSync(p, edited);
  assert.notEqual(broken.status, 0, 'a syntax error injected into the variant did not stop the build, so the variant is not the compiler being used and this control cannot be trusted');
  return d;
};

test('a bytes block from binary::from_utf8 is freed because the native is in FRESH_BYTES_NATIVES', () => {
  const so = counter();
  const real = measure(root, so);
  assert.equal(real.out, 'done 10000', 'five bytes a pass for 2,000 passes; a wrong free here would corrupt the length, not only the count');
  const control = measure(variant(), so);
  assert.equal(control.out, 'done 10000', 'the variant must also run to the end - this member decides a free, and a leak is not a value change');
  assert.ok(control.blocks > real.blocks,
    `with 'ruu_std_bin_from_utf8' deleted from FRESH_BYTES_NATIVES the same fixture must retain MORE blocks; it read ${control.blocks} against ${real.blocks}, so the member is no longer load-bearing and this test has nothing left to guard`);
});
