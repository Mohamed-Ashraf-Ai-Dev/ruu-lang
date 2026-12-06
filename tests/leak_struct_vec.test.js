// A rule is only tested by an input that fails without it. Every analysis branch below has at least
// one program whose ONLY possible pass is through that branch - the branch never running and the
// branch running and declining look identical from the outside, which is how a one-line bug (a proof
// called without `g`, so its borrow branch could not run at all) survived a green suite.
//
// A struct that holds a Vec, returned from a call or handed to a callee, must be freed with its Vec
// when the caller provably owns it, and must NOT be freed when anything else could still hold the
// Vec. Both directions are measured on the native backend with tools/leak/mtrack_live.c: each
// program in tests/leak-minimal runs at 100 and 400 iterations, and the live blocks and bytes at
// exit are compared. A freed shape is equal at both sizes. The negative programs must print the
// right answer under MALLOC_PERTURB_ (a freed block is overwritten, so a use after free shows up).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const cc = (() => { try { execFileSync('cc', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = !zig || !cc || process.platform !== 'linux' ? { skip: 'needs zig, cc and linux (LD_PRELOAD)' } : {};
const dir = mkdtempSync(join(tmpdir(), 'ruu-leak-sv-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const mod = join(root, 'examples', 'demo', 'kitweb');
let tracker = null;
function trackerSo() {
  if (!tracker) {
    tracker = join(dir, 'mtrack_live.so');
    execFileSync('cc', ['-shared', '-fPIC', '-O2', '-o', tracker, join(root, 'tools', 'leak', 'mtrack_live.c'), '-ldl']);
  }
  return tracker;
}
// Build tests/leak-minimal/<name>.ruu with its loop count set to n, run it under the tracker.
function live(name, n) {
  const src = readFileSync(join(root, 'tests', 'leak-minimal', `${name}.ruu`), 'utf8');
  assert.ok(/i < 100 /.test(src), `${name} has the loop bound the test rewrites`);
  const f = join(dir, `${name}_${n}.ruu`);
  writeFileSync(f, src.replace('i < 100 ', `i < ${n} `));
  const out = join(dir, `o_${name}_${n}`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', f, '-o', out, '--backend=llvm', `--module-root=${mod}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', cwd: out, env: { ...process.env, LD_PRELOAD: trackerSo(), MALLOC_PERTURB_: '165', GFX_DIR: '.' } });
  assert.equal(r.status, 0, `${name} ran: ${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, 'tracker printed a total');
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
}

for (const name of ['returned_struct_vec', 'new_canvas_loop', 'iter_struct_vec_flat', 'iter_struct_vec_lent_read', 'field_read_into_literal_clones']) {
  test(`${name}: live blocks and bytes do not grow with the iteration count`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100), b = live(name, 400);
    assert.equal(b.blocks, a.blocks, `${name} holds ${b.blocks - a.blocks} more blocks after 300 more iterations`);
    assert.equal(b.bytes, a.bytes, `${name} holds ${b.bytes - a.bytes} more bytes after 300 more iterations`);
  });
}

test('a canvas borrowed into kitdraw::draw is freed (the borrow proof reads through the recursion)', { ...skip, timeout: 300000 }, () => {
  const a = live('canvas_through_kitdraw', 100), b = live('canvas_through_kitdraw', 400);
  // The program's own kit Box leaks a little per pass; a 100x100 canvas is 40,000+ B, so anything
  // under 2,000 B per iteration means the canvas itself was freed.
  assert.ok((b.bytes - a.bytes) / 300 < 2000, `${(b.bytes - a.bytes) / 300} B per iteration`);
});

// The other direction. The Vec reaches the struct, or escapes it, by a path the caller does not own.
const NEG = [
  ['struct_wraps_param_vec', '100200 2 2', 'the Vec came in as a parameter, so the callee owns it'],
  ['borrow_stashes_field_NEG1', '500 7000 1000', 'a borrowed callee copies the field into another struct that outlives the call'],
  ['borrow_pushes_field_NEG2', '500 700000 100', 'a borrowed callee pushes the field into a Vec that outlives the call'],
  // Vec of flat structs: an element block is shared, so the Vec must not free it.
  ['NEG3_elem_copied_out', '500 199 1 0', 'an element is stored into a struct that outlives the Vec'],
  ['NEG4_elem_pushed_elsewhere', '500 0 0 14950', 'an element is pushed into another Vec that outlives it'],
  ['NEG5_lent_to_storing_callee', '500 199 1 0', 'the Vec is lent to a callee that stores an element'],
  ['field_read_from_borrowed_source_kept', '800 3 3 5', 'a Vec read from a borrowed struct into a literal is a copy; the source must stay intact'],
  ['field_read_then_mutated_copy', '400 3 3', 'the copy is mutated; the source Vec must not change'],
  ['NEG6_builder_aliases_elem', '100 199 7 0', 'the builder keeps the element it pushed in a struct it was lent'],
];
for (const [name, expected, why] of NEG) {
  test(`${name}: not freed, right answer under MALLOC_PERTURB_ (${why})`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100);
    assert.equal(a.out, expected, 'the program prints the right answer');
    assert.ok(a.blocks >= 1, 'live count is not negative or empty');
  });
}

// Control: the measurement itself catches a leak. struct_wraps_param_vec leaks by design (the
// callee-owned parameter is not freed), so its live bytes must GROW between 100 and 400 iterations;
// if this fails the equality tests above would pass on a tracker that measures nothing.
test('control: a program that still leaks is seen as leaking by the same measurement', { ...skip, timeout: 300000 }, () => {
  const a = live('struct_wraps_param_vec', 100), b = live('struct_wraps_param_vec', 400);
  assert.ok(b.bytes > a.bytes + 1000000 && b.blocks > a.blocks, `live ${a.blocks}/${a.bytes} -> ${b.blocks}/${b.bytes}`);
});

// Vec<S> where S holds a Vec: every push stores a deep clone, so the element block owns its
// contents and the Vec can be released in full (elements included) through S's own deep free.
// The assertion is on the emitted IR, not on a leak figure: these probe programs leak elsewhere by
// design, so the question is only whether the rule fired at all.
function irOf(name) {
  const src = readFileSync(join(root, 'tests', 'leak-minimal', `${name}.ruu`), 'utf8');
  const f = join(dir, `${name}_ir.ruu`);
  writeFileSync(f, src);
  const out = join(dir, `o_${name}_ir`);
  const b = spawnSync(process.execPath, [join(root, 'bin', 'ruu.js'), 'build', f, '-o', out, '--backend=llvm', `--module-root=${mod}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  return readFileSync(join(out, 'program.ll'), 'utf8');
}
const deepFreeCalls = (t) => (t.match(/call void @ruu_rt_vec_free_deep_fn\(/g) ?? []).length;

for (const [name, out] of [['deep_vec_100', '3800'], ['deep_vec_str_100', '3800']]) {
  test(`${name}: the deep free is emitted and the program prints the right answer`, { ...skip, timeout: 300000 }, () => {
    assert.equal(deepFreeCalls(irOf(name)), 1, 'one deep free call site');
    const a = live(name, 100);
    assert.equal(a.out, out, 'the program prints the right answer under MALLOC_PERTURB_');
  });
}

// The other direction: an element is copied out with `ch[0]`, so the Vec's elements are not the only
// names for those contents and the deep free must not be emitted at all.
test('deep_vec_copyout_neg: an element copied out of the Vec keeps the deep free from being emitted', { ...skip, timeout: 300000 }, () => {
  assert.equal(deepFreeCalls(irOf('deep_vec_copyout_neg')), 0, 'no deep free call site');
  assert.equal(live('deep_vec_copyout_neg', 100).out, '1300', 'the program prints the right answer');
});

// An element lend `&v[i]` to a callee that provably keeps nothing of it: the element block belongs
// to the Vec, so the Vec can still be freed in full. Two negatives: a callee that hands the borrow
// back, and a mut lend.
test('elem_lend_100: an element lent to a callee that keeps nothing lets the Vec be freed', { ...skip, timeout: 300000 }, () => {
  assert.equal((irOf('elem_lend_100').match(/call void @ruu_rt_vec_free_elems\(/g) ?? []).length, 1, 'one element free');
  const a = live('elem_lend_100', 100);
  assert.equal(a.out, '100', 'the program prints the right answer');
  assert.equal(a.blocks, 1, `only the stdio block stays live, got ${a.blocks}`);
});
for (const [name, out] of [['elem_lend_kept_neg', '100'], ['elem_lend_mut_neg', '200']]) {
  test(`${name}: the deny stands, no element free, right answer`, { ...skip, timeout: 300000 }, () => {
    assert.equal((irOf(name).match(/call void @ruu_rt_vec_free_elems\(/g) ?? []).length, 0, 'no element free');
    assert.equal(live(name, 100).out, out, 'the program prints the right answer');
  });
}

// A Vec<string> or Vec<bytes> local bound to a call that builds it: the buffer and the Vec block are
// this frame's, the elements are pointers owned elsewhere, so it is freed shallowly (ruu_rt_vec_free
// frees the buffer and the block and never the elements) at the end of its lexical scope. The scope
// is the conservative version on purpose: a last-use analysis that is wrong is a use-after-free, and a
// binding that dies at the end of its block is provable by reading the block.
// This is the borrow-branch program: the builder fills its Vec through a push-only helper, so the only
// way it can be freed is if the mut lend is checked against pushOnlyParam. With the proof called
// without `g` this test goes red (2 blocks per iteration), which is what it is here for.
test('vecshared_100: a Vec<string> built by a callee is freed at the end of its scope', { ...skip, timeout: 300000 }, () => {
  const a = live('vecshared_100', 100), b = live('vecshared_100', 400);
  assert.equal(a.out, '100', 'the program prints the right answer');
  assert.equal(b.blocks, a.blocks, `live blocks grew ${a.blocks} -> ${b.blocks} over 300 more iterations`);
  assert.equal(b.bytes, a.bytes, `live bytes grew ${a.bytes} -> ${b.bytes} over 300 more iterations`);
});
test('vecshared_early_100: an early return still frees exactly once', { ...skip, timeout: 300000 }, () => {
  const a = live('vecshared_early_100', 100);
  assert.equal(a.out, '100', 'the program prints the right answer under MALLOC_PERTURB_');
  assert.ok(a.blocks <= 2, `nothing left behind, got ${a.blocks} live blocks`);
});
test('vecshared_reassign_neg: a reassigned Vec frees each value once and keeps the right one', { ...skip, timeout: 300000 }, () => {
  const a = live('vecshared_reassign_neg', 100);
  assert.equal(a.out, '100', 'the program prints the right answer under MALLOC_PERTURB_');
  assert.ok(a.blocks <= 2, `no double free and no leftover, got ${a.blocks} live blocks`);
});
for (const [name, why] of [['vecshared_return_neg', 'the Vec leaves the callee through a match arm, so nothing is freed there'], ['vecshared_elemvec_neg', 'a Vec of Vecs is the deep rule shape, not this one']]) {
  test(`${name}: the shallow rule does not fire (${why})`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100);
    assert.equal(a.out, '100', 'the program prints the right answer under MALLOC_PERTURB_');
    assert.ok(a.blocks >= 101, `the buffer is still held, got ${a.blocks} live blocks`);
  });
}

// A fresh bytes temporary handed to a std native that copies it or only reads it (NATIVE_ARG_DEAD)
// is dead the moment the call returns, so the block the argument expression produced is freed right
// after the call. The negatives are the shapes where that would be wrong: an argument bound to a
// local first, an argument whose result ALIASES it (binary::copy returns its argument), and an
// argument handed to a Ruu function rather than a native, where retention cannot be read off a table.
// The two alias shapes must keep printing the right answer under MALLOC_PERTURB_: a free there would
// leave the result pointing at an overwritten block and the length would come back wrong.
test('deadarg_100: a fresh bytes argument to a copying native is freed after the call', { ...skip, timeout: 300000 }, () => {
  const a = live('deadarg_100', 100), b = live('deadarg_100', 400);
  assert.equal(a.out, '100', 'the program prints the right answer');
  assert.equal(b.blocks, a.blocks, `live blocks grew ${a.blocks} -> ${b.blocks} over 300 more iterations`);
  assert.equal(b.bytes, a.bytes, `live bytes grew ${a.bytes} -> ${b.bytes} over 300 more iterations`);
});
test('deadarg_local_neg: binding the temporary to a local first is a different shape', { ...skip, timeout: 300000 }, () => {
  const a = live('deadarg_local_neg', 100), b = live('deadarg_local_neg', 400);
  assert.equal(a.out, '400', 'the program prints the right answer');
  assert.equal(b.blocks, a.blocks, 'the local rule owns this shape, not the argument rule');
});
for (const [name, why] of [['deadarg_alias_neg', 'the native returns the pointer it was given, so the result aliases the argument'], ['deadarg_ruu_callee_neg', 'the callee is a Ruu function that returns its argument, not a native']]) {
  test(`${name}: no free fires (${why})`, { ...skip, timeout: 300000 }, () => {
    const a = live(name, 100);
    assert.equal(a.out, '400', 'the program prints the right answer under MALLOC_PERTURB_');
    assert.ok(a.blocks >= 101, `the argument block is still held, got ${a.blocks} live blocks`);
  });
}

// A Vec created empty by the caller and lent `&mut` to a callee that provably only pushes into it is
// still the caller's, so the block is freed once, elements included, after the return. The callee
// side is proved by walking its body and every callee it hands the parameter to, transitively, and
// failing closed on anything that is not a push/len/is_empty read. Five negatives, one per way the
// parameter could escape: the caller reassigns the Vec, the callee returns it, the callee hands an
// element to a Vec that outlives the call, the callee clears it, and the callee returns an element by
// value (the last is the one that would leave a caller reading a freed element).
test('pushonly_100: a Vec lent &mut to a push-only callee is freed in full', { ...skip, timeout: 300000 }, () => {
  assert.equal((irOf('pushonly_100').match(/call void @ruu_rt_vec_free_elems\(/g) ?? []).length, 1, 'one element free');
  const a = live('pushonly_100', 100), b = live('pushonly_100', 400);
  assert.equal(a.out, '700', 'the program prints the right answer');
  assert.equal(b.blocks, a.blocks, `live blocks grew ${a.blocks} -> ${b.blocks} over 300 more iterations`);
  assert.equal(b.bytes, a.bytes, `live bytes grew ${a.bytes} -> ${b.bytes} over 300 more iterations`);
});
for (const [name, out] of [['pushonly_assign_neg', '700'], ['pushonly_ret_neg', '700'], ['pushonly_sink_neg', '600'], ['pushonly_clear_neg', '700'], ['pushonly_elem_ret_neg', '600']]) {
  test(`${name}: the deny stands, no element free, right answer`, { ...skip, timeout: 300000 }, () => {
    assert.equal((irOf(name).match(/call void @ruu_rt_vec_free_elems\(/g) ?? []).length, 0, 'no element free');
    assert.equal(live(name, 100).out, out, 'the program prints the right answer');
  });
}

// A bytes local whose init and every later assignment build a fresh block owns each one: the block
// being replaced is freed at the assignment. Negatives: a local that is returned, and one stored
// into a struct field, keep the deny.
const bytesFree = (t) => (t.match(/call void @ruu_rt_bytes_free\(/g) ?? []).length;
test('bytes_reassign_100: a bytes local reassigned only with fresh blocks is freed as it goes', { ...skip, timeout: 300000 }, () => {
  assert.equal(bytesFree(irOf('bytes_reassign_100')), 2, 'one free at the assignment, one at the block end');
  const a = live('bytes_reassign_100', 100);
  assert.equal(a.out, '300', 'the program prints the right answer');
  assert.equal(a.blocks, 1, `only the stdio block stays live, got ${a.blocks}`);
});
for (const name of ['bytes_reassign_ret_neg', 'bytes_reassign_field_neg']) {
  test(`${name}: the deny stands, no bytes free, right answer`, { ...skip, timeout: 300000 }, () => {
    assert.equal(bytesFree(irOf(name)), 0, 'no bytes free');
    assert.equal(live(name, 100).out, '300', 'the program prints the right answer');
  });
}

// A struct returned by a call and read for one scalar field: the block was built by the callee from
// its own fresh locals, the scalar is in a register, and no local names the block, so the block and
// its Vec fields are released at the read. Negatives: reading a Vec field (it escapes), and a callee
// whose field comes from a parameter (freshStructReturn refuses it).
const vecFreeCalls = (t) => (t.match(/call void @ruu_rt_vec_free\(ptr/g) ?? []).length;
test('struct_temp_field_100: a temp struct read for one scalar field is freed with its Vec fields', { ...skip, timeout: 300000 }, () => {
  assert.equal(vecFreeCalls(irOf('struct_temp_field_100')), 1, 'one Vec field freed');
  const a = live('struct_temp_field_100', 100);
  assert.equal(a.out, '700', 'the program prints the right answer');
  assert.equal(a.blocks, 1, `only the stdio block stays live, got ${a.blocks}`);
});
for (const [name, out] of [['struct_temp_vecfield_neg', '200'], ['struct_temp_param_neg', '700']]) {
  test(`${name}: the deny stands, no free, right answer`, { ...skip, timeout: 300000 }, () => {
    assert.equal(vecFreeCalls(irOf(name)), 0, 'no Vec free');
    assert.equal(live(name, 100).out, out, 'the program prints the right answer');
  });
}
