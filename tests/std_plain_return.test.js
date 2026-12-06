import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { SIGNATURES } from '../std/signatures.js';

// A std function whose signature returns a plain type (not a Result, `any` or unit) cannot hand
// an Err Result back in that slot. The std layer still returns the Err; the interpreter and the
// js runtime turn it into a located trap at the call site. The set of those functions is derived
// once from std/signatures.js in compiler/backend/value_only.js, so these tests check that it is
// derived and not written by hand, and that each function found to leak an Err traps the same on
// both backends.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// Derived from the parsed signatures, not by regexing the source text. The regex this used to
// carry required `params: [...]` and a `ret:` on one line, so the six fs:: entries that also name
// their parameters' roles were silently left out of the expectation - the check passed while
// testing 256 of the 262 plain-returning functions.
function plainReturning() {
  return Object.entries(SIGNATURES)
    .filter(([, sig]) => !sig.ret.startsWith('Result<') && sig.ret !== 'any' && sig.ret !== '()')
    .map(([name]) => name)
    .sort();
}

// The set is derived once, in compiler/backend/value_only.js, and both the interpreter and the js
// runtime import it. There is no second copy to drift; these tests pin that, and pin that the
// emitted runtime carries the literal rather than an import the artifact cannot resolve.
test('VALUE_ONLY is derived from std/signatures.js and nowhere written by hand', () => {
  const shared = read('compiler/backend/value_only.js');
  assert.match(shared, /import \{ SIGNATURES \} from '\.\.\/\.\.\/std\/signatures\.js';/);
  assert.match(shared, /Object\.entries\(SIGNATURES\)/);
  for (const f of ['compiler/interpreter/interpreter.js', 'compiler/backend/runtime.js']) {
    const src = read(f);
    assert.match(src, /import \{ VALUE_ONLY \} from '(\.\.\/backend\/|\.\/)value_only\.js';/, `${f} imports the shared set`);
    assert.doesNotMatch(src, /const VALUE_ONLY = new Set\(\[/, `${f} keeps no list of its own`);
  }
});

test('the emitted js runtime carries the set as a literal, not as an import', () => {
  const src = read('compiler/backend/runtime.js');
  assert.match(src, /import \{ VALUE_ONLY \} from '\.\/value_only\.js';/);
  const f = join(dir, 'value-only.ruu');
  writeFileSync(f, 'fn main() {\n  print("x");\n}\n');
  const out = join(dir, 'value-only-js');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', f, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const emitted = readFileSync(join(out, 'ruu-runtime.mjs'), 'utf8');
  assert.doesNotMatch(emitted, /value_only\.js/, 'the artifact must not import a compiler file');
  assert.match(emitted, /const VALUE_ONLY = new Set\(\["/, 'the set is inlined as a literal');
  // Both directions: every plain-returning name is in the emitted set, and the emitted set holds
  // nothing else. An extra name would make a Result-returning function trap where it should return
  // an Err, which is the same defect as a missing one, seen from the other side.
  const literal = /const VALUE_ONLY = new Set\(\[([^\]]*)\]\)/.exec(emitted);
  assert.ok(literal, 'the emitted set is a literal this test can read');
  const emittedNames = [...literal[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const want = plainReturning();
  for (const n of want) assert.ok(emittedNames.includes(n), `${n} is in the emitted set`);
  assert.deepEqual(emittedNames.slice().sort(), want.slice().sort());
});

const dir = mkdtempSync(join(tmpdir(), 'ruu-plain-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(setup, expr) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, `fn main() {\n  ${setup}\n  print("before");\n  print(${expr});\n  print("after");\n}\n`);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs')]);
  const norm = (t) => String(t).split(p).join('P');
  assert.equal(norm(js.stdout), norm(interp.stdout), 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
  assert.equal(at(js.stderr), at(interp.stderr), 'trap text and position');
  return { interp, trap: at(interp.stderr) };
}

const TINY = '0.00000000000000000000000000000000000001d';
const TRAPS = [
  ['math::decimal_mul', '', `math::decimal_format(math::decimal_mul(${TINY}, ${TINY}))`, 'std::bad_scale'],
  ['string::format_int', '', 'string::format_int(5, 1099511627776)', 'std::out_of_range'],
  ['json::float', '', 'json::kind(json::float(0.0 / 0.0))', 'std::bad_arg'],
  ['json::float', '', 'json::kind(json::float(1.0e308 * 10.0))', 'std::bad_arg'],
  ['json::obj', 'let ks: Vec<string> = Vec::from(["a"]); let vs: Vec<JsonValue> = Vec::new();', 'json::kind(json::obj(ks, vs))', 'json::bad_value'],
  ['json::obj', 'let ks: Vec<string> = Vec::from(["a", "a"]); let vs: Vec<JsonValue> = Vec::from([json::null(), json::null()]);', 'json::kind(json::obj(ks, vs))', 'json::bad_value'],
  ['json::get', '', 'to_string(core::is_none(json::get(json::null(), "a")))', 'json::wrong_type'],
  ['json::at', '', 'to_string(core::is_none(json::at(json::null(), 0)))', 'json::wrong_type'],
  ['json::at', '', 'to_string(core::is_none(json::at(json::null(), 18446744073709551615)))', 'json::wrong_type'],
  ['binary::repeat', '', 'to_string(binary::len(binary::repeat(binary::from_utf8("abc"), 4294967295)))', 'std::out_of_range'],
  ['binary::zero', '', 'to_string(binary::len(binary::zero(18446744073709551615)))', 'std::out_of_range'],
];
for (const [name, setup, expr, code] of TRAPS) {
  test(`${name} traps with ${code} instead of returning an Err in a plain slot (${expr.slice(0, 50)})`, () => {
    const { interp, trap } = both(setup, expr);
    assert.equal(interp.stdout, 'before\n');
    assert.notEqual(interp.status, 0);
    assert.match(trap, new RegExp(`runtime error \\[std\\] ${name}: .*\\(${code}\\)$`));
  });
}
test('a missing json key or index is still none, and in-range calls still work', () => {
  const setup = 'let ks: Vec<string> = Vec::from(["a"]); let vs: Vec<JsonValue> = Vec::from([json::null()]); let ws: Vec<JsonValue> = Vec::from([json::null()]);';
  const r = both(setup, 'to_string(core::is_none(json::get(json::obj(ks, vs), "b"))) + " " + to_string(core::is_none(json::at(json::arr(ws), 5))) + " " + string::format_int(-5, 4)');
  assert.equal(r.interp.stdout, 'before\ntrue true -005\nafter\n');
});
