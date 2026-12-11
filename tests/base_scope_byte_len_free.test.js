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
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

  // The half that must keep refusing: the reader hands back a string, so the local cannot be freed.
  const k = build('bytelist_keep', 'ruuf_ku');
  assert.equal(plainFrees(k.body), 0, 'bytelist_keep: a local read through a string-returning native is not freed');
  assert.equal(k.out.trim(), '<12345>', 'bytelist_keep: the upper-cased result is intact');
});
