// A drift gate for the two aliasing rows of the section 15 defect table in docs/SPEC.md.
//
// Both rows came from the independent-testing lane and neither had a repro in this tree. This file
// is the repro. It says which of the two is observable from a Ruu program and which is not, and it
// fails when either answer changes, because a failure here means "update docs/SPEC.md", never
// "the fix is wrong".
//
//   json::str        the value keeps the caller's string: overwriting the caller's buffer through C
//                    after json::str makes the value stringify as the overwritten text on llvm.
//                    Observable, and the test pins the wrong output.
//   binary::copy     the llvm mapping is a function that returns its argument, so the copy is an
//                    alias at the machine level - and no Ruu program can see it, because bytes are
//                    immutable, an extern signature cannot take a mutable pointer to a bytes
//                    buffer, binary::from_utf8 and binary::to_utf8 both copy, and the runtime does
//                    not free the buffer during a run. The test pins both halves: the runtime line
//                    and the fact that a copy survives its original on both backends.
//
// todo-01M9G1PXJGXNHXF8EMB86DSN7J tracks the alias class. Without zig the llvm half of both tests
// skips with that reason rather than passing.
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

// The C side: writes X into the caller's buffer, length given by the caller.
const POKE = `
#include <stdlib.h>
void poke(char *s, long n) { for (long i = 0; i < n; i++) s[i] = 'X'; }
`;

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });
}

function buildPokeLib() {
  const c = join(dir, 'poke.c');
  const o = join(dir, 'poke.o');
  const a = join(dir, 'libpoke.a');
  writeFileSync(c, POKE);
  const cc = sh(zig, ['cc', '-c', c, '-o', o]);
  assert.equal(cc.status, 0, cc.stderr);
  const ar = sh(zig, ['ar', 'rcs', a, o]);
  assert.equal(ar.status, 0, ar.stderr);
  return a;
}

function buildAndRun(source, name, link) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  const out = join(dir, name);
  const args = [cli, 'build', app, '--backend=llvm', `--out=${out}`];
  if (link) args.push(`--link=${link}`);
  const built = sh(process.execPath, args, { cwd: root });
  assert.equal(built.status, 0, `build: ${built.stderr}`);
  return sh(join(out, 'program'), [], { cwd: dir, timeout: 20000 });
}

// "hello 1" is built from a runtime length so the string is heap-allocated rather than folded into
// a read-only literal, which is what makes the write below land in the caller's buffer.
const JSON_STR_ALIAS = `extern "C" fn poke(s: string, n: int64);

fn main() -> Result<()> {
  let s = "hello " + to_string(binary::len(binary::from_utf8("x")));
  let n = binary::len(binary::from_utf8(s)) as int64;
  let v = json::str(s);
  unsafe { poke(s, n); }
  print(to_string(json::stringify(v)));
  return core::ok(());
}
`;

test('json::str keeps the caller\'s string, so a write through C reaches the value', { skip }, () => {
  // A failure here means the alias is fixed: delete the json::str row of the section 15 defect
  // table in docs/SPEC.md, and delete this test with it.
  const lib = buildPokeLib();
  const r = buildAndRun(JSON_STR_ALIAS, 'jsonstr', lib);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    'Result::Ok("XXXXXXX")\n',
    'json::str copied its argument, so the value still says "hello 1"'
  );
});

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

test('binary::copy is an alias in the generated runtime, and no program can see it', { skip }, () => {
  // A failure here means the copy became a copy, or the buffer started being freed: either way the
  // binary::copy row of the section 15 defect table in docs/SPEC.md needs rewriting, and this test
  // with it.
  const llvm = readFileSync(join(root, 'compiler', 'backend', 'llvm.js'), 'utf8');
  assert.match(
    llvm,
    /'binary::copy': \{ c: 'ruu_std_bin_concat0', args: \['ptr'\], ret: 'ptr' \}/,
    'the llvm mapping for binary::copy changed'
  );
  assert.match(
    llvm,
    /char\* ruu_std_bin_concat0\(const char\* a\) \{ return \(char\*\)a; \}/,
    'binary::copy now builds a real copy, so the alias row is fixed'
  );

  const app = join(dir, 'copyout.ruu');
  writeFileSync(app, COPY_OUTLIVES);
  const interp = sh(process.execPath, [cli, 'run', app], { cwd: dir });
  assert.equal(interp.status, 0, interp.stderr);
  assert.equal(interp.stdout, '68656c6c6f20776f726c64\n', 'the interpreter changed its copy');

  const native = buildAndRun(COPY_OUTLIVES, 'copyout', null);
  assert.equal(native.status, 0, native.stderr);
  assert.equal(
    native.stdout,
    interp.stdout,
    'the two backends disagree about a copied buffer, so the alias is observable now'
  );
});
