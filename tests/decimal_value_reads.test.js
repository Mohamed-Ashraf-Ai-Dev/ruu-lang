// DECIMAL_VALUE_READS IS WHAT LETS A DECIMAL LOCAL BE READ AND STILL FREED.
//
// The decimal free at :11217 fires on a local bound to a native in DECIMAL_BLOCK_NATIVES, but only if
// the reads-only proof accepts every use of that local. A use like `decimal_scale(d)` is a READ: the
// native hands back a number and cannot carry the block out of the frame. llvm.js:3398 lists the
// natives that may be treated that way, and the proof at :4504 consults it. Without the membership the
// proof refuses, the free never fires, and the block stays live - the comment at :4500 records that
// configuration as 3.00 blocks / 96.00 B a pass; this test measures the member's own contribution with
// the free branch present.
//
// THE WITNESS IS A DIFFERENCE BETWEEN TWO COMPILERS, and the control is proved live before it is
// measured: the variant must contain the edited set line, and a syntax error injected into the same
// file must stop the build. Measured on f454d766: shipped compiler 2 blocks / 4,112 B at 2,000 passes
// (flat against n=0), variant with 'math::decimal_scale' deleted 2,002 blocks / 68,112 B - the member
// is worth 1.00 block / 32.00 B a pass, which is the size of a decimal block.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/decimal_value_reads/scale_read.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-decval-')); dirs.push(d); return d; };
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

const MEMBER = "  'math::decimal_scale', 'math::sign_decimal',";
const MEMBER_EDITED = "  'math::sign_decimal',";

const variant = () => {
  const d = dir();
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  const src = readFileSync(p, 'utf8');
  assert.equal(src.split(MEMBER).length - 1, 1, 'the DECIMAL_VALUE_READS line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
  rmSync(p);
  writeFileSync(p, src.split(MEMBER).join(MEMBER_EDITED));
  const edited = readFileSync(p, 'utf8');
  assert.equal(edited.split(MEMBER).length - 1, 0, 'the variant still contains the unedited member line, so a reading from it would be a reading of the unedited compiler');
  writeFileSync(p, `const BROKEN = ;\n${edited}`);
  const broken = build(d, join(dir(), 'broken'));
  writeFileSync(p, edited);
  assert.notEqual(broken.status, 0, 'a syntax error injected into the variant did not stop the build, so the variant is not the compiler being used and this control cannot be trusted');
  return d;
};

test('a decimal local read through decimal_scale is still freed, because the native is in DECIMAL_VALUE_READS', () => {
  const so = counter();
  const real = measure(root, so);
  assert.equal(real.out, 'done 4000', 'scale 2 over 2,000 passes; a wrong free here would corrupt the block, not only the count');
  const control = measure(variant(), so);
  assert.equal(control.out, 'done 4000', 'the variant must also run to the end - this member decides a free, and a leak is not a value change');
  assert.ok(control.blocks > real.blocks,
    `with 'math::decimal_scale' deleted from DECIMAL_VALUE_READS the same fixture must retain MORE blocks; it read ${control.blocks} against ${real.blocks}, so the member is no longer load-bearing and this test has nothing left to guard`);
});
