// The owned-return rule, string half. A native whose body BUILDS the block hands it to the caller,
// so the caller may release it at the end of the expression that used it. A native that returns its
// own argument, a literal, or a pointer into a value the caller passed in must NOT be freed: that is
// the corruption direction, and a leak is the safe way to be wrong.
//
// The table is tools/leak/owned_returns.mjs, and it is the only place a native may be declared fresh.
// This file is the other half of that promise: it checks that the table covers the string-returning
// natives of THIS tree exactly, that the gate enables only the entries with a body read behind them,
// and that the emitted IR agrees - a fresh native's result is freed, a refused one's is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';
// THE CENSUS COMES FROM THE SAME TABLE THE CHECKER USES, and it did not until 2 Jan: this file
// enumerated std/signatures.js's STD_TYPES (431 names) while compiler/semantic/stdlib.js holds
// STD = { ...CRYPTO, ...extra } (463 names). The 32 names that were in one and not the other are the
// whole crypto module - crypto::to_hex, crypto::sha256, crypto::random_bytes and the rest - so a module
// the coverage test exists to cover was outside its own census, and nothing failed because both lists
// were plausible. Importing the checker's table is what makes the two agree by construction rather than
// by someone noticing.
import { STD_TYPES } from '../std/signatures.js';
import { STD } from '../compiler/semantic/stdlib.js';
import { OWNED_STRING_RETURNS, FRESH_RESULT_RETURNS } from '../tools/leak/owned_returns.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ruu-ownedret-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

const isString = (t) => !!t && t.k === 'prim' && t.name === 'string';
const stringNatives = Object.entries(STD).filter(([, s]) => isString(s.ret)).map(([n]) => n);
// The table is shared with the branch that built it, which also has string::new as a native. This
// tree lowers string::new in the compiler, so that entry is inert here. Naming it - and asserting it
// is the only one - is what makes a real drift between the two trees loud instead of silent.
const INERT_HERE = ['string::new'];
// THE ONE NAME THE WIDER CENSUS EXPOSED, NAMED RATHER THAN LEFT TO FAIL THE RUN. Until 2 Jan this test
// counted 431 names from std/signatures.js's STD_TYPES while the checker holds 463 in
// compiler/semantic/stdlib.js's STD, so the whole crypto module sat outside the census - and the moment
// the census came from the checker's own table, crypto::to_hex was the one string-returning native in it
// that tools/leak/owned_returns.mjs does not cover. crypto::to_hex builds a new string from a bytes
// block, so the caller owns the result and the table has no row for it: that is a finding for the lane
// that owns the table, not something this test may fix by adding an entry it cannot justify. It is
// named here, the assertion below holds the list to exactly this, and a second name appearing is a red.
const UNOWNED_HERE = ['crypto::to_hex'];

