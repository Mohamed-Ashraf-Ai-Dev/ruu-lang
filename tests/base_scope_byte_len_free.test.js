// A string local in a function's base block is freed when its only reader is string::byte_len.
//
// It was not: onlyPlainReads accepted a bare `len`/`print` call on the local and nothing else, so a
// local read through string::byte_len was a mention that no branch allowed, and the scope-end free
// was refused. That is one 32 B block per call in every helper that measures a string it built, and
// it is the shape the leak gate's stringloop fixture is made of.
//
// The two fixtures are the two halves of the rule:
//   bytelist       the reader returns a number, so the local must be freed before the ret
//   bytelist_keep  the reader returns a STRING, so the local must NOT be freed - the list is a list
//                  and not a wildcard, and this fixture is what makes that testable
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { STRING_PARAM_READS } from '../tools/leak/owned_returns.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const fixtures = join(here, 'base-scope-byte-len');

function build(name, fnName) {
  const out = join(mkdtempSync(join(tmpdir(), 'ruu-bytelen-')), 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `${name} run: ${r.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf(`@${fnName}(`);
  assert.ok(start > 0, `${name}: the module has @${fnName}`);
  const body = ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
  return { body, out: r.stdout };
}
const plainFrees = (body) => (body.match(/call void @ruu_rt_free\(/g) ?? []).length;

test('a base-block local read only through string::byte_len is freed before the ret', { timeout: 900000 }, () => {
  const m = build('bytelist', 'ruuf_bl');
  assert.equal(plainFrees(m.body), 1, 'bytelist: exactly one plain free, the local s');
  assert.ok(m.body.indexOf('call void @ruu_rt_free(') < m.body.indexOf('ret i64'), 'bytelist: the free is emitted before the ret');
  assert.equal(m.out.trim(), '<5>', 'bytelist: the measured length is intact');
});

// THE RULE, NOT THE ZERO. This test used to assert that a local read through string::to_upper is
// never freed, because "the reader hands back a string" was the stand-in for "the read list is a
// named list and not a wildcard". The twelve rows added with their C bodies (string::trim,
// to_upper, to_lower, reverse, lines, split_whitespace, insert, ...) moved that rule: a native that
// reads its argument and allocates its own result may be freed under, because the result is not a
// pointer into the argument. So the assertion is now the rule itself, in two halves:
//   the call is ON the list  -> exactly one free, and the result is intact at runtime;
//   the call is OFF the list -> still zero frees, whatever its body does, because a native nobody
//                               has read is a pointer the free cannot account for.
// The second half is what keeps this a guard against a wildcard, and it names a native that is off
// the list TODAY, so a row added later makes this test say so instead of quietly going stale.
test('a string-returning native licenses the free only when it has a row', { timeout: 900000 }, () => {
  // The positive half: to_upper is a row (its body allocates n*12+1 and decodes into it), so the
  // local is the caller's to free and the printed result proves the free did not cut it short.
  assert.ok(STRING_PARAM_READS.has('string::to_upper'), 'the positive half needs the to_upper row: it is what licenses the free');
  const k = build('bytelist_keep', 'ruuf_ku');
  assert.equal(plainFrees(k.body), 1, 'bytelist_keep: one plain free, the local s, under a native with a row');
  assert.ok(k.body.indexOf('call void @ruu_rt_free(') < k.body.indexOf('ret ptr'), 'bytelist_keep: the free is emitted before the ret');
  assert.equal(k.out.trim(), '<12345>', 'bytelist_keep: the upper-cased result is intact');

  // The negative half: a string-returning native with no row. The compiler must still refuse, which
  // is the same answer it gave before any of the twelve rows existed.
  const off = 'string::repeat';
  assert.ok(!STRING_PARAM_READS.has(off), `${off} joined STRING_PARAM_READS: this half needs a string-returning native that is still OFF the list, or it stops testing the list`);
  const dir = mkdtempSync(join(tmpdir(), 'ruu-bytelen-off-'));
  const src = join(dir, 'off.ruu');
  writeFileSync(src, `fn kw(n: int64) -> string {\n  let s = to_string(n);\n  return ${off}(s, 2);\n}\n\nfn main() -> Result<()> {\n  print("<{kw(12345)}>");\n  return core::ok(());\n}\n`);
  const out = join(dir, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `off-list build: ${b.stdout}${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `off-list run: ${r.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_kw(');
  assert.ok(start > 0, 'off-list: the module has @ruuf_kw');
  const body = ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
  assert.equal(plainFrees(body), 0, `off-list: a local read through ${off}, which has no row, is not freed`);
  assert.equal(r.stdout.trim(), '<1234512345>', 'off-list: the repeated result is intact');
});
