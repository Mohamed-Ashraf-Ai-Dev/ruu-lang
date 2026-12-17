import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { skipWithoutZig } from './helpers/toolchain.js';

// string::is_ascii, is_valid_identifier, is_numeric_text, has_control_chars and max_len_ok:
// exact answers on the interpreter, and the same on js, llvm and wasm.
const dir = mkdtempSync(join(tmpdir(), 'ruu-checks-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const ruu = (args) => spawnSync(process.execPath, [RUU, ...args], { encoding: 'utf8', env: process.env });
const haveZig = !skipWithoutZig();

const SRC = `fn b(x: bool) -> string { if x { return "T"; } return "F"; }
fn main() {
  print(b(string::is_ascii("abc")) + b(string::is_ascii("")) + b(string::is_ascii("é")) + b(string::is_ascii("a\\u{80}")));
  print(b(string::is_valid_identifier("_a1")) + b(string::is_valid_identifier("1a")) + b(string::is_valid_identifier("")) + b(string::is_valid_identifier("a-b")) + b(string::is_valid_identifier("é")));
  print(b(string::is_numeric_text("123")) + b(string::is_numeric_text("-7")) + b(string::is_numeric_text("+")) + b(string::is_numeric_text("")) + b(string::is_numeric_text("1.5")) + b(string::is_numeric_text("٣")) + b(string::is_numeric_text("99999999999999999999")));
  print(b(string::has_control_chars("a\\tb\\n")) + b(string::has_control_chars("a\\u{1}")) + b(string::has_control_chars("a\\u{7f}")) + b(string::has_control_chars("é")) + b(string::has_control_chars("")));
  print(b(string::max_len_ok("héllo", 5)) + b(string::max_len_ok("héllo", 4)) + b(string::max_len_ok("", 0)) + b(string::max_len_ok("😀", 1)));
}
`;
const WANT = 'TTFF\nTFFFF\nTTFFFFT\nFTTFF\nTFTT\n';
const NEG = 'fn main() {\n  print("before");\n  print(to_string(string::max_len_ok("abc", -1)));\n}\n';
const TRAP = /runtime error \[std\] string::max_len_ok: limit must not be negative \(std::bad_arg\)/;

function exec(b, out) { return b === 'llvm' ? spawnSync(join(out, 'program'), { encoding: 'utf8' }) : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' }); }

test('interpreter gives the documented answers and traps on a negative limit', () => {
  const f = join(dir, 'c.ruu'); writeFileSync(f, SRC);
  const r = ruu(['run', f]);
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, WANT);
  const n = join(dir, 'n.ruu'); writeFileSync(n, NEG);
  const t = ruu(['run', n]);
  assert.equal(t.status, 1); assert.equal(t.stdout, 'before\n'); assert.match(t.stderr, TRAP);
});
for (const b of ['js', 'llvm', 'wasm']) {
  test(`${b} matches the interpreter, including the trap`, { skip: b !== 'js' && skipWithoutZig() }, () => {
    const f = join(dir, `c-${b}.ruu`); writeFileSync(f, SRC);
    const o = join(dir, `o-${b}`);
    assert.equal(ruu(['build', `--backend=${b}`, `--out=${o}`, f]).status, 0);
    assert.equal(exec(b, o).stdout, WANT);
    const n = join(dir, `n-${b}.ruu`); writeFileSync(n, NEG);
    const o2 = join(dir, `on-${b}`);
    assert.equal(ruu(['build', `--backend=${b}`, `--out=${o2}`, n]).status, 0);
    const t = exec(b, o2);
    assert.equal(t.status, 1); assert.equal(t.stdout, 'before\n'); assert.match(t.stderr, TRAP);
  });
}
