// THE COPY-COSTS-AN-ALLOCATION GATE for `binary::copy`.
//
// It was a documented-defect test until 23 Dec: its first two assertions pinned the alias body and the
// mapping, and its third asserted that NO PROGRAM CAN SEE the alias. That third assertion was a hope
// about the rest of the system rather than a proof, and it was falsified: on the branch where a store
// copies its buffer, the element walk frees the copy, and the program printed
// 0000000000000000000000 where it expects 68656c6c6f20776f726c64. A test that pins a defect AND
// promises it is invisible fails the first time anything nearby improves.
//
// WHAT IT ASSERTS NOW, and why each half is there:
//
//   1. the llvm mapping for binary::copy is still ruu_std_bin_concat0, so a rename cannot quietly
//      move this test off the thing it pins;
//   2. that function's body no longer hands its argument back - it builds a block. This is the
//      assertion that fails if the alias ever comes back;
//   3. a copied buffer that outlives its source reads the same on the interpreter and on llvm.
//
// WHY THE ASSERTION IS ON THE BODY AND NOT ON A PROGRAM'S OUTPUT. The obvious visibility program -
// copy in a callee, free the copy, read the source after - DOES NOT DISTINGUISH the two
// implementations. Measured on this tree with the alias body planted: it prints
// 11 / 68656c6c6f20776f726c64 and exits 0 both ways, because the allocator hands the same bytes back.
// A check that prints the same thing on a broken compiler is not a check. The runtime witness for the
// ownership difference is the gate's bytes-copy row (tools/leak-check.mjs, examples/leak/leakcheck.ruu),
// which reds as vacuous when the copy allocates nothing, and the class witness is the derivation in
// compiler/backend/fresh-result-natives.mjs --alias-list, held empty by
// tests/backend_copy_semantics.test.js.
//
// todo-01M9H2KEVG2JHSGDET9GQ1K86E tracks the class. Without zig the llvm half skips with that reason
// rather than passing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-spec-alias-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'no RUU_ZIG, so zig cc and the llvm backend are unavailable';

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
}

function buildAndRun(source, name) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  const out = join(dir, name);
  const built = sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--out=${out}`], { cwd: root });
  assert.equal(built.status, 0, `build: ${built.stderr}`);
  return sh(join(out, 'program'), [], { cwd: dir, timeout: 20000 });
}

// A copy that outlives its original, with the original's frame gone before the value is read.
const COPY_OUTLIVES = `fn fill(out: &mut Vec<bytes>) {
  let b = binary::from_utf8("hello world");
  out.push(binary::copy(b));
}
fn main() -> Result<()> {
  var v: Vec<bytes> = Vec::new();
  fill(&mut v);
  var junk: Vec<bytes> = Vec::new();
  var i: int64 = 0;
  while i < 500 {
    junk.push(binary::from_utf8("AAAAAAAAAAA"));
    i = i + 1;
  }
  print(binary::hex_encode(v[0]));
  return core::ok(());
}
`;

test('binary::copy builds its own block on llvm, and a copy outlives its source', { skip }, () => {
  const llvm = readFileSync(join(root, 'compiler', 'backend', 'llvm.js'), 'utf8');
  assert.match(
    llvm,
    /'binary::copy': \{ c: 'ruu_std_bin_concat0', args: \['ptr'\], ret: 'ptr' \}/,
    'the llvm mapping for binary::copy changed, so this test is no longer pinning binary::copy'
  );
  assert.doesNotMatch(
    llvm,
    /char\* ruu_std_bin_concat0\(const char\* a\) \{ return \(char\*\)a; \}/,
    'binary::copy hands its argument back again: the copy aliases the caller buffer on llvm'
  );
  assert.match(
    llvm,
    /char\* ruu_std_bin_concat0\(const char\* a\) \{[\s\S]{0,200}?bin_new\(/,
    'binary::copy no longer builds a block, so a copy costs no allocation and the gate row cannot see it'
  );

  const app = join(dir, 'copyout.ruu');
  writeFileSync(app, COPY_OUTLIVES);
  const interp = sh(process.execPath, [cli, 'run', app], { cwd: dir });
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, '68656c6c6f20776f726c64\n', 'the interpreter changed its copy');

  const native = buildAndRun(COPY_OUTLIVES, 'copyout');
  assert.equal(native.status, 0, native.stderr);
  assert.equal(
    native.stdout,
    interp.stdout,
    'the two backends disagree about a copied buffer'
  );
});
