// A string local declared in a function's BASE block is freed at the end of the function.
//
// It was not: function level ran the free-let marking with vecOnly=true, so every string local in
// the body's own block was skipped - `let s = tag(3); print(s);` emitted no ruu_rt_free anywhere -
// while the same declaration in a nested block or a loop body was freed. The two controls below are
// what keep the fix honest: a Vec local at the same base scope must keep its own free and gain no
// plain one, and a local that escapes through `return` must not be freed at all.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtures = join(here, 'base-scope-string');

function fnIr(name, fnName) {
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-basescope-')), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `${name} run: ${r.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf(`define void @${fnName}(`) >= 0 ? ir.indexOf(`define void @${fnName}(`) : ir.indexOf(`@${fnName}(`);
  assert.ok(start > 0, `${name}: the module has @${fnName}`);
  const body = ir.slice(start, ir.indexOf('\n}', start));
  return { body, out: r.stdout };
}
const plainFrees = (body) => (body.match(/call void @ruu_rt_free\(/g) ?? []).length;
const vecFrees = (body) => (body.match(/call void @ruu_rt_vec_free\(/g) ?? []).length;

test('a string local in the function base block is freed at the end of the function', { timeout: 900000 }, () => {
  const a = fnIr('base_scope', 'ruuf_main');
  assert.equal(plainFrees(a.body), 1, 'base_scope: the string bound in main is freed');
  assert.equal(a.out.trim(), '<3>', 'base_scope: the value is still printed before it is freed');

  // Control 1: the same declaration one block deeper was already freed, and must not now be freed twice.
  const n = fnIr('nested_block', 'ruuf_main');
  assert.equal(plainFrees(n.body), 1, 'nested_block: still exactly one free, not two');
  assert.equal(n.out.trim(), '<3>\ndone', 'nested_block: both prints happen');

  // Control 2: a Vec local at the same base scope keeps its own free and gains no plain one. A fix
  // that freed every base-scope local would double free this block.
  const v = fnIr('vec_base', 'ruuf_main');
  assert.equal(vecFrees(v.body), 1, 'vec_base: the Vec header is freed once, through the Vec free');
  // The one plain free here is the to_string temporary that print made for itself. The control is
  // that the count stays at that one: an extra plain free would be the Vec header freed twice.
  assert.equal(plainFrees(v.body), 1, 'vec_base: the Vec local gains no plain free of its own');
  assert.equal(v.out.trim(), '1', 'vec_base: the length is unchanged');

  // Control 3: a local that escapes through return is not freed in the callee. Its only free is the
  // to_string temporary the concatenation made, and the program prints the value intact.
  const e = fnIr('escape', 'ruuf_mk');
  assert.equal(plainFrees(e.body), 1, 'escape: only the to_string temporary is freed, not the returned block');
  assert.equal(e.out.trim(), 'a1', 'escape: the returned string is intact');

  // Control 4, the one a reviewer will think of: a base-block string captured by a closure that
  // outlives the call. A free here would be a dangling read, not a leak, so it must not happen.
  // It does not: FREE_DENY (llvm.js 180) contains 'Closure', and onlyPlainReads bails on the whole
  // block when it meets one (llvm.js 2758), so the capture refuses the free rather than hiding it.
  const c = fnIr('closure_escape', 'ruuf_mk');
  assert.equal(plainFrees(c.body), 1, 'closure_escape: only the to_string temporary is freed; the captured block is not');
  assert.equal(c.out.trim(), 'a1', 'closure_escape: the closure still reads its capture after mk returned');
});
