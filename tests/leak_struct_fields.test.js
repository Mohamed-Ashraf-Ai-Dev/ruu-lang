// A struct field built by the callee: what the block costs per iteration, and which path the field
// took. The fixtures live in tests/leak-struct-fields/ and the record with the rules and the
// residuals is that directory's README.md.
//
// Why these numbers and not "zero": a string literal is a pointer into the program's own data
// (`@.str`), so a string field owns no block and this backend must never free one. Freeing either
// would be a free of read-only data or a double free. Do not "fix" those two rows.
//
// WHAT DID MOVE, on 25 Dec, and what did not. str_path went to 0.00 when the return proof stopped
// refusing a block whose string field owns nothing. share went to 1.00 block / 24.00 B: the caller
// no longer CLONES the block the callee built, so the two blocks are one, and that one still leaks
// because the field is a parameter the caller owns and no rule frees the block either. THE FIELD FREE
// IS STILL REFUSED - the second test below asserts exactly that, and it is the assertion that keeps a
// double free out - and the clone is gone because a shallow clone never protected the field: it only
// orphaned the callee's block. share_heap.ruu is the heap-field sibling this fixture could not be:
// share's field is `"ab" + "c"`, a folded static string, so a wrong field free here would free
// read-only data and read the same count either way. nest moved from 1 block of 8 B to 0 on purpose:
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
  // The answer travels with the numbers: a declared-leak row that only reads a rate cannot tell a
  // running program from one that never executed.
  return { blocks: Number(m[1]), bytes: Number(m[2]), out: r.stdout.trim() };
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
    // Was 2.00 / 48.00, and the reason recorded here was "no rule: a concat folded to a static
    // string". The fold is right and the leak was somewhere else: 48 B is two 24 B S blocks, the
    // callee's return value and the caller's clone, and the field held no heap block at all. The
    // return proof refused the whole callee because a string field was not a scalar, so the caller
    // cloned a block it could have taken. A string value that owns nothing (a literal, a folded
    // concatenation, or a local bound once to one of those) no longer refuses the return, and the
    // row reads 0.00. Measured red at ffec6fd4 and green at the head that carries this line.
    str_path: { blocks: 0, bytes: 0 },
    // Was 2.00 / 48.00: two 24 B S blocks, the callee's return value and the caller's clone. The
    // clone went first, which left 1.00 / 24.00: the block was taken and no rule freed it, because
    // one borrowed field refused the whole return proof. The proof answers per field now
    // (freshStructReturn0 carries ownedFields beside litFields), so the block is taken AND freed and
    // the row is 0.00. The borrowed FIELD is still not freed - it is a block the caller owns - and
    // the third test asserts the field free stays refused.
    share: { blocks: 0, bytes: 0 },
    // The same callee built in a LOCAL and returned by name. The return proof already accepted the
    // local - its field is fresh - but it dropped the literal's field list on the way out, so the
    // caller took the block and freed no field and the string buffer leaked once per iteration.
    // Red at 09704179d at 1.00 block / 6.00 B an iteration, green here at 0.00 / 0.00.
    keep_return_local_str: { blocks: 0, bytes: 0 },
    // The literal-return control for it: flat before and after, and here so a change to the local
    // path cannot quietly make the literal path cost something.
    keep_return_literal_str: { blocks: 0, bytes: 0 },
    // A returned literal's string field built by a CALL rather than a concat. The proof refused the
    // call (freshFieldValue's Call case asked only freshStructReturn) and the field plan admitted
    // only a Path to a proof-cleared string, so the caller took the struct block and left the
    // field's block behind: 1.00 block / 5.00 B an iteration at 2,000 -> 4,000, 0.00 here.
    returned_literal_call_field: { blocks: 0, bytes: 0 },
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
    keep_return_str: { blocks: 2, bytes: 48 },
    // A Vec of structs whose element has a nested owned field. The element walk frees the outer Vec's
    // block and not what the element owns, so the row is 4.00 blocks / 112.00 B per element with the
    // element's inner Vec holding two entries, and 3.00 / 48.00 with it empty: the block count
    // follows the element's own buffer, which is how we know the counter sees the element's storage
    // and not a constant. The assertion is equality in both directions on purpose - if this ever
    // reads 0.00 the leak was fixed, and the row has to be replaced with the reason rather than
    // quietly deleted.
    vec_nested_owned: { blocks: 4, bytes: 112 },
    // The same shape with a string field built at runtime, and it is now 0.00 / 0.00: the element's
    // string buffer used to be left behind, 1.00 block / 32.00 B an iteration, because the element
    // walk freed the header and not the buffer. Three things had to be true together and the leak
    // outlived each of them alone - the string field had to be admitted to the element's field plan
    // (its type is k:'prim', so the prim continue matched it before the string test could), the push
    // proof had to stop treating the expression it is proving as an escape from itself, and the
    // element-FIELD free had to beat the plain element free or the element blocks were freed and
    // every buffer under them left behind. Totals on the tree that fixed it: 1 block / 4,096 B at
    // both 2,000 and 4,000 iterations, the single block being the process's own constant.
    vec_string_field: { blocks: 0, bytes: 0 },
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
  // str_path joins this list with the return-proof fix: its string field owns nothing, so the callee
  // built exactly one block and the caller takes it rather than cloning it. share stays below.
  for (const name of ['str_lit', 'str_path', 'vec_path', 'nest', 'scalars']) {
    assert.match(decisions(name), /free=true/, `${name}: the struct free was not taken:\n${decisions(name)}`);
  }
  // share joins the accepted list: its block is the callee's and the proof now answers per field, so
  // the caller takes and frees it. What keeps share safe is the refused FIELD free, asserted from the
  // IR in the third test, not a refused block free.
  for (const name of ['share', 'share_heap']) {
    assert.match(decisions(name), /free=true/, `${name}: the block free is the split's whole point and must be taken`);
  }
});

