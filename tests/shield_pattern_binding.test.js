// A `shield let` binding that a match renames is still the same key.
//
// `shield let k = secret; let m = k;` is refused (E0312) because k is shielded. The same copy
// written through a match used to be accepted, because the binding the pattern creates did not
// carry the flag and the copy guard only ever saw the new name: one key, two bindings, and the
// wipe at scope exit covered one of them.
//
// Two things make this a test rather than a one-line condition: the flag has to travel from the
// scrutinee to the pattern binding, and the match node has to record that an arm yielded a
// shielded value, because the binding is popped with the arm's scope and there is no name left to
// ask by the time anything copies the result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmp, clean, RUU, ROOT } from './_fourway.js';

const dirs = [];
const write = (src, name = 'main.ruu') => {
  const d = tmp();
  dirs.push(d);
  const f = join(d, name);
  writeFileSync(f, src);
  return f;
};
test.after(() => { for (const d of dirs) clean(d); });

const diagnostics = (src) => {
  const r = spawnSync(process.execPath, [RUU, 'check', write(src)], { encoding: 'utf8', cwd: ROOT });
  return { code: r.status, out: r.stdout + r.stderr };
};

const KEY = `  let a = crypto::secret_from_bytes(crypto::utf8("ab"));
  shield let k = a;
`;

test('a shielded value copied through a match binding is refused, like any other copy', () => {
  const { code, out } = diagnostics(`fn main() {
${KEY}  let m = match k { x => x };
  print(to_string(crypto::secret_len(m)));
}
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0312\]/, out);
});

test('the plain copy is still refused, so the match case is the same rule and not a new one', () => {
  const { code, out } = diagnostics(`fn main() {
${KEY}  let m = k;
  print(to_string(crypto::secret_len(m)));
}
`);
  assert.notEqual(code, 0);
  assert.match(out, /error\[E0312\]/, out);
});

test('a shielded value may still be measured, and a match that yields no secret is not shielded', () => {
  const { code, out } = diagnostics(`fn main() {
${KEY}  print(to_string(crypto::secret_len(k)));
  let n = match 1 { x => x };
  print(to_string(n));
}
`);
  assert.equal(code, 0, out);
});

test('a match that names no secret is not shielded', () => {
  // The flag must not leak to every match: only a match whose arm yields a shielded value carries
  // it, which is what keeps the rule from turning into "matches are special".
  const { code, out } = diagnostics(`fn main() {
  let n = match 3 { x => x + 1 };
  let m = n;
  print(to_string(m));
}
`);
  assert.equal(code, 0, out);
});
