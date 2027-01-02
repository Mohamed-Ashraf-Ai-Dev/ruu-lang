// TAG_PREDICATES IS WHAT LETS A RESULT LOCAL BE TESTED AND STILL FREED.
//
// core::is_ok, is_err and is_none read one slot of a value and hand back a bool: they cannot keep the
// block and cannot hand a pointer out of it, so a local whose only use is one of them is still the
// block's owner at the end of the block. llvm.js:4469 lists the three, :4512 consults it, and the set
// is deliberately three names - anything that returns a pointer INTO the value (error_code,
// error_message, unwrap_or) is not there, because freeing the wrapper under that pointer is the
// corruption direction.
//
// THE WITNESS IS A DIFFERENCE BETWEEN TWO COMPILERS. Measured on f454d766 with `let r = core::ok(1); if
// core::is_ok(r)` in a loop: the shipped compiler retains 2 blocks / 4,112 B at 2,000 passes (flat
// against n=0), and a compiler with 'core::is_ok' deleted from the set retains 2,002 blocks / 36,112 B -
// the member is worth 1.00 block / 16.00 B a pass, the size of a Result wrapper. The control is proved
// live before it is measured: the variant must contain the edited line and must fail to build when a
// syntax error is injected into the same file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/tag_predicates/tag_predicate.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-tagpred-')); dirs.push(d); return d; };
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

const MEMBER = "const TAG_PREDICATES = new Set(['core::is_ok', 'core::is_err', 'core::is_none']);";
const MEMBER_EDITED = "const TAG_PREDICATES = new Set(['core::is_err', 'core::is_none']);";

const variant = () => {
  const d = dir();
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  const src = readFileSync(p, 'utf8');
  assert.equal(src.split(MEMBER).length - 1, 1, 'the TAG_PREDICATES line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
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

test('a Result local tested with core::is_ok is still freed, because the predicate is in TAG_PREDICATES', () => {
  const so = counter();
  const real = measure(root, so);
  assert.equal(real.out, 'done 2000', 'one ok a pass for 2,000 passes; a wrong free here would corrupt the wrapper, not only the count');
  const control = measure(variant(), so);
  assert.equal(control.out, 'done 2000', 'the variant must also run to the end - this member decides a free, and a leak is not a value change');
  assert.ok(control.blocks > real.blocks,
    `with 'core::is_ok' deleted from TAG_PREDICATES the same fixture must retain MORE blocks; it read ${control.blocks} against ${real.blocks}, so the member is no longer load-bearing and this test has nothing left to guard`);
});
