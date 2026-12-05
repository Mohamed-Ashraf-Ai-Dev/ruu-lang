import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// fs::read_range(path, offset, len) is the call the font fallback needs: a 18.7 MB font collection
// is read in windows (the face table, then one face's tables), never whole. Its contract, which
// every backend must agree on:
//   - at most len bytes starting at offset;
//   - a window that runs past the end returns what is there, never an error (a parser walking a
//     table reads its last record with a full-size window);
//   - an offset at or past the end returns empty;
//   - negative offset or len, or a len above the cap, is std::bad_arg;
//   - a missing file is the same error read_bytes gives.
// The interpreter and the llvm backend are compared on the same program, so a divergence fails.

const dir = mkdtempSync(join(tmpdir(), 'ruu-range-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// 100 bytes: 0x00..0x63, so a hex dump says exactly which bytes came back and from where.
const data = Buffer.from(Array.from({ length: 100 }, (_, i) => i));
writeFileSync(join(dir, 'data.bin'), data);

const PROGRAM = `fn show(tag: string, r: Result<bytes>) {
  match r {
    Ok(b) => { print(tag + " ok len=" + to_string(binary::len(b) as int64) + " hex=" + crypto::to_hex(b)); }
    Err(e) => { print(tag + " err=" + e.code); }
  }
}

fn main() {
  show("head", fs::read_range("data.bin", 0, 10));
  show("mid", fs::read_range("data.bin", 5, 5));
  show("tail", fs::read_range("data.bin", 95, 10));
  show("at_end", fs::read_range("data.bin", 100, 10));
  show("past", fs::read_range("data.bin", 200, 10));
  show("zero", fs::read_range("data.bin", 0, 0));
  show("one", fs::read_range("data.bin", 99, 1));
  show("neg_off", fs::read_range("data.bin", -1, 5));
  show("neg_len", fs::read_range("data.bin", 0, -5));
  show("huge", fs::read_range("data.bin", 0, 70000000));
  show("missing", fs::read_range("nope.bin", 0, 4));
}
`;
const prog = join(dir, 'range.ruu');
writeFileSync(prog, PROGRAM);

const EXPECTED = [
  'head ok len=10 hex=00010203040506070809',
  'mid ok len=5 hex=0506070809',
  'tail ok len=5 hex=5f60616263',
  'at_end ok len=0 hex=',
  'past ok len=0 hex=',
  'zero ok len=0 hex=',
  'one ok len=1 hex=63',
  'neg_off err=std::bad_arg',
  'neg_len err=std::bad_arg',
  'huge err=std::bad_arg',
  'missing err=fs::not_found',
];

test('the interpreter reads windows with the documented contract', () => {
  const r = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'run', prog], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED);
});

const zig = process.env.RUU_ZIG;
test('the llvm backend reads the same windows', { skip: !zig || !existsSync(zig) ? 'set RUU_ZIG to the zig binary' : false }, () => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', prog, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const bin = join(out, 'program');
  const r = spawnSync(bin, [], { encoding: 'utf8', cwd: dir, timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED, 'llvm must agree with the interpreter byte for byte');
});

test('the js backend reads the same windows', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), 'build', prog, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), EXPECTED, 'the js backend must agree with the interpreter byte for byte');
});

test('read_range needs the same fs.read capability as read_bytes', () => {
  const src = readFileSync(new URL('../compiler/audit/native-use.js', import.meta.url), 'utf8');
  assert.match(src, /'fs::read_range': 'fs\.read'/);
  const sigs = readFileSync(new URL('../std/signatures.js', import.meta.url), 'utf8');
  assert.match(sigs, /'fs::read_range': \{ params: \['string', 'int64', 'int64'\], ret: 'Result<bytes>' \}/);
});
