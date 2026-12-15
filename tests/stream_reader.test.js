// stream:: - a reader that walks a file a chunk at a time, so a file larger than memory can be read
// line by line.
//
// The fixture is generated here from a seed rather than committed: a 4 MB file in the repository is a
// 4 MB clone, and a committed fixture cannot be made larger later without rewriting history. The
// program prints a summary and the test asserts it, so a reader that loses a line, duplicates one at a
// chunk boundary, or splits a multi-byte character shows up as a number that moved.
//
// "It did not run out of memory" is not evidence, so the proof has two halves: the streamed pass and a
// whole-file pass over the same bytes must agree on the line count and on a checksum of every line, and
// the reader's own largest held chunk must stay at the chunk size while the file is a thousand times
// larger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { crc32 } from 'node:zlib';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const root = new URL('..', import.meta.url).pathname;
// Inside the tree so `import stream;` resolves, and not named stream.ruu: a program named after the
// module it imports resolves to itself and finds no exports.
const dir = mkdtempSync(join(root, 'tests', '.stm-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// A deterministic body: 100k lines of 20 to 60 bytes, every 1000th line carrying a two-byte and a
// four-byte character so the chunk boundary lands inside a character on a regular basis.
const LINES = 100000;
const CHUNK = 4096;
const parts = [];
let seed = 12345;
const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
for (let i = 0; i < LINES; i++) {
  const len = 20 + (next() % 41);
  let body = '';
  while (body.length < len) body += String.fromCharCode(97 + (next() % 26));
  if (i % 1000 === 0) body = body.slice(0, 10) + 'é😀' + body.slice(10);
  parts.push(body);
}
const big = parts.join('\n') + '\n';
const bigPath = join(dir, 'big.txt');
writeFileSync(bigPath, big);
const bigBytes = statSync(bigPath).size;
// The same checksum the Ruu program computes, worked out here from the lines this test wrote. Without
// it the test would only prove that two Ruu paths agree with each other, which is not the same as
// agreeing with the file.
let wantCrc = 0n;
for (const line of parts) wantCrc = (wantCrc * 31n + BigInt(crc32(Buffer.from(line, 'utf8')))) % 1000000007n;

const SMALL = `import stream;
import binio;
fn lines_of(path: string, chunk: int64) -> string {
  var r = stream::open_with(path, chunk);
  var out = "";
  while true {
    let line = stream::read_line(&mut r);
    match line { some(s) => { out = out + "[" + s + "]"; } none => { break; } }
  }
  return to_string(stream::count(&r)) + " " + out + " max=" + to_string(stream::max_chunk(&r)) + " longest=" + to_string(stream::longest(&r)) + " failed=" + to_string(stream::failed(&r));
}
fn summary(path: string, chunk: int64) -> string {
  var r = stream::open_with(path, chunk);
  while true {
    let line = stream::read_line(&mut r);
    match line { some(s) => {} none => { break; } }
  }
  return to_string(stream::count(&r)) + " max=" + to_string(stream::max_chunk(&r)) + " failed=" + to_string(stream::failed(&r));
}
// A checksum over every line, so a line that changes, moves or disappears moves the number.
fn crc_sum(path: string, chunk: int64) -> string {
  var r = stream::open_with(path, chunk);
  var crc: int64 = 0;
  var bytes: int64 = 0;
  while true {
    let line = stream::read_line(&mut r);
    match line {
      some(s) => {
        crc = (crc * 31 + (binio::crc32(binary::from_utf8(s)) as int64)) % 1000000007;
        bytes = bytes + (string::byte_len(s) as int64);
      }
      none => { break; }
    }
  }
  return to_string(stream::count(&r)) + " " + to_string(bytes) + " " + to_string(crc) + " max=" + to_string(stream::max_chunk(&r)) + " failed=" + to_string(stream::failed(&r));
}
// The same checksum from the whole file in memory: the reference the streamed pass is measured against.
fn crc_sum_in_memory(path: string) -> string {
  let text = match fs::read_text(path) { Ok(t) => { t } Err(e) => { return "unreadable"; } };
  let lines = string::lines(text);
  var crc: int64 = 0;
  var bytes: int64 = 0;
  var i: uint64 = 0;
  while i < lines.len() {
    let s = lines[i];
    crc = (crc * 31 + (binio::crc32(binary::from_utf8(s)) as int64)) % 1000000007;
    bytes = bytes + (string::byte_len(s) as int64);
    i = i + 1;
  }
  return to_string(lines.len() as int64) + " " + to_string(bytes) + " " + to_string(crc);
}
fn main() {
  let d = "${dir}";
  fs::write_text(d + "/lf.txt", "a\\nb\\n");
  fs::write_text(d + "/empty.txt", "");
  fs::write_text(d + "/tail.txt", "a\\nb");
  fs::write_text(d + "/crlf.txt", "x\\r\\ny\\r\\n");
  fs::write_text(d + "/greek.txt", "aaaαβγ\\nδε\\n");
  fs::write_text(d + "/long.txt", "aaaaaaaaaaaa\\nbb\\n");
  fs::write_text(d + "/bad.txt", "ok\\n");
  print(lines_of(d + "/lf.txt", 64));
  print(lines_of(d + "/empty.txt", 64));
  print(lines_of(d + "/tail.txt", 64));
  print(lines_of(d + "/crlf.txt", 64));
  // The chunk boundary falls inside the third Greek letter here: 3 ASCII bytes then 2+2+2.
  print(lines_of(d + "/greek.txt", 8));
  print(lines_of(d + "/greek.txt", 64));
  // A line longer than the chunk has to be assembled across two fills.
  print(lines_of(d + "/long.txt", 8));
  // A chunk below the minimum is refused rather than read one byte at a time.
  print(lines_of(d + "/lf.txt", 4));
  // A file that is not UTF-8 fails loudly instead of yielding replacement characters: the chunks that
  // decode are delivered, and the chunk holding the bad byte is refused rather than replaced.
  var badbody = "";
  var b: int64 = 0;
  while b < 70 { badbody = badbody + "ok\\n"; b = b + 1; }
  let bad = binary::concat(binary::from_utf8(badbody), binary::u8(255 as uint8));
  match fs::write_bytes(d + "/bad.txt", bad) { Ok(u) => {} Err(e) => { print("write failed"); } }
  print(summary(d + "/bad.txt", 64));
  print("each=" + to_string(stream::each_line(d + "/lf.txt", |s: string| { print("cb:" + s); })) + " count=" + to_string(stream::count_lines(d + "/lf.txt")));
  print(crc_sum(d + "/big.txt", ${CHUNK}));
  print(crc_sum_in_memory(d + "/big.txt"));
}
`;

const WANT = [
  '2 [a][b] max=4 longest=1 failed=false',
  '0  max=0 longest=0 failed=false',
  '2 [a][b] max=3 longest=1 failed=false',
  '2 [x][y] max=6 longest=1 failed=false',
  '2 [aaaαβγ][δε] max=8 longest=9 failed=false',
  '2 [aaaαβγ][δε] max=15 longest=9 failed=false',
  '2 [aaaaaaaaaaaa][bb] max=8 longest=12 failed=false',
  '0  max=0 longest=0 failed=true',
  '64 max=64 failed=true',
  'cb:a',
  'cb:b',
  'each=2 count=2',
  `__STREAM__ ${bigBytes} __CRC__ max=${CHUNK} failed=false`,
  `__MEMORY__ ${bigBytes} __CRC__`,
].join('\n');

for (const backend of ['js', 'llvm']) {
  test(`stream reads a large file a chunk at a time on ${backend}`, (t) => {
    if (backend === 'llvm' && !process.env.RUU_ZIG) return t.skip('RUU_ZIG is not set: no llvm toolchain in this environment');
    const f = join(dir, 'prog.ruu');
    writeFileSync(f, SMALL);
    const out = join(dir, `prog-${backend}`);
    const b = spawnSync(process.execPath, [ruu, 'build', f, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(b.status, 0, b.stderr);
    const cmd = backend === 'js' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
    const r = spawnSync(cmd[0], cmd[1], { encoding: 'utf8', timeout: 240000, cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const got = r.stdout.trim().split('\n');
    assert.equal(got.length, WANT.split('\n').length, r.stdout);

    const want = WANT.split('\n');
    // The two big-file lines carry numbers this test cannot know until the program has run, so they are
    // checked against each other and against the fixture rather than against a literal: the streamed
    // count, byte total and checksum must equal the whole-file pass, and the line count and size must be
    // what this test wrote.
    const stream = /^(\d+) (\d+) (\d+) max=(\d+) failed=(false|true)$/.exec(got[got.length - 2]);
    const memory = /^(\d+) (\d+) (\d+)$/.exec(got[got.length - 1]);
    assert.ok(stream, got[got.length - 2]);
    assert.ok(memory, got[got.length - 1]);
    assert.equal(stream[1], String(LINES), 'streamed line count');
    // A line comes back without its "\n", so the byte total is the file size minus one newline per
    // line - the fixture ends with a newline, so there is no extra one to account for.
    assert.equal(stream[2], String(bigBytes - LINES), 'streamed byte total');
    assert.equal(stream[1], memory[1], 'streamed and in-memory line counts agree');
    assert.equal(stream[2], memory[2], 'streamed and in-memory byte totals agree');
    assert.equal(stream[3], memory[3], 'streamed and in-memory checksums agree');
    assert.equal(stream[3], String(wantCrc), 'the streamed checksum is the checksum of the lines this test wrote');
    assert.equal(stream[4], String(CHUNK), 'the largest held chunk is the chunk size, not the file size');
    assert.equal(stream[5], 'false', 'the reader did not fail');

    for (let i = 0; i < want.length - 2; i++) {
      assert.equal(got[i], want[i], `line ${i + 1}`);
    }
  });
}
