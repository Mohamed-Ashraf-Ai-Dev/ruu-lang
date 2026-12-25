import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// read_text must not quietly repair bytes it cannot decode: a language that promises exact
// values cannot hand back a string with replacement characters where the file had something
// else. Invalid UTF-8 is an error value, and read_bytes is the way to get the bytes.
const dir = mkdtempSync(join(tmpdir(), 'ruu-utf8-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const src = `fn main() {
  match fs::read_text("payload.bin") {
    Result::Ok(s) => { print("ok " + to_string(string::byte_len(s))); }
    Result::Err(e) => { print(e.code); }
  }
}`;
writeFileSync(join(dir, 'prog.ruu'), src);
// No NUL in this fixture: a NUL has its own refusal (std::nul_in_string, tested below), and this
// test is about bytes that are not UTF-8 at all. Mixing the two would let one refusal stand in for
// the other and neither assertion would mean what its name says.
writeFileSync(join(dir, 'payload.bin'), Buffer.from([0xff, 0x10, 0x80, 0x7f]));

function both() {
  const interp = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'run', join(dir, 'prog.ruu')], { encoding: 'utf8', cwd: dir });
  const out = join(dir, 'build');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build', join(dir, 'prog.ruu'), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `compiles: ${b.stderr}`);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
  return { interp, js };
}

test('invalid UTF-8 is an error value on both backends, not repaired text', () => {
  const { interp, js } = both();
  assert.equal(interp.stdout.trim(), 'fs::not_utf8', interp.stderr);
  assert.equal(js.stdout.trim(), 'fs::not_utf8', js.stderr);
});

test('a NUL is std::nul_in_string on both backends, and it wins over an invalid byte', () => {
  writeFileSync(join(dir, 'payload.bin'), Buffer.from([0x00, 0xff, 0x10]));
  const { interp, js } = both();
  assert.equal(interp.stdout.trim(), 'std::nul_in_string', interp.stderr);
  assert.equal(js.stdout.trim(), 'std::nul_in_string', js.stderr);
});

test('valid UTF-8 still reads, and the two agree', () => {
  writeFileSync(join(dir, 'payload.bin'), 'hello');
  const { interp, js } = both();
  assert.equal(interp.stdout.trim(), 'ok 5');
  assert.equal(js.stdout.trim(), interp.stdout.trim());
});