// The allocation counter, not peak RSS. A peak is a high-water mark: it moves by a megabyte for a
// program whose outstanding memory is 4 KB, because the allocator keeps freed chunks in its bins.
// That is what this test used to assert on, and it read 1668 kB on one machine and 2788 kB on
// another for a tree that leaks nothing - measured with this counter at 1 block / 4,096 B at exit.
const shim = () => {
  const so = join(dir, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(process.cwd(), 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the allocation counter must build: ${r.stdout}${r.stderr}`);
  return so;
};
// Blocks outstanding at exit, from the counter's own line.
const liveBlocks = (out, so) => {
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `the counter printed no exit line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout };
};

const build = (src, name) => {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return out;
};
// The register a call to `sym` defines, and whether the IR frees that exact register. Reading the IR
// rather than the run is deliberate: freeing a block somebody else still owns often does not crash,
// because the allocator hands the same bytes back and the program prints the right thing anyway.
const freedAfterCall = (out, sym) => {
  const ll = readFileSync(join(out, 'program.ll'), 'utf8');
  const call = new RegExp(`(%t\\d+) = call ptr @${sym}\\(`);
  const m = call.exec(ll);
  assert.ok(m, `the IR calls ${sym}`);
  return new RegExp(`call void @ruu_rt_free\\(ptr ${m[1]}\\)`).test(ll);
};

const LOOP = (expr, prelude = '') => `fn main() {
  ${prelude}
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 200000 {
    let t = ${expr};
    acc = acc + (len(t) as int64);
    i += 1;
  }
  print("acc " + to_string(acc));
}`;

test('the table covers this tree and the gate enables only a body read', (t) => {
  const missing = stringNatives.filter((n) => !OWNED_STRING_RETURNS.has(n));
  const extra = [...OWNED_STRING_RETURNS.keys()].filter((n) => !stringNatives.includes(n));
  assert.deepEqual(missing, [...UNOWNED_HERE].sort(), `string-returning natives missing from tools/leak/owned_returns.mjs: ${missing.join(', ')} - beyond the named gap(s) this test carries`);
  assert.deepEqual(extra.sort(), [...INERT_HERE].sort(), 'an entry that is not a string native here, beyond the documented one');
  const enabled = [];
  const refused = [];
  for (const [n, e] of OWNED_STRING_RETURNS) {
    if (!stringNatives.includes(n)) continue;
    assert.ok(e.why, `${n} carries no reason`);
    if (e.kind === 'fresh' && e.verified === 'body-read') enabled.push(n);
    else refused.push(`${n} (${e.kind}, verified: ${e.verified ?? 'none'}) - ${e.why}`);
  }
  // 48 string-returning natives in this tree: 40 fresh by body read, 4 fresh by return expression
  // only, 1 static, 3 borrowed. The table's 45th fresh entry is string::new, inert here. On the
  // branch the table came from string::new is a native too, which is the 37/8 split quoted there.
  // The 36th is mz::name, added with the zip bind: every path in its body ends in dup_range, which
  // is a copy of a name out of the archive's own buffer - the buffer belongs to the reader handle,
  // so the copy is the only thing a caller may hold.
  assert.equal(enabled.length, 40, `the gate enables ${enabled.length} natives, not 40`);
  // Printed so the refusal list is in the tree's own output and not only in a report.
  console.log(`enabled (fresh, body read): ${enabled.length}`);
  console.log(`refused (${refused.length}):`);
  for (const r of refused) console.log(`  ${r}`);
  assert.equal(refused.length, 8, 'the refused set changed: say why in the table, not here');
});

test('llvm: a fresh native result is freed at the end of the expression', async (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  const ctl = build(LOOP('"a" + u', 'let u = "bcbc";'), 'ctl');
  const full = build(LOOP('"a" + string::repeat("bc", 2)'), 'full');
  assert.ok(freedAfterCall(full, 'ruu_std_str_repeat'), 'the repeat result must be freed after the concat');
  // The IR says the block is freed; the counter says nothing is outstanding at exit. Both, because
  // freeing a register that is not the block, or freeing it and keeping another, reads the same in
  // the IR and differently here.
  const so = shim();
  const c = liveBlocks(ctl, so), f = liveBlocks(full, so);
  // A program that never ran its loop would read 1 block on both sides and pass the equality below,
  // so the work itself is asserted first: 200,000 iterations of a 5-byte result.
  assert.equal(c.out, 'acc 1000000\n', 'the control loop must actually run');
  assert.equal(f.out, 'acc 1000000\n', 'the fresh-native loop must actually run');
  assert.equal(f.blocks, c.blocks, `the full loop leaves ${f.blocks} blocks outstanding at exit, the control ${c.blocks}`);
  assert.equal(f.bytes, c.bytes, `the full loop leaves ${f.bytes} B outstanding at exit, the control ${c.bytes} B`);
  // The control that matters: the counter must catch a program that leaks a block per iteration.
  // tests/leak-struct-fields/keep_return.ruu is a named residual at one block per iteration, so if
  // this assertion ever stops seeing it, the counter is blind and the assertion above means nothing.
  const leaker = build(readFileSync(join(process.cwd(), 'tests/leak-struct-fields/keep_return.ruu'), 'utf8'), 'leaker');
  const l = liveBlocks(leaker, so);
  assert.ok(l.blocks > 1000, `the counter must catch a program that leaks one block per iteration; it read ${l.blocks} blocks`);
});

test('llvm: a native refused by the table is never freed, and its value survives', (t) => {
  const a = getBackend('llvm').available();
  if (!a.ok) { t.skip(a.reason); return; }
  // time::format_iso is fresh by its return expression and NOT by its body: refused until the body
  // is read. This is the entry a reader is most likely to enable to make a number go down.
  const iso = build(LOOP('"a" + time::format_iso(time::now_millis())'), 'iso');
  assert.equal(freedAfterCall(iso, 'ruu_std_time_format_iso'), false, 'a return-expression-only native must not be freed');
  // core::type_name returns a literal and reflect::variant_name a tag inside the enum value: freeing
  // either corrupts memory the value owns, so the check is the printed value, not just the IR.
  const borrowed = build(`enum E { A, B }
fn main() {
  let e = E::B;
  print("x" + core::type_name(e) + reflect::variant_name(e));
}`, 'borrowed');
  const r = spawnSync(join(borrowed, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), 'xenum:EB');
});

// The second table: natives that return a Result they BUILT. A row here lets the caller free the
// wrapper (as soon as `?` has read the payload) and take the payload as its own, so a row with no
// evidence is a claim about who owns two blocks. Two checks: every row says how it was established,
// and every row names a native this tree actually has and whose declared return is a Result - a row
// for a name that does not exist would never fire and would read as coverage.
test('the fresh-Result table covers a real native and carries its evidence', () => {
  const isResult = (t) => !!t && t.k === 'named' && /^Result</.test(String(t.name ?? ''));
  const resultNatives = Object.entries(STD).filter(([, s]) => isResult(s.ret)).map(([n]) => n);
  // A POLYMORPHIC BUILTIN IS STILL A NATIVE. STD_TYPES lists the natives whose signature is fixed;
  // core::ok takes any type, so it is lowered by name in the backend (CORE_LOWERED) and never
  // appears there. The coverage rule is widened to that set rather than to the name, so a typo in
  // the table still fails: the name has to be one this tree actually lowers.
  const llvmSrc = readFileSync(new URL('../compiler/backend/llvm.js', import.meta.url), 'utf8');
  const coreLowered = new Set((/const CORE_LOWERED = new Set\(\[([^\]]*)\]/.exec(llvmSrc)?.[1] ?? '')
    .split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean));
  for (const [n, row] of FRESH_RESULT_RETURNS) {
    assert.ok(resultNatives.includes(n) || coreLowered.has(n), `${n} is not a native that returns a Result in this tree (${resultNatives.join(', ')}) nor one the backend lowers by name`);
    assert.ok(row.evidence, `${n} carries no evidence`);
    assert.ok(row.why, `${n} carries no reason`);
  }
  // The count is asserted so a row added without this test changing is a failure rather than a
  // silent widening of what the compiler may free.
  // 2 since core::ok joined it: the row is a body read of std_res, and it moved the census's
  // `3 noDecl core::ok @freshStructReturn/ret` to zero on the same 20 programs. A third row has to
  // come through this line and say why, which is the point of pinning the count.
  assert.equal(FRESH_RESULT_RETURNS.size, 2, `the fresh-Result table has ${FRESH_RESULT_RETURNS.size} rows, not 2 - say why in the table, not here`);
  console.log(`fresh-Result rows: ${[...FRESH_RESULT_RETURNS.keys()].join(', ')} of ${resultNatives.length} Result-returning natives`);
});