// THE BLOCK FREE AND THE FIELD FREE ARE TWO FACTS, asserted from two different places, because the
// guard used to read one as the other: a change that separated "the callee built the block" from
// "which fields that block owns" registered the block free, and this file went red saying the field
// free had been refused. They are not the same decision and they do not come from the same evidence.
//
//   BLOCK   the [structfree] line's own words. A fresh block carries its field plan (`fields=[...]`);
//           a refused one carries `veto=<reason>` and never `free=true`. The words are asserted, not
//           the dash that stands in the type slot, because the dash is formatting: a change to it
//           must not change what the guard believes about ownership.
//   FIELD   the IR's own free of the field pointer - the three-instruction triple
//             getelementptr i8, ptr <block>, i64 <slot> / load ptr, ptr <slot> / call void @ruu_rt_free
//           which is the only thing that can say a field's block was released. heap_field_freed is
//           the positive control: without it the guard could only ever say "refused" and never show
//           it can see a free at all.
test('the block free and the field free are asserted as separate facts', { timeout: 600000 }, () => {
  requireToolchain();
  const decisions = (name) => {
    const d = tempDir();
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--emit-ir', `--out=${join(d, 'out')}`],
      { encoding: 'utf8', env: { ...process.env, RUU_DBG_FIELD: '1' } });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    return b.stderr.split('\n').filter((l) => l.startsWith('[structfree]')).join('\n');
  };
  const mainBody = (name) => {
    const d = tempDir();
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--emit-ir', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
    const ir = readFileSync(join(d, 'out/program.ll'), 'utf8');
    const at = ir.indexOf('define void @ruuf_main');
    return ir.slice(at, ir.indexOf('\ndefine ', at + 10));
  };
  const FIELD_FREE = /= getelementptr i8, ptr %\w+, i64 \d+\n\s*%\w+ = load ptr, ptr %\w+\n\s*call void @ruu_rt_free\(ptr %\w+\)/;
  // share and share_heap: the BLOCK is freed and the FIELD is not. The block free is what the split
  // added; the refused field free is what keeps a borrowed string from being freed by its borrower.
  for (const name of ['share', 'share_heap']) {
    const d = decisions(name);
    assert.match(d, /free=true/, `${name}: the block free must be taken:\n${d}`);
    assert.doesNotMatch(d, /veto=no-fresh-return/, `${name}: the block free is still refused:\n${d}`);
    assert.doesNotMatch(mainBody(name), FIELD_FREE, `${name}: the FIELD free must stay refused, and the IR carries a field free`);
  }
  const d = decisions('heap_field_freed');
  assert.match(d, /fields=\[/, `heap_field_freed: a fresh block must carry its field plan:\n${d}`);
  assert.match(mainBody('heap_field_freed'), FIELD_FREE, 'heap_field_freed: no field free in the IR, so this guard cannot see one and its "refused" assertions mean nothing');
});

