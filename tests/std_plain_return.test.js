import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A std function whose signature returns a plain type (not a Result, `any` or unit) cannot hand
// an Err Result back in that slot. The std layer still returns the Err; the interpreter and the
// js runtime turn it into a located trap at the call site. Both keep a literal VALUE_ONLY list,
// so these tests check that the list is exactly the plain-returning functions in
// std/signatures.js, and that each function found to leak an Err traps the same on both.
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function plainReturning() {
  const names = [];
  for (const m of read('std/signatures.js').matchAll(/^  '([a-z0-9]+::[a-z_0-9]+)': \{ params: \[[^\]]*\], ret: '([^']*)' \}/gm)) {
    if (m[2].startsWith('Result<') || m[2] === 'any' || m[2] === '()') continue;
    names.push(m[1]);
  }
  return names.sort();
}
function listedIn(file) {
  const m = /const VALUE_ONLY = new Set\(\[([^\]]*)\]\);/.exec(read(file));
  assert.ok(m, `${file} has a VALUE_ONLY list`);
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
}

test('the interpreter VALUE_ONLY list is exactly the plain-returning std functions', () => {
  assert.deepEqual(listedIn('compiler/interpreter/interpreter.js'), plainReturning());
});
test('the js runtime VALUE_ONLY list is exactly the plain-returning std functions', () => {
  assert.deepEqual(listedIn('compiler/backend/runtime.js'), plainReturning());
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
