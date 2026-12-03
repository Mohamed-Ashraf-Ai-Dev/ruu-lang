// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// String and bytes channels: the interpreter, Node js and native llvm must print the same output and the
// same exit code and trap text for each program (wasm has no threads and refuses concurrent:: by name).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-payload-native-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const sh = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', timeout: 110000 });
const clean = (t) => t.replace(/\(node:\d+\)[^\n]*\n|\(Use `node[^\n]*\n/g, '');
function runAll(name, src) {
  const file = join(dir, name + '.ruu');
  writeFileSync(file, src);
  const out = { interp: sh(process.execPath, ['bin/ruu.js', 'run', file]) };
  const j = sh(process.execPath, ['bin/ruu.js', 'build', file, '--backend=js', `--out=${join(dir, name + '-js')}`]);
  assert.equal(j.status, 0, j.stderr);
  out.js = sh(process.execPath, [join(dir, name + '-js', 'program.mjs')]);
  if (process.env.RUU_ZIG) {
    const l = sh(process.execPath, ['bin/ruu.js', 'build', file, '--backend=llvm', `--out=${join(dir, name + '-ll')}`]);
    assert.equal(l.status, 0, l.stderr);
    out.llvm = sh(join(dir, name + '-ll', 'program'), []);
  }
  return out;
}
function same(name, src, stdout, status, errRe) {
  test(name, () => {
    const all = runAll(name.replace(/\W+/g, '_'), src);
    for (const [b, r] of Object.entries(all)) {
      assert.equal(r.stdout, stdout, `${b} stdout`);
      assert.equal(r.status, status, `${b} exit code: ${clean(r.stderr)}`);
      if (errRe) assert.match(clean(r.stderr), errRe, `${b} stderr`);
      else assert.equal(clean(r.stderr), '', `${b} stderr`);
    }
    const base = all.interp;
    for (const [b, r] of Object.entries(all)) assert.equal(clean(r.stderr).replace(/^.*?(?=\[|runtime)/, ''), clean(base.stderr).replace(/^.*?(?=\[|runtime)/, ''), `${b} trap text equals the interpreter's`);
  });
}

same('200 messages through a capacity-4 string channel with a producer worker',
  'fn prod(s: SenderString) -> int64 { var i: int64 = 0; while i < 200 { concurrent::send_string(s, "msg-" + to_string(i)); i += 1; } return i; }\n' +
  'fn main() { let (s, r) = concurrent::channel_string(4); let h = concurrent::spawn_sender_string(prod, s); var i: int64 = 0; var ok: int64 = 0; while i < 200 { let m = concurrent::recv_string(r); if m == "msg-" + to_string(i) { ok += 1; } i += 1; } print(to_string(ok)); print(to_string(concurrent::join_int64(h))); concurrent::close_receiver_string(r); }\n',
  '200\n200\n', 0);

same('byte budget blocks senders and drains in order',
  // 40000-byte messages: only one fits in the 64 KiB ring at a time, although the count capacity is 60.
  'fn prod(s: SenderBytes) -> int64 { var i: int64 = 0; while i < 12 { concurrent::send_bytes(s, binary::zero(40000)); i += 1; } return i; }\n' +
  'fn main() { let (s, r) = concurrent::channel_bytes(60); let h = concurrent::spawn_sender_bytes(prod, s); var n: int64 = 0; var total: int64 = 0; while n < 12 { let b = concurrent::recv_bytes(r); total += binary::len(b) as int64; n += 1; } print(to_string(total)); print(to_string(concurrent::join_int64(h))); concurrent::close_receiver_bytes(r); }\n',
  '480000\n12\n', 0);

same('try_send reports a full byte budget',
  'fn main() { let (s, r) = concurrent::channel_bytes(60); print(to_string(concurrent::try_send_bytes(s, binary::zero(40000)))); print(to_string(concurrent::try_send_bytes(s, binary::zero(40000)))); print(to_string(concurrent::try_send_bytes(s, binary::zero(10)))); let a = concurrent::recv_bytes(r); print(to_string(binary::len(a) as int64)); print(to_string(concurrent::try_send_bytes(s, binary::zero(40000)))); concurrent::close_sender_bytes(s); concurrent::close_receiver_bytes(r); }\n',
  'true\nfalse\ntrue\n40000\ntrue\n', 0);

same('a consumer worker receives strings and returns their total length',
  'fn cons(r: ReceiverString) -> int64 { var t: int64 = 0; var i: int64 = 0; while i < 30 { let m = concurrent::recv_string(r); t += len(m) as int64; i += 1; } return t; }\n' +
  'fn main() { let (s, r) = concurrent::channel_string(2); let h = concurrent::spawn_receiver_string(cons, r); var i: int64 = 0; while i < 30 { concurrent::send_string(s, "héllo"); i += 1; } print(to_string(concurrent::join_int64(h))); concurrent::close_sender_string(s); }\n',
  '150\n', 0);

same('the empty string and empty bytes survive the channel',
  'fn main() { let (s, r) = concurrent::channel_string(2); concurrent::send_string(s, ""); let a = concurrent::recv_string(r); print("[" + a + "]"); let (s2, r2) = concurrent::channel_bytes(2); concurrent::send_bytes(s2, binary::zero(0)); print(to_string(binary::len(concurrent::recv_bytes(r2)) as int64)); concurrent::close_sender_string(s); concurrent::close_receiver_string(r); concurrent::close_sender_bytes(s2); concurrent::close_receiver_bytes(r2); }\n',
  '[]\n0\n', 0);

same('a worker that traps on an oversized message fails at the join',
  'fn big(s: SenderBytes) -> int64 { concurrent::send_bytes(s, binary::zero(70000)); return 1; }\n' +
  'fn main() { let (s, r) = concurrent::channel_bytes(1); let h = concurrent::spawn_sender_bytes(big, s); print(to_string(concurrent::join_int64(h))); concurrent::close_receiver_bytes(r); }\n',
  '', 1, /exceeds the channel limit of 65532 bytes/);

same('recv after every sender closed traps',
  'fn main() { let (s, r) = concurrent::channel_string(1); concurrent::send_string(s, "a"); concurrent::close_sender_string(s); print(concurrent::recv_string(r)); print(concurrent::recv_string(r)); }\n',
  'a\n', 1, /sender disconnected/);

same('spawn_string and spawn_bytes get an owned copy',
  'fn f(x: string) -> int64 { return len(x) as int64; }\nfn g(x: bytes) -> int64 { return binary::len(x) as int64; }\n' +
  'fn main() { var t = "abc"; let h = concurrent::spawn_string(f, t); t = t + "defg"; print(to_string(concurrent::join_int64(h))); print(to_string(len(t))); let k = concurrent::spawn_bytes(g, binary::zero(9)); print(to_string(concurrent::join_int64(k))); }\n',
  '3\n7\n9\n', 0);
