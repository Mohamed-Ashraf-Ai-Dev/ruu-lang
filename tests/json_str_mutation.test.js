// json::str must copy its argument. The existing test for this fix pins the LIFETIME half (a value
// built from a temporary that dies). This one pins the MUTATION half, which is the harm a person
// sees: a C function that takes `string` is the only write path Ruu allows into a caller's buffer,
// and writing through it after json::str must not reach the JsonValue. Per S3.1 a string is a copy
// type, so the stringified value must still say "hello 1".
//
// The string is built from a runtime length so it is heap-allocated rather than folded into a
// read-only literal; a write into a literal faults inside .rodata, which is why earlier attempts at
// this repro crashed instead of printing.
//
// Red before the copy, green after. Without RUU_ZIG the test skips with that reason.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-jsonstr-mut-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const zig = process.env.RUU_ZIG;
const skip = zig ? false : 'no RUU_ZIG, so zig cc and the llvm backend are unavailable';

const POKE = `
#include <stdlib.h>
void poke(char *s, long n) { for (long i = 0; i < n; i++) s[i] = 'X'; }
`;

const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 120000, ...opts });

const PROGRAM = `extern "C" fn poke(s: string, n: int64);

fn main() -> Result<()> {
  let s = "hello " + to_string(binary::len(binary::from_utf8("x")));
  let n = binary::len(binary::from_utf8(s)) as int64;
  let v = json::str(s);
  unsafe { poke(s, n); }
  print(to_string(json::stringify(v)));
  return core::ok(());
}
`;

test('a write through C into the caller\'s string does not reach a JsonValue made from it', { skip }, () => {
  const c = join(dir, 'poke.c');
  const o = join(dir, 'poke.o');
  const lib = join(dir, 'libpoke.a');
  writeFileSync(c, POKE);
  assert.equal(sh(zig, ['cc', '-c', c, '-o', o]).status, 0, 'zig cc could not build the C helper');
  assert.equal(sh(zig, ['ar', 'rcs', lib, o]).status, 0, 'zig ar could not build the C helper');
  const app = join(dir, 'app.ruu');
  writeFileSync(app, PROGRAM);
  const out = join(dir, 'app');
  const built = sh(process.execPath, [cli, 'build', app, '--backend=llvm', `--out=${out}`, `--link=${lib}`], { cwd: root });
  assert.equal(built.status, 0, `build: ${built.stderr}`);
  const r = sh(join(out, 'program'), [], { cwd: dir, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    r.stdout,
    'Result::Ok("hello 1")\n',
    'json::str kept the caller\'s pointer: a write through C changed the value after it was built'
  );
});
