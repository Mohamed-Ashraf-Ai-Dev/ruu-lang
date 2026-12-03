import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-errh-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', p], { encoding: 'utf8' });
  return { out: r.stdout.trim(), err: r.stderr.trim(), status: r.status };
}

test('core::error_code and core::error_message accept a bound error from a match arm', () => {
  const r = run(`fn main() {
  match string::parse_int("abc") {
    Result::Ok(n) => { print(to_string(n)); }
    Result::Err(e) => {
      print(core::error_code(e));
      print(core::error_message(e));
    }
  }
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'std::bad_number\n"abc" is not an integer');
});

test('the same helpers accept the whole Result', () => {
  const r = run(`fn main() {
  let r = core::err("bad", "went wrong");
  print(core::error_code(r) + "/" + core::error_message(r));
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'bad/went wrong');
});

test('a bound error exposes code and message as fields too', () => {
  const r = run(`fn main() {
  match string::parse_int("abc") {
    Result::Ok(n) => { print(to_string(n)); }
    Result::Err(e) => { print(e.code + " " + e.message); }
  }
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, 'std::bad_number "abc" is not an integer');
});
