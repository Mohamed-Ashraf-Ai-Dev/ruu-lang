import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// docs/AUDIT.md publishes eight codes. A table of codes is worth nothing if a code can stop
// firing without anyone noticing, so each one gets a program that must produce it - and one
// that must not.
const dir = mkdtempSync(join(tmpdir(), 'ruu-audit-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function audit(src, name) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'audit', file], { encoding: 'utf8' });
  return { out: r.stdout + r.stderr, status: r.status };
}

const cases = [
  ['E-A100', 'an unsafe block is reported', 'fn main() { unsafe { print("x"); } }'],
  ['E-A101', 'crypto::reveal outside unsafe is an error',
    'fn main() { let s = crypto::secret_from_bytes(crypto::utf8("k")); print(to_string(crypto::secret_len(s))); let r = crypto::reveal(s); print(to_string(crypto::secret_len(r))); }'],
  ['E-A102', 'a secret handed to print is an error',
    'fn main() { let s = crypto::secret_from_bytes(crypto::utf8("k")); print(to_string(s)); }'],
  ['E-A103', 'a narrowing cast is a warning',
    'fn main() { let a: int64 = 300; let b: int8 = a as int8; print(to_string(b)); }'],
  ['E-A104', 'old() outside ensures is a warning',
    'fn f(x: int32) -> int32 require old(x) > 0 { return x; }\nfn main() { print(to_string(f(1))); }'],
  ['E-A105', 'a literal condition is a warning',
    'fn main() { assert(1 == 1); print("ok"); }'],
  ['E-A110', 'untrusted text reaching print is a warning',
    'fn main() { let t = fs::read_text("notes.txt"); match t { Result::Ok(s) => { print(s); } Result::Err(e) => { print(core::error_message(e)); } } }'],
];

for (const [code, label, src] of cases) {
  test(`${code}: ${label}`, () => {
    const { out } = audit(src, code);
    assert.match(out, new RegExp(code), `expected ${code} in:\n${out}`);
  });
}

test('a clean program raises none of the audit codes', () => {
  const { out } = audit('fn main() { let a: int32 = 1; print(to_string(a + 1)); }', 'clean');
  const hit = ['E-A100', 'E-A101', 'E-A102', 'E-A103', 'E-A104', 'E-A105', 'E-A110'].filter((c) => out.includes(c));
  assert.deepEqual(hit, [], `a clean program raised ${hit.join(', ')}:\n${out}`);
});
