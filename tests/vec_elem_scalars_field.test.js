// VEC_ELEM_SCALARS DECIDES A FREE, AND ON THE FIELD-STORE SHAPE IT IS THE ONLY THING THAT DOES.
//
// llvm.js:291 lists the element types a Vec may hold inline. Two sites consult it, and only one of
// them is load-bearing for a program a person writes: the field-store plan at :472, which frees the
// block a `w.pairs = np` store put into a struct field. The LOCAL shape does not consult it at all -
// measured: with 'int64' deleted from the set, `var v: Vec<int64> = Vec::new(); v.push(i);` in a loop
// reads the same live count (2 blocks / 4,112 B) as the unedited tree, because isScalarVecAliasRead
// and the generic Vec release get there first.
//
// SO THE WITNESS HERE IS A DIFFERENCE BETWEEN TWO COMPILERS, not an absolute block count. An absolute
// count would pin this test to every other leak in the tree - the same fixture reads 3 blocks a pass
// on main and fewer after the field row lands - and a test that has to be edited every time an
// unrelated leak is fixed is a test nobody trusts. What this asserts instead is that the member is
// LOAD-BEARING: the same fixture, compiled by a compiler with 'int64' deleted from the set, must
// retain more blocks than the compiler this tree ships. If that difference goes to zero, the member
// stopped deciding anything and this test says so.
//
// THE CONTROL IS PROVED LIVE before it is believed: the variant's llvm.js must actually contain the
// edited set line, and it must fail to build when a syntax error is injected. A null result from an
// instrument that was never shown to be live is indistinguishable from a working instrument on a
// clean subject - three probes today were wrong for exactly that reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(root, 'tests/fixtures/vec_elem_scalars_field/field_store.ruu');
const dirs = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-vecscalar-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const counter = () => {
  const so = join(dir(), 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};

const build = (compilerRoot, out) => {
  const b = spawnSync(process.execPath, [join(compilerRoot, 'bin/ruu.js'), 'build', FIX, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  return b;
};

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

// The set line, exactly as it is written at llvm.js:291, with 'int64' removed. The assertion that it
// is present exactly once is what keeps this control from silently editing nothing.
const SET_LINE = "const VEC_ELEM_SCALARS = new Set(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'bool']);";
const SET_LINE_NO_INT64 = "const VEC_ELEM_SCALARS = new Set(['int8', 'int16', 'int32', 'uint8', 'uint16', 'uint32', 'uint64', 'float32', 'float64', 'bool']);";

const variant = () => {
  const d = dir();
  // Hardlinked: a copy is tens of MB and the only file edited is the one replaced below, removed
  // first so the write never goes through the link.
  for (const sub of readdirSync(root)) {
    if (sub === '.git' || sub === 'tests' || sub === 'node_modules' || sub === 'examples') continue;
    execFileSync('cp', ['-al', join(root, sub), join(d, sub)]);
  }
  const p = join(d, 'compiler/backend/llvm.js');
  let out = readFileSync(p, 'utf8');
  assert.equal(out.split(SET_LINE).length - 1, 1, 'the VEC_ELEM_SCALARS line moved or changed shape, so this control no longer edits it - rewrite it against the new line');
  out = out.split(SET_LINE).join(SET_LINE_NO_INT64);
  rmSync(p);
  writeFileSync(p, out);
  // PROVE THE VARIANT IS LIVE before any measurement is taken from it: the edited line must be there,
  // and a deliberately broken copy of the same file must fail to load.
  assert.equal(readFileSync(p, 'utf8').split(SET_LINE_NO_INT64).length - 1, 1, 'the variant does not contain the edited set line, so a reading from it would be a reading of the unedited compiler');
  const probe = join(d, 'compiler/backend/llvm.js');
  const good = readFileSync(probe, 'utf8');
  writeFileSync(probe, `const BROKEN = ;\n${good}`);
  const broken = build(d, join(dir(), 'broken'));
  writeFileSync(probe, good);
  assert.notEqual(broken.status, 0, 'a syntax error injected into the variant did not stop the build, so the variant is not the compiler being used and this control cannot be trusted');
  return d;
};

test('the field-store free depends on int64 being in VEC_ELEM_SCALARS', () => {
  const so = counter();
  const real = measure(root, so);
  assert.equal(real.out, 'done 2000', 'the fixture must run to the end; a wrong free here would corrupt the value, not only the count');
  const v = variant();
  const control = measure(v, so);
  assert.equal(control.out, 'done 2000', 'the variant must also run to the end - this member decides a free, and a leak is not a value change');
  assert.ok(control.blocks > real.blocks,
    `with 'int64' deleted from VEC_ELEM_SCALARS the same fixture must retain MORE blocks (the store stops being freed); it read ${control.blocks} against ${real.blocks}, so the member is no longer load-bearing on the field-store shape and this test has nothing left to guard`);
});
