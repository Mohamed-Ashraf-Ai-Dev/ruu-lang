// The direct path end to end: a real JVM, the real compiler/backend/android_bridge.c, and a real Ruu
// program calling compiler/stdruu/androidapi.ruu. This is the only test that proves the JNI function
// tables, the (pointer, length) string convention, the malloc'd answer Ruu adopts, and that a batch
// of twelve mixed ops is one exchange with a failure in the middle that stays in its own slot.
//
// Host measurement only: a desktop JVM, not a phone. It says the path works and which of the two
// transports is cheaper; it says nothing about how fast ART will be.
//
// Skips, with a reason, when the machine has no Java compiler, no libjvm, no C compiler or no zig.
// RUU_JVM_LIB points at libjvm.so; RUU_ECJ is the ecj jar when there is no javac (same as
// tests/bridge_jvm.test.js); RUU_ZIG is the zig distribution (same as the llvm backend).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bridgeJava = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Bridge.java');
// Bridge.direct dispatches the network ops to Net, so the two compile together: a build of one
// without the other does not compile, which is what the wrapper's dex build does too.
const netJava = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/Net.java');
const bridgeC = join(root, 'compiler/backend/android_bridge.c');
const jvmhostC = join(root, 'tests/bridge_host/jvmhost.c');
const program = join(root, 'tests/bridge_host/direct.ruu');
const ruu = join(root, 'bin/ruu.js');

const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' }).status === 0;

function compiler() {
  if (has('javac')) return { cmd: 'javac', args: [] };
  const ecj = process.env.RUU_ECJ || '';
  if (ecj && existsSync(ecj) && has('java')) return { cmd: 'java', args: ['-jar', ecj] };
  return null;
}

