import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// string::is_alphabetic, is_digit, is_alphanumeric, is_whitespace, is_uppercase, is_lowercase,
// is_punctuation: Unicode property tests, same answer on the interpreter and the js build.
const dir = mkdtempSync(join(tmpdir(), 'ruu-classes-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const FNS = ['alphabetic', 'digit', 'alphanumeric', 'whitespace', 'uppercase', 'lowercase', 'punctuation'];
const INPUTS = ['abc', 'é', 'ÀÉ', '٣٤', '²', 'x1', ' \\t', '\\u{a0}', '', '!?', '日本', 'ß', '😀', 'a b', '_', '-', 'Ⅻ'];

const lit = (s) => `"${s}"`;
const src = `fn show(s: string) -> string {
  var out = "";
${FNS.map((f) => `  if string::is_${f}(s) { out = out + "${f[0]}"; } else { out = out + "."; }`).join('\n')}
  return out;
}
fn main() {
  for s in Vec::from([${INPUTS.map(lit).join(', ')}]) { print(show(s)); }
}
`;

// Expected columns: alphabetic digit alphanumeric whitespace uppercase lowercase punctuation
const WANT = {
  abc: 'a.a..l.', 'é': 'a.a..l.', 'ÀÉ': 'a.a.u..', '٣٤': '.dd....', '²': '.......', x1: '..a....',
  ' \\t': '...w...', '\\u{a0}': '...w...', '': '.......', '!?': '......p', '日本': 'a.a....', 'ß': 'a.a..l.',
  '😀': '.......', 'a b': '.......', _: '......p', '-': '......p', 'Ⅻ': 'a.a.u..',
};

test('every class gives the table below, on both backends', () => {
  const p = join(dir, 'c.ruu');
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  assert.equal(interp.status, 0, interp.stderr);
  const out = join(dir, 'o');
  assert.equal(run([RUU, 'build', p, '--backend=js', `--out=${out}`]).status, 0);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout, 'js matches the interpreter');
  const got = interp.stdout.trimEnd().split('\n');
  assert.equal(got.length, INPUTS.length);
  INPUTS.forEach((s, i) => {
    const want = WANT[s];
    assert.ok(want !== undefined, `table has ${s}`);
    // Rebuild the expected row from the letters: each class prints its first letter or a dot.
    const letters = FNS.map((f) => f[0]);
    const row = [...want].map((c, k) => (c === '.' ? '.' : letters[k])).join('');
    assert.equal(got[i], row, `classes of ${JSON.stringify(s)}`);
  });
});
