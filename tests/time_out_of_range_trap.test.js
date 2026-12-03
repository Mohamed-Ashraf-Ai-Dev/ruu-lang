import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The time natives that return a plain string, int64 or bool must trap, not hand an Err Result
// back in that slot, when an instant is outside 0000..9999. Interpreter and js trap the same.
const dir = mkdtempSync(join(tmpdir(), 'ruu-time-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8' });
let n = 0;
function both(src) {
  const p = join(dir, `p${n++}.ruu`);
  writeFileSync(p, src);
  const interp = run([RUU, 'run', p]);
  const out = join(dir, `o${n}`);
  const b = run([RUU, 'build', p, '--backend=js', `--out=${out}`]);
  assert.equal(b.status, 0, `js compiles it: ${b.stderr}`);
  const js = run([join(out, 'program.mjs')]);
  assert.equal(js.stdout, interp.stdout, 'stdout');
  assert.equal(js.status, interp.status, 'exit code');
  const at = (t) => (String(t).match(/([^/\\]+:\d+:\d+: runtime error.*)/) ?? [])[1] ?? null;
  assert.equal(at(js.stderr), at(interp.stderr), 'trap text and position');
  return { interp, trap: at(interp.stderr) };
}
const HI = '253402300800000';
const LO = '-62167219200001 ';
const CASES = [
  ['format_iso', `time::format_iso(${HI})`], ['format_iso', `time::format_iso(${LO.trim()})`],
  ['format_date', `time::format_date(${HI})`],
  ['format_time', `time::format_time(${HI})`],
  ['format_month_name', `time::format_month_name(${HI})`],
  ['weekday', `time::weekday(${HI})`],
  ['diff_millis', `to_string(time::diff_millis(${HI}, 0))`], ['diff_millis', `to_string(time::diff_millis(0, ${HI}))`],
  ['days_between', `to_string(time::days_between(${HI}, 0))`],
  ['is_leap_year', 'to_string(time::is_leap_year(10000))'],
];
for (const [name, expr] of CASES) {
  test(`${name} traps with time::out_of_range (${expr})`, () => {
    const { interp, trap } = both(`fn main() {\n  print("before");\n  print(${expr});\n  print("after");\n}\n`);
    assert.equal(interp.stdout, 'before\n');
    assert.notEqual(interp.status, 0);
    assert.ok(trap, 'a located runtime error');
    assert.match(trap, new RegExp(`^p\\d+\\.ruu:3:\\d+: runtime error \\[std\\] time::${name}: .*\\(time::out_of_range\\)$`));
  });
}
test('in-range instants at both edges still work, and Result-returning time natives still return Err', () => {
  const { interp } = both(`fn main() {
  print(time::format_iso(253402300799999));
  print(time::format_iso(-62167219200000));
  print(time::weekday(0));
  print(to_string(time::is_leap_year(2024)));
  print(to_string(time::diff_millis(5000, 2000)));
  let r = time::add_millis(253402300799999, 1);
  print(to_string(core::is_err(r)));
}
`);
  assert.equal(interp.stdout, '9999-12-31T23:59:59.999Z\n0000-01-01T00:00:00.000Z\nThursday\ntrue\n3000\ntrue\n');
  assert.equal(interp.status, 0);
});

const BAD = [
  ['replace', 'string::replace("abc", "", "x")'],
  ['replace_all', 'string::replace_all("abc", "", "x")'],
  ['pad_left', 'string::pad_left("abc", 6, "")'],
  ['pad_left', 'string::pad_left("abc", 6, "ab")'],
  ['pad_right', 'string::pad_right("abc", 6, "")'],
  ['pad_right', 'string::pad_right("abc", 6, "ab")'],
];
for (const [name, expr] of BAD) {
  test(`${name} traps with std::bad_arg (${expr})`, () => {
    const { interp, trap } = both(`fn main() {\n  print("before");\n  print(${expr});\n  print("after");\n}\n`);
    assert.equal(interp.stdout, 'before\n');
    assert.notEqual(interp.status, 0);
    assert.match(trap, new RegExp(`^p\\d+\\.ruu:3:\\d+: runtime error \\[std\\] string::${name}: .*\\(std::bad_arg\\)$`));
  });
}
test('valid replace and pad calls still return their strings', () => {
  const { interp } = both(`fn main() {
  print(string::replace("aXa", "a", "b"));
  print(string::replace_all("aXa", "a", "b"));
  print(string::pad_left("7", 3, "0"));
  print(string::pad_right("7", 3, "é"));
}
`);
  assert.equal(interp.stdout, 'bXa\nbXb\n007\n7éé\n');
});
