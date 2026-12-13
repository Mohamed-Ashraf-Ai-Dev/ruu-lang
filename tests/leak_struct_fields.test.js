// A struct field built by the callee: what the block costs per iteration, and which path the field
// took. The fixtures live in tests/leak-struct-fields/ and the record with the rules and the
// residuals is that directory's README.md.
//
// Why these numbers and not "zero": a string literal is a pointer into the program's own data
// (`@.str`), so a string field owns no block and this backend must never free one. str_path and
// share therefore stay at a non-zero block count and that is the correct answer, not a missed case:
// str_path's value is a concat the compiler folds to a static string, and share's value is a
// parameter that the caller also owns. Freeing either would be a free of read-only data or a double
// free. Do not "fix" those two rows by freeing them.
//
// str_path and share were re-pinned again on 13 Dec, from 3.00 / 52.00 to 1.00 / 24.00, when the
// copy the clone made started being freed where the binding dies. The 3.00 was counting that copy
// (the clone block and the duplicated field), which was a leak the moment the clone began
// duplicating instead of sharing; 24 B is the callee's own S block, which is the residual the
// paragraph below names - handing the callee's block over instead of duplicating it is still open.
//
// They were re-pinned on 13 Dec from 2.00 blocks / 48.00 B to 3.00 / 52.00, and keep_return_str from
// 2.00 / 48.00 to 3.00 / 67.00, because the old number was measuring a SHARED block: the clone of a
// struct copied a string field's pointer, so two owners had one block. The clone now duplicates it,
// which is what correctness requires; the extra block is that copy, and the way to get the number
// back down is to prove the callee's block can be handed over instead of duplicated. nest moved from 1 block of 8 B to 0 on purpose:
// the recursion into the nested field used to return an empty sub-list because the literal that
// built the inner struct was a move type and the copy-type test alone let the consumer clone it;
// the ownership mark in compiler/ir/takes.js covers move-type literals too, so the block is freed
// and the pin says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-struct-fields');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// This file is the only regression guard for the struct-field free, so a missing toolchain is a
// failure here and not a skip: a skipped test exits 0, and a green suite with the guard absent is
// exactly the failure this file exists to prevent. The message names what the tool is for, so a red
// run is not mistaken for a flaky environment.
function requireToolchain() {
  assert.ok(zigOk, 'zig is missing: this test is the only regression guard for the struct-field free and must not be skipped silently');
  assert.ok(have('cc'), 'a C compiler is missing (the allocation counter is built from tools/leak/mtrack_live.c): this test is the only regression guard for the struct-field free and must not be skipped silently');
}

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-struct-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function shim() {
  const d = tempDir();
  const so = join(d, 'mtrack_live.so');
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
}

