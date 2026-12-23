// A PUSHED PARAMETER'S STRING IS NOT THE ELEMENT'S, AND FREEING IT ABORTS THE PROGRAM.
//
// The element block a push of a variable stores is a fresh copy, but the fields inside it are not:
// they point at whatever the caller's block pointed at. A struct holding a string, pushed as a
// parameter, therefore hands the callee's element slot the CALLER's string buffer. If the
// element-FIELDS walk fires on that slot it frees a block the caller's own binding still owns and
// will free again: this program exited 134, "free(): invalid pointer", on the first of 1,000
// iterations on the tree before the push proof refused a variable again, and reads a clean run
// after it. The IR is checked as well as the run, for the reason tests/vec_elem_free.test.js gives:
// a wrong free of a block someone else holds does not reliably crash - glibc can absorb it - so a
// run that survives is not evidence that the free was right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

// The string is built in main, the push happens in the callee, and main uses the string after the
// loop: so the caller's binding still owns the buffer when the callee's Vec reaches its free.
const SRC = `struct P { name: string, a: int64 }
fn hold(p: P) -> int64 {
  var v: Vec<P> = Vec::new();
  v.push(p);
  return v.len() as int64;
}
fn main() {
  var made: string = "ab" + "cd";
  var acc: int64 = 0;
  var i: int64 = 0;
  while i < 1000 { acc = acc + hold(P { name: made, a: 1 }); i += 1; }
  print("acc " + to_string(acc) + " s " + made);
}`;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-vec-param-str-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  let ll = '';
  if (r.status === 0) ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  const count = (re) => (ll.match(re) ?? []).length;
  return {
    status: r.status, stderr: r.stderr ?? '',
    bin: join(dir, 'out', 'program'),
    elems: count(/call void @ruu_rt_vec_free_elems\(/g),
    elemFields: count(/call void @ruu_rt_vec_free_elems_fields\(/g),
    shallow: count(/call void @ruu_rt_vec_free\(/g),
  };
}

test('a string pushed through a parameter is never freed by the callee\'s element walk', () => {
  const r = build(SRC);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.elemFields, 0, 'the element-fields walk would free the caller\'s string buffer');
  assert.equal(r.elems, 0, 'a pushed variable gets no element free of either kind');
  const run = spawnSync(r.bin, [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } });
  assert.equal(run.status, 0, `the program must not abort on a free of the caller's string: ${run.stderr}`);
  assert.equal(run.stdout.trim(), 'acc 1000 s abcd');
});