test('the direct bridge answers a batch from Ruu in one in-process call', { timeout: 300000 }, (t) => {
  const jc = compiler();
  if (!jc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the direct-path test');
  const jvm = process.env.RUU_JVM_LIB || '';
  if (!jvm || !existsSync(jvm)) return t.skip('set RUU_JVM_LIB to a libjvm.so to run the direct-path test');
  if (!has('cc')) return t.skip('no C compiler here: the fixture links android_bridge.c into the program');

  const out = mkdtempSync(join(tmpdir(), 'ruu-bridge-host-'));
  try {
    const classes = join(out, 'classes');
    const buildJava = spawnSync(jc.cmd, [
      ...jc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', classes, bridgeJava, netJava,
    ], { encoding: 'utf8' });
    assert.equal(buildJava.status, 0, `compiling Bridge.java failed:\n${buildJava.stdout}${buildJava.stderr}`);

    // Same compiler on both sides of the C ABI, as docs/C_ABI.md requires: one allocator.
    const objs = [];
    for (const [src, name, extra] of [[bridgeC, 'android_bridge', ['-DRUU_BRIDGE_HOST']], [jvmhostC, 'jvmhost', []]]) {
      const o = join(out, `${name}.o`);
      const c = spawnSync('cc', ['-O2', '-c', ...extra, '-o', o, src], { encoding: 'utf8' });
      assert.equal(c.status, 0, `compiling ${name}.c failed:\n${c.stdout}${c.stderr}`);
      objs.push(o);
    }

    const bin = join(out, 'bin');
    const build = spawnSync(process.execPath, [
      ruu, 'build', program, '--backend=llvm', '--target=host',
      `--link=${objs[0]}`, `--link=${objs[1]}`, `--out=${bin}`,
    ], { encoding: 'utf8', env: process.env });
    assert.equal(build.status, 0, `building the Ruu program failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync(join(bin, 'program'), [], {
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, RUU_JVM_LIB: jvm, RUU_JVM_CLASSPATH: classes },
    });
    const log = String(run.stdout) + String(run.stderr);
    assert.equal(run.status, 0, `the program failed:\n${log.slice(-3000)}`);

    // The transport is the whole point: no request file, no poll.
    assert.match(log, /^transport=direct$/m, 'the bridge must be in use, not the file channel');

    // A batch of twelve mixed ops, answered in one exchange, in order.
    assert.match(log, /^batch_ops=12$/m);
    assert.match(log, /^batch_exchanges=1$/m);
    assert.match(log, /^op0 r=ff$/m);
    assert.match(log, /^op1 r=2147483647$/m);
    assert.match(log, /^op2 r=7$/m);
    assert.match(log, /^op3 r=true$/m);
    assert.match(log, /^op4 r=object h1$/m);
    // The failure stays in its own slot and the ops after it still answer correctly.
    assert.match(log, /^op5 r!androidapi::no_class:java\.lang\.NoSuchClass$/m);
    assert.match(log, /^op6 r=ffffffff$/m);
    assert.match(log, /^op7 r=9$/m);
    assert.match(log, /^op8 r=9000000000000$/m);
    assert.match(log, /^op9 r=0$/m);
    assert.match(log, /^op10 r=42$/m);
    assert.match(log, /^op11 r=2$/m);

    // A live object: a handle, a call on it, a release.
    assert.match(log, /^list_add r=true$/m);
    assert.match(log, /^list_size r=1$/m);
    assert.match(log, /^list_release=true$/m);

    // The signature op, which is what a program uses when it does not know the overloads.
    assert.match(log, /^signatures=n=1 \*toHexString\(int\):java\.lang\.String$/m);

    // A character outside the BMP crosses both ways: modified UTF-8 carries it as a surrogate pair
    // and the bridge converts on each side, so an emoji in a chat message is text and not a refusal.
    assert.match(log, /^non_bmp r=128512$/m);
    assert.match(log, /^non_bmp_back=x\u{1F600}y$/mu);

    // N calls, and the per-call number this test exists to report. The value is printed, not
    // asserted: it depends on the machine.
    const m = /^n_calls=20000 total_ms=\d+ us_per_call=(\d+)$/m.exec(log);
    assert.ok(m, `the N-call line is missing:\n${log.slice(-800)}`);
    t.diagnostic(`direct path from Ruu on this host: ${m[1]} us/call over 20000 calls`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// Step 2: one ring buffer, two producers. A listener fires on Android's thread; a call posted to the
// UI thread answers on the UI thread. Neither calls into Ruu. This asserts the part that is easy to
// claim and hard to get right: a burst of 1000 callbacks arrives complete, in order, with no drops
// and no duplicates, and the posted answers arrive in the order they were posted.
test('a listener burst and posted UI answers share one ring buffer, in order and without loss', { timeout: 300000 }, (t) => {
  const jc = compiler();
  if (!jc) return t.skip('no javac and no RUU_ECJ jar here: set one to run the events test');
  const jvm = process.env.RUU_JVM_LIB || '';
  if (!jvm || !existsSync(jvm)) return t.skip('set RUU_JVM_LIB to a libjvm.so to run the events test');
  if (!has('cc')) return t.skip('no C compiler here: the fixture links android_bridge.c into the program');

  const out = mkdtempSync(join(tmpdir(), 'ruu-bridge-events-'));
  try {
    const classes = join(out, 'classes');
    const sink = join(root, 'tests/bridge_host/fixture/Sink.java');
    const buildJava = spawnSync(jc.cmd, [
      ...jc.args, '-source', '1.8', '-target', '1.8', '-encoding', 'UTF-8', '-nowarn',
      '-d', classes, bridgeJava, netJava, sink,
    ], { encoding: 'utf8' });
    assert.equal(buildJava.status, 0, `compiling the bridge and the fixture failed:\n${buildJava.stdout}${buildJava.stderr}`);

    const objs = [];
    for (const [src, name, extra] of [[bridgeC, 'android_bridge', ['-DRUU_BRIDGE_HOST']], [jvmhostC, 'jvmhost', []]]) {
      const o = join(out, `${name}.o`);
      const c = spawnSync('cc', ['-O2', '-c', ...extra, '-o', o, src], { encoding: 'utf8' });
      assert.equal(c.status, 0, `compiling ${name}.c failed:\n${c.stdout}${c.stderr}`);
      objs.push(o);
    }

    const bin = join(out, 'bin');
    const build = spawnSync(process.execPath, [
      ruu, 'build', join(root, 'tests/bridge_host/events.ruu'), '--backend=llvm', '--target=host',
      `--link=${objs[0]}`, `--link=${objs[1]}`, `--out=${bin}`,
    ], { encoding: 'utf8', env: process.env });
    assert.equal(build.status, 0, `building the events program failed:\n${build.stdout}${build.stderr}`);

    const run = spawnSync(join(bin, 'program'), [], {
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, RUU_JVM_LIB: jvm, RUU_JVM_CLASSPATH: classes },
    });
    const log = String(run.stdout) + String(run.stderr);
    assert.equal(run.status, 0, `the events program failed:\n${log.slice(-3000)}`);

    assert.match(log, /^transport=direct$/m);
    // The proxy exists and is attached by name, without any Java written for this listener.
    assert.match(log, /^watch=h\d+$/m, 'the proxy must be a handle');
    // Posted calls answer on the poster's thread, in the order they were posted.
    assert.match(log, /^answers=3 ids=1,2,3 texts=ff,7,10$/m);
    // 1001 callbacks: one fire, then a burst of 1000, complete and in order.
    assert.match(log, /^listener=1001 first=hello last=b999 out_of_order=0$/m);
    assert.match(log, /^dropped=0$/m);
    // Nothing is delivered twice.
    assert.match(log, /^second_drain=0$/m);
    // No Activity in this fixture, so a permission request says so instead of waiting for a dialog
    // that will never appear.
    assert.match(log, /^perm!androidapi::internal:no_permission_host$/m);
    // And the drain says so if it ever fails: an empty list alone cannot tell "nothing happened"
    // from "the wrapper does not understand q".
    assert.match(log, /^events_error=$/m);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