// One build, one run: the live blocks and requested bytes at exit.
function build(name, iterations, so) {
  const src = readFileSync(join(fixtures, `${name}.ruu`), 'utf8');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, src.replace('i < 2000', `i < ${iterations}`));
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  assert.equal(r.status, 0, `${name} crashed: ${r.stdout}${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
  assert.ok(m, `${name}: no counter line: ${r.stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
}

function perIteration(name, so) {
  const a = build(name, 2000, so), b = build(name, 4000, so);
  return { blocks: (b.blocks - a.blocks) / 2000, bytes: (b.bytes - a.bytes) / 2000 };
}

test('a struct field built by the callee costs what the record says per iteration', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const expected = {
    scalars: { blocks: 0, bytes: 0 },   // control: two int32 fields
    str_lit: { blocks: 0, bytes: 0 },   // a literal is read-only data; nothing to free, block freed
    vec_path: { blocks: 0, bytes: 0 },  // a Vec the callee bound once to Vec::new()
    nest: { blocks: 0, bytes: 0 },      // the inner struct's own block: freed once a move-type literal is owned
    // Re-pinned 13 Dec at 3 blocks: the previous 2.00 was recording a SHARED block, not a cost. The
    // clone of a struct with a string field copied the pointer, so two owners had one block and the
    // number was measuring that defect. The extra block is the copy the clone now makes, which is what
    // correctness requires here; the way to get the number back down is to prove the callee's block can
    // be handed over instead of duplicated, not to restore the sharing.
    // Moved 13 Dec 2026 by `241c3e07` (replayed by the repo lane, so the sha there will differ).
    // 1.00 / 24.00 since the copy the clone makes is released with the binding: the 24 B left is
    // the callee's own S block, still leaked because the caller took a copy instead of the block.
    str_path: { blocks: 1, bytes: 24 }, // a concat folded to a static string; the clone copies it
    // Re-pinned 13 Dec at 3 blocks for the same reason as str_path: the clone copied the string field
    // it took from the caller instead of duplicating it, so 2.00 was measuring a shared block.
    // Moved 13 Dec 2026 by `241c3e07`, same reason as str_path.
    // 1.00 / 24.00 for the same reason as str_path. The double free this fixture guards against
    // does not happen: the copy is freed, the caller's buffer is not.
    share: { blocks: 1, bytes: 24 },    // no rule: the field takes a parameter the caller owns
    // A string local whose own value is a fresh temporary and whose loop appends to it: the init
    // block is the local's, nobody else has seen it, and the first append copies it into the cell's
    // buffer, so the init block is freed there. One block per iteration is left, which is the append
    // buffer this record documents at 32 B and does not yet own.
    append_init: { blocks: 0, bytes: 0 },
    // The append cell is re-pointed at a fresh value between appends with no read in between, so the
    // cell still holds the buffer its previous append built and nothing else can reach it: the cell
    // frees it where the copy is decided. append_init used to keep 32 B because its loop reads the
    // local and a read handed the buffer out; now that `len` is classified as a read that keeps
    // nothing, the cell keeps its record there too and frees at the binding's end, so that row is 0
    // as well. A read that binds or passes the value on still clears the record and still leaks.
    append_cell: { blocks: 0, bytes: 0 },
    // A closure built and dropped inside a loop owns its capture cell: the cell is the closure's
    // storage (the captured local is heap-promoted for exactly that), so dropping the closure frees
    // it even when the local is assigned after the closure was built - an assignment changes what
    // the cell holds, not who owns the cell. What the cell holds is the record's job, and the cell
    // carries one at offset 8: the fresh init is taken at the binding and the append reuses it, so
    // the block that is left is the append's own buffer, and it stays because this fixture's closure
    // hands the string out - `return s` inside the body is a retaining read that clears the record,
    // and freeing the buffer anyway would leave the caller holding freed bytes (the shape is pinned
    // as a crash test in tests/closure_capture.test.js). 6 B and not 4: the take sets cap to len+1
    // and the first append doubles it, so the buffer is 6 B for "12x".
    closure_cell: { blocks: 1, bytes: 6 },
    // The same cell with a body that does not hand the string out: `len(s)` is a read that keeps
    // nothing, so the record survives and the drop frees the buffer. This is the row that proves the
    // record is exact rather than "never frees a captured string".
    closure_len: { blocks: 0, bytes: 0 },
    // print copies the bytes into stdout's buffer and keeps no reference to its argument, so a bare
    // local name passed to print is not a retaining read and the cell keeps its record through it.
    // This row used to be 1.00 / 32.00: the same append buffer as append_cell, orphaned by the one
    // call in the loop that did not take the value anywhere.
    print_local: { blocks: 0, bytes: 0 },
    // A Vec<uint32> of 64 elements that main builds itself, moves into a struct literal, reads one
    // scalar field from, and lets go out of scope. This row used to be 2.00 / 536.00 as a recorded
    // leak (the 24 B Vec header plus the 512 B payload): the literal builder refused every Vec field
    // whose value was a path, while the same struct taken through a call was freed by
    // ownedStructFieldFreesFromType. It is 0.00 now that the builder asks the same question.
    vec_owned_local: { blocks: 0, bytes: 0 },
    // The caller-built Vec handed to a callee that returns its parameter. The buffer and the header
    // are freed through the call; what is left is one 16 B block per iteration from a single site,
    // which is not the 24 B Vec header and is recorded as its own open residual rather than folded
    // into the Vec story.
    keep_return: { blocks: 1, bytes: 16 },
    // The same call with a string field: no rule frees a string field, so this stays at the
    // documented 2.00 / 48.00. It is here so a change to the string rule has a row that moves.
    // Re-pinned 13 Dec at 3 blocks / 67 B for the same reason as str_path and share: the clone of the
    // returned struct copied the string field's pointer, so 2.00 was measuring a shared block. The
    // extra block is the copy; removing it needs ownership transfer, not the shared pointer back.
    // Moved 13 Dec 2026 by `241c3e07`, same reason as str_path.
    // 2.00 / 48.00 since the clone's copy is released with the binding: the field free and the
    // block free are the copy's, and the caller's own buffer is still the caller's.
    keep_return_str: { blocks: 2, bytes: 48 },
    // A Vec of structs whose element has a nested owned field. The element walk frees the outer Vec's
    // block and not what the element owns, so the row is 4.00 blocks / 112.00 B per element with the
    // element's inner Vec holding two entries, and 3.00 / 48.00 with it empty: the block count
    // follows the element's own buffer, which is how we know the counter sees the element's storage
    // and not a constant. The assertion is equality in both directions on purpose - if this ever
    // reads 0.00 the leak was fixed, and the row has to be replaced with the reason rather than
    // quietly deleted.
    vec_nested_owned: { blocks: 4, bytes: 112 },
    // The same shape with a string field built at runtime: the element's string buffer, which the
    // element walk does not free. Whether the element or the local owns that buffer is the ownership
    // question share.ruu keeps open, so this is a pin and not a target.
    vec_string_field: { blocks: 1, bytes: 32 },
  };
  for (const [name, want] of Object.entries(expected)) {
    const got = perIteration(name, so);
    assert.equal(got.blocks.toFixed(2), want.blocks.toFixed(2), `${name}: blocks per iteration ${got.blocks} want ${want.blocks}`);
    assert.equal(got.bytes.toFixed(2), want.bytes.toFixed(2), `${name}: bytes per iteration ${got.bytes} want ${want.bytes}`);
  }
});

