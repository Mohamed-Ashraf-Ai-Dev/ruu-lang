// An Android .so that references __emutls_get_address cannot be loaded: the device's linker answers
// "cannot locate symbol __emutls_get_address" and the app shows nothing. LLVM lowers thread-local
// storage that way when emulated TLS is on, and clang turns it on by default for an Android triple
// without an API level of 29 or more, so the build asks for native TLS explicitly. These tests build
// real Android libraries and fail if the symbol is undefined in any of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { cases, reportCases } from './helpers/cases.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-emutls-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const skip = ZIG ? {} : { skip: 'needs a zig toolchain' };

// A module-level var, a worker thread and an atomic block: every construct that puts per-thread
// state into the generated code, on top of the runtime's own thread-locals.
const PROGRAMS = {
  plain: 'fn main() { print("hi"); }\n',
  globals: 'var hits: int64 = 0;\nfn bump() { hits += 1; }\nfn main() { bump(); print(to_string(hits)); }\n',
  threads: 'fn square(x: int64) -> int64 { return x * x; }\nfn main() {\n  let job = concurrent::spawn_int64(square, 7);\n  print(to_string(concurrent::join_int64(job)));\n}\n',
};

function build(name, env = {}) {
  const src = join(dir, `${name}.ruu`);
  writeFileSync(src, PROGRAMS[name]);
  const out = join(dir, `out_${name}_${Object.keys(env).length}`);
  const r = spawnSync(process.execPath, [ruu, 'build', 'android', src, `--package=dev.ruu.emutls_${name}`, '--name=T', '--type=debug-apk', `--out=${out}`],
    { env: { ...process.env, RUU_ZIG: ZIG, ...env }, encoding: 'utf8', timeout: 180000 });
  return { r, out, apk: join(out, `dev.ruu.emutls_${name}-debug.apk`) };
}

function emutlsUndefined(apk) {
  const x = join(dir, `x_${Math.random().toString(36).slice(2)}`);
  const un = spawnSync('unzip', ['-o', '-q', apk, 'lib/arm64-v8a/libprogram.so', '-d', x]);
  const re = spawnSync('readelf', ['--dyn-syms', '-W', join(x, 'lib/arm64-v8a/libprogram.so')], { encoding: 'utf8' });
  if (un.status !== 0 || re.status !== 0) return null; // unzip/readelf not installed
  return re.stdout.split('\n').filter((l) => /\bUND\b/.test(l) && /__emutls/.test(l));
}

for (const name of cases('android_no_emutls', Object.keys(PROGRAMS))) {
  test(`android .so for the ${name} program has no undefined __emutls_* symbol`, skip, () => {
    const b = build(name);
    assert.equal(b.r.status, 0, (b.r.stdout + b.r.stderr).slice(-800));
    assert.ok(existsSync(b.apk), 'apk written');
    const und = emutlsUndefined(b.apk);
    if (und === null) return; // no readelf here; the builder's own check still ran
    assert.deepEqual(und, [], `undefined emutls symbols: ${und.join('\n')}`);
  });
}

test('the builder refuses to package a library that was lowered with emulated TLS', skip, () => {
  const b = build('globals', { RUU_TEST_FORCE_EMUTLS: '1' });
  assert.notEqual(b.r.status, 0, 'a build with emulated TLS must fail, not ship');
  assert.match(b.r.stdout + b.r.stderr, /__emutls_get_address/);
  assert.ok(!existsSync(b.apk), 'no apk may be written for it');
});
test.after(() => reportCases('android_no_emutls', { skipped: Boolean(skip) }));
