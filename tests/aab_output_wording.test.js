// The build's own output must name the artifact it wrote.
//
// `ruu build android --type=release-aab` produced a correct bundle and then printed
// "apk built: <path>.aab" and "apk: native libraries ...". The artifact was right and the two words
// were wrong, so a reader who trusts the output believes they got an APK - the same failure as any
// other label that does not match its content. These tests assert the words for every --type, both
// ways: a bundle says aab, an APK says apk.
//
// The native compile is stubbed (see aab_options.test.js): the messages, the zip and the signatures
// are the real code, the llvm emit is not, so this runs on a machine with no zig.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildAndroid, androidBuildArgs, builtLine, keygen } from '../compiler/backend/apk/build_android.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-words-'));
const FAKE_SO = Buffer.from('a stand-in for the arm64 library the llvm backend emits\n');
const ks = join(dir, 'ks.json');
keygen({ out: ks, alias: 'debug', cn: 'Ruu Test' });
keygen({ out: ks, alias: 'release', cn: 'Ruu Test' });
const appFile = join(dir, 'main.ruu');
writeFileSync(appFile, 'fn main() { print("hi"); }\n');

// type -> the word in the output, the path suffix the artifact carries, and the title-case form.
const TYPES = [
  ['debug-apk', 'apk', '-debug.apk', 'APK'],
  ['release-apk', 'apk', '-release.apk', 'APK'],
  ['release-aab', 'aab', '-release.aab', 'AAB'],
];

function build(type, emit) {
  const logs = [];
  const r = buildAndroid(androidBuildArgs({
    appFile, pkg: 'dev.ruu.words', label: 'Words', type, outDir: join(dir, `out-${type}`),
    keystorePath: ks,
    compileFileToIr: () => ({ optimized: { env: { fns: new Map([['main', {}]]) } } }),
    getBackend: () => ({
      available: () => ({ ok: true }),
      emit: emit ?? (() => ({ files: [{ path: 'libprogram.so', contents: FAKE_SO }] })),
    }),
    projectFor: async () => ({}),
    capabilityErrors: async () => [],
    loadFile: () => ({ modules: new Map([['main', { file: appFile }]]) }),
    capList: () => [],
    log: (m) => logs.push(m),
  }));
  return r.then((result) => ({ r: result, logs }));
}

// The line the CLI prints, from the same function both of its call sites use.
test('the built line names an AAB as an aab and an APK as an apk', async () => {
  for (const [type, word, suffix] of TYPES) {
    const { r } = await build(type);
    assert.ok(r.outPath.endsWith(suffix), `${type} writes ${suffix}, got ${r.outPath}`);
    const line = builtLine(r);
    assert.match(line, new RegExp(`^${word} built: `), `${type} must start its line with "${word} built:"`);
    assert.ok(line.includes(r.outPath), `${type} must name the path it wrote: ${line}`);
    assert.ok(line.includes(`sha256 ${r.sha256}`), `${type} must name the digest: ${line}`);
    // The wrong word cannot survive in either direction: a bundle is never called an APK, and an APK
    // line that stopped saying apk would fail the match above.
    assert.equal(/apk/i.test(line), word === 'apk', `${type} printed "${line.trim()}"`);
  }
});

// Every other message on the build path that names the artifact, not only the two that were wrong.
test('the build log calls a bundle a bundle everywhere it names the artifact', async () => {
  for (const [type, word, , title] of TYPES) {
    const { logs } = await build(type);
    const native = logs.filter((l) => /native librar(y|ies)/.test(l));
    assert.equal(native.length, 1, `${type} must report its native libraries once: ${logs.join(' | ')}`);
    assert.equal(native[0], `${word}: native libraries for arm64-v8a, x86_64`, `${type} printed "${native[0]}"`);
    for (const l of logs) assert.equal(/apk/i.test(l), word === 'apk', `${type} printed "${l}"`);
    // The same line when the second ABI is missing, which names the artifact twice.
    const { logs: missing } = await build(type, (unit, o) => {
      if (o.target === 'x86_64-linux-android') {
        const e = new Error('no prebuilt stb_image archive for this target');
        e.name = 'UnsupportedByBackend';
        throw e;
      }
      return { files: [{ path: 'libprogram.so', contents: FAKE_SO }] };
    });
    const note = missing.find((l) => /no x86_64 native library/.test(l));
    assert.ok(note, `${type} must say which ABI it could not include: ${missing.join(' | ')}`);
    assert.match(note, new RegExp(`^${word}: no x86_64 native library`), `${type} printed "${note}"`);
    assert.ok(note.includes(`the ${title} carries arm64-v8a only`), `${type} printed "${note}"`);
  }
});

// The CLI has two call sites for the built line (a loose entry and a project zip). Both must go
// through builtLine: a literal in bin/ruu.js is how the bundle came to be announced as an APK, and
// no test above can see a string the CLI writes itself.
test('the CLI prints the artifact word from builtLine, not from a literal', () => {
  const src = readFileSync(join(root, 'bin/ruu.js'), 'utf8');
  assert.doesNotMatch(src, /`apk built:/, 'bin/ruu.js must not spell the built line itself');
  const uses = src.match(/writeSync\(1, builtLine\(r\)\)/g) ?? [];
  assert.equal(uses.length, 2, `both build routes must print builtLine(r), found ${uses.length}`);
});

// End to end, the way a person runs it: the CLI's own stdout for a bundle and for an APK. The test
// above covers the function both call sites use; this one covers the call sites, the flag plumbing
// and the file that actually lands on disk, and it is skipped where there is no zig to compile the
// program with.
const zig = process.env.RUU_ZIG ?? (() => {
  try { return llvmInternals.findZig(); } catch { return null; }
})();

test('the CLI says aab built for a bundle and apk built for an APK', { skip: zig ? false : 'set RUU_ZIG to a zig binary directory' }, async () => {
  const cliKs = join(dir, 'cli-ks.json');
  keygen({ out: cliKs, alias: 'debug', cn: 'Ruu Test' });
  keygen({ out: cliKs, alias: 'release', cn: 'Ruu Test' });
  const run = (type, alias, out) => spawnSync(process.execPath, [
    'bin/ruu.js', 'build', 'android', 'examples/android-project/main.ruu',
    '--package=dev.ruu.words', `--type=${type}`, `--keystore=${cliKs}`, `--key-alias=${alias}`, `--out=${out}`,
  ], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${zig}:${process.env.PATH ?? ''}` } });

  const apkDir = join(dir, 'cli-apk');
  const apk = run('debug-apk', 'debug', apkDir);
  assert.equal(apk.status, 0, `the APK build failed:\n${apk.stdout}\n${apk.stderr}`);
  assert.match(apk.stdout, /^apk built: .*dev\.ruu\.words-debug\.apk$/m, `an APK build must say apk built: ${apk.stdout}`);
  assert.ok(existsSync(join(apkDir, 'dev.ruu.words-debug.apk')));

  const aabDir = join(dir, 'cli-aab');
  const aab = run('release-aab', 'release', aabDir);
  assert.equal(aab.status, 0, `the bundle build failed:\n${aab.stdout}\n${aab.stderr}`);
  assert.match(aab.stdout, /^aab built: .*dev\.ruu\.words-release\.aab$/m, `a bundle build must say aab built: ${aab.stdout}`);
  assert.doesNotMatch(aab.stdout, /apk/i, `a bundle build must not call its artifact an APK: ${aab.stdout}`);
  assert.ok(existsSync(join(aabDir, 'dev.ruu.words-release.aab')));
});