// The numbers above would also be satisfied by a compiler that freed nothing and never allocated:
// what proves the fix is the path the field took, printed from inside the decision.
test('the free path is taken for a literal field and a Vec path, and refused for the two that have no rule', { timeout: 600000 }, () => {
  requireToolchain();
  const decisions = (name) => {
    const d = tempDir();
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--emit-ir', `--out=${join(d, 'out')}`],
      { encoding: 'utf8', env: { ...process.env, RUU_DBG_FIELD: '1' } });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    return b.stderr.split('\n').filter((l) => l.startsWith('[structfree]')).join('\n');
  };
  for (const name of ['str_lit', 'vec_path', 'nest', 'scalars']) {
    assert.match(decisions(name), /free=true/, `${name}: the struct free was not taken:\n${decisions(name)}`);
  }
  for (const name of ['str_path', 'share']) {
    const d = decisions(name);
    assert.match(d, /free=false/, `${name}: the free must stay refused`);
    assert.doesNotMatch(d, /free=true/, `${name}: a free was taken where no rule exists`);
  }
});

// A Vec local whose element type is not a scalar: the 24-byte header is one allocation with no
// elements in it, so the element type cannot decide whether it may be freed. Before e1fbb22 the
// scope-exit gate asked `vecOfScalar(element) && isFreshVecInit(init)` and this shape leaked one
// block of 24 B per iteration; the fixture is a `Vec<Point>` local that is only read, which is the
// shape the old gate missed. The control is the live-block counter, not an IR count: with the free
// taken the counter is flat, and with it removed the fixture adds exactly 1.00 block / 24.00 B per
// iteration, so this test goes red for the leak and not for a changed number of call sites.
test('a non-scalar Vec local frees its own block at scope end', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const got = perIteration('vec_struct_local', so);
  assert.equal(got.blocks.toFixed(2), '0.00', `blocks per iteration ${got.blocks}: the header of a fresh Vec<Point> local is not being freed`);
  assert.equal(got.bytes.toFixed(2), '0.00', `bytes per iteration ${got.bytes}: the header of a fresh Vec<Point> local is not being freed`);
});