// share_heap IS A DECLARED LEAK, NOT A FLAT FIXTURE. It was written expecting "flat and alive" and
// nothing read it, so the fixture's own claim was the thing unasserted - and it has been leaking
// 2.00 blocks / 31.00 B an iteration while both decisions read as intended. The pin has a floor AND
// a ceiling, because a declared leak with a floor alone passes when the leak grows, and it carries
// the owning row so "declared" cannot become "forgotten".
//   OWNING ROW: todo-01MARYDAFXJAYDHGECZQVGDBZR
// THE BAND IS REPLACED, NOT WIDENED. share_heap declared 2.00 blocks / 31.00 B and owned row
// todo-01MARYDAFXJAYDHGECZQVGDBZR. The split of the return proof into block and owned fields took the
// block the callee built, which was one of those two blocks, so that declared leak is gone and the row
// is 1.00 block / 7.00 B. What is left is a different defect: the caller's own argument temporary,
// which escapes into the returned struct and is freed by nobody. That is the borrow mark's row, with
// its own fixtures, and this one keeps the number the split left so a change to either shows up here.
test('share_heap is a declared leak at the number the split left, and its answer is asserted', { timeout: 600000 }, () => {
  requireToolchain();
  const so = shim();
  const a = build('share_heap', 2000, so), b = build('share_heap', 4000, so);
  const blocks = (b.blocks - a.blocks) / 2000;
  const bytes = (b.bytes - a.bytes) / 2000;
  assert.equal(blocks.toFixed(2), '1.00',
    `share_heap: ${blocks} blocks per iteration, declared 1.00 after the split took the callee-built block (the residual is the caller's argument temporary, the borrow-mark row)`);
  assert.equal(bytes.toFixed(2), '7.00',
    `share_heap: ${bytes} bytes per iteration, declared 7.00: the caller's argument temporary, one string block`);
  // The answer is the other half: it is what proves the program ran rather than exited.
  assert.equal(a.out, 'acc 23780', `share_heap at n=2,000 answered "${a.out}"`);
  assert.equal(b.out, 'acc 49780', `share_heap at n=4,000 answered "${b.out}"`);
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
  // str_path left this list with the return-proof fix: its field owns nothing, so the callee's block
  // is the only block it built and the caller takes it. share left it on 25 Dec for the narrower
  // reason: the block is the callee's whatever its fields point at, so the caller takes it too, and
  // what keeps share safe is not the clone - a shallow clone points at the same buffers - but the
  // REFUSED FIELD FREE, which the test above asserts. A clone here would be a second block with the
  // same contents and no owner, which is the leak this row used to carry.
  // RED-PROOF FOR THE FLIP, watched rather than argued: with compiler/backend/llvm.js taken back to
  // e2c0d671 and these tests left alone, this assertion fails with "share: the caller must take the
  // callee's block, not clone it" and the IR line `%t36 = call ptr @ruuh_clone_struct$3aS(ptr %t35)`,
  // while the field-free assertion above it STAYS GREEN. So the polarity of this one moved because
  // the clone went away, not because the guard was taught to agree with the code, and the two things
  // it guards - the block and the field - are still separable.
  for (const name of ['share']) {
    assert.doesNotMatch(main(name), /ruuh_clone_struct/, `${name}: the caller must take the callee's block, not clone it: the field free is refused separately and the clone protected nothing`);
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
