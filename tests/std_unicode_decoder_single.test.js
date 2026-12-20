// ONE UTF-8 DECODER IN THE TREE. It existed three times - unicode.ruu:code_points, kittext.ruu:codepoints
// and arabic.ruu:codepoints - nineteen identical lines each, which is three implementations that must
// agree with nothing checking that they do. Before merging them I diffed the three bodies: they were
// byte-identical apart from the function name, and their three private byte_at helpers differed only in
// that arabic's carried an unreachable `return 0;` after a match whose arms both return. So the merge is a
// refactor rather than a fix, and this guard is what keeps it from growing back: a fourth copy fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const stdruu = join(dirname(fileURLToPath(import.meta.url)), '..', 'compiler', 'stdruu');

// The 4-byte branch of the decoder, which is the line no other kind of function has. A file that carries
// it is decoding UTF-8 by hand.
const MARK = '(b0 - 240) * 262144';
const files = readdirSync(stdruu).filter((f) => f.endsWith('.ruu'));
const carriers = files.filter((f) => readFileSync(join(stdruu, f), 'utf8').includes(MARK));

test('exactly one module decodes UTF-8 by hand', () => {
  assert.deepEqual(carriers, ['unicode.ruu'],
    `these modules carry their own UTF-8 decoder: ${carriers.join(', ')} - unicode.ruu owns it, and a second copy is three copies again in six months`);
});

test('the modules that used to carry a copy delegate to it instead', () => {
  for (const [file, name] of [['kittext.ruu', 'codepoints'], ['arabic.ruu', 'codepoints'], ['shape.ruu', 'codepoints'], ['bidi.ruu', 'codepoints']]) {
    const src = readFileSync(join(stdruu, file), 'utf8');
    assert.match(src, /import unicode;/, `${file} must import unicode`);
    const body = new RegExp(`(pub )?fn ${name}\\(s: string\\) -> Vec<int64> \\{\\s*return unicode::code_points\\(s\\);\\s*\\}`);
    assert.match(src, body, `${file}:${name} must be a one-line wrapper over unicode::code_points`);
  }
});

test('and the wrapper answers what the implementation answers', () => {
  // Behaviour, not shape: a four-byte code point, a two-byte one, a three-byte one and ASCII, through
  // both names, because the wrapper is the name every existing caller uses.
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const prog = join(dir, 'tests', '.tmp_cp_probe.ruu');
  writeFileSync(prog, `import arabic;
import kittext;
import unicode;

fn main() {
  let s = "a😀é٣";
  let u = unicode::code_points(s);
  let k = kittext::codepoints(s);
  let a = arabic::codepoints(s);
  var i: uint64 = 0;
  var same = true;
  while i < u.len() {
    if u[i] != k[i] || u[i] != a[i] { same = false; }
    i += 1;
  }
  print(to_string(same) + " " + to_string(u.len()) + " " + to_string(u[0]) + " " + to_string(u[1]) + " " + to_string(u[2]) + " " + to_string(u[3]));
}
`);
  const r = spawnSync(process.execPath, [join(dir, 'bin/ruu.js'), 'run', prog], { encoding: 'utf8' });
  unlinkSync(prog);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.trim(), 'true 4 97 128512 233 1635',
    'ASCII a, a four-byte emoji, a two-byte e-acute and a three-byte Arabic-Indic digit, all three names agreeing');
});