// And the caller must not be cloning the block it just proved fresh: the clone is what made the
// leak two blocks instead of one.
test('a proven-fresh call result is taken, not cloned', { timeout: 600000 }, () => {
  requireToolchain();
  const main = (name) => {
    const d = tempDir();
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--emit-ir', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    const ir = readFileSync(join(d, 'out/program.ll'), 'utf8');
    const at = ir.indexOf('define void @ruuf_main');
    return ir.slice(at, ir.indexOf('\ndefine ', at + 10));
  };
  for (const name of ['scalars', 'str_lit', 'vec_path']) {
    assert.doesNotMatch(main(name), /ruuh_clone_struct/, `${name}: the caller still clones the callee's block`);
  }
  for (const name of ['str_path', 'share']) {
    assert.match(main(name), /ruuh_clone_struct/, `${name}: the clone must stay while the field has no rule`);
  }
});

// A local declared inside a block-expression initializer was never dropped at all: `let t = { var v
// = Vec::new(); v.push(1); v.len() }` kept the header and the buffer every iteration (2.00 blocks /
// 88.00 B) while the same two lines in the enclosing body were freed. The free was held back because
// the tail could point into what it releases, and that is true of a pointer tail and false of a
// primitive one: an int is in a register before the free runs. The two tests below are the two sides.
test('a local inside a block expression is dropped when the tail is a primitive', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const got = perIteration('block_expr_local', so);
  assert.equal(got.blocks.toFixed(2), '0.00', `blocks per iteration ${got.blocks}: a Vec local inside a block expression is not dropped`);
  assert.equal(got.bytes.toFixed(2), '0.00', `bytes per iteration ${got.bytes}: a Vec local inside a block expression is not dropped`);
});

test('a block expression with a pointer tail still returns a value that outlives it', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const d = tempDir();
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, 'block_expr_ptr_tail.ruu'), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(r.status, 0, `the pointer-tail block crashed: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trim(), 'acc 1200', `the pointer-tail block returned ${r.stdout.trim()}`);
});

// The emitter can drop a capture free when the captured local's name is out of scope at the moment the
// free is flushed, and until now it dropped it silently. It is counted instead: the compiler prints
// `ruu: capture frees dropped: N` under RUU_LEAK_AUDIT=1, and this test requires that number to be
// zero on every fixture in this directory. A shape that reaches that line again fails here rather
// than quietly freeing less. The closure that carries its captures out of a block does reach it today
// (3.00 blocks / 96.00 B per iteration) and is the open item that will make this rule's owner change;
// it is not in this directory precisely because it is not fixed.
test('no fixture drops a capture free', { timeout: 600000 }, () => {
  requireToolchain();
  const files = readdirSync(fixtures).filter((f) => f.endsWith('.ruu')).sort();
  assert.ok(files.length >= 15, `expected the fixture directory, found ${files.length} files`);
  const dropped = [];
  for (const f of files) {
    const d = tempDir();
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, f), '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8', env: { ...process.env, RUU_LEAK_AUDIT: '1' } });
    assert.equal(b.status, 0, `${f}: ${b.stdout}${b.stderr}`);
    const m = /capture frees dropped: (\d+)/.exec(b.stderr);
    assert.ok(m, `${f}: the compiler printed no capture-free count under RUU_LEAK_AUDIT=1`);
    if (m[1] !== '0') dropped.push(`${f} (${m[1]})`);
  }
  assert.deepEqual(dropped, [], `these fixtures drop a capture free the emitter could not place: ${dropped.join(', ')}`);
});
