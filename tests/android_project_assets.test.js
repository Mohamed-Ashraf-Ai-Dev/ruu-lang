// A project's own files ship: `assets/` beside the entry program becomes the APK's assets/, and the
// program reads them back through the wrapper.
//
// The claim this replaces was a sentence in compiler/stdruu/asset.ruu naming a function
// (projectAssets, in compiler/backend/apk/build_android.js) that did not exist. The AI lane built
// examples/android-llm with a 19,072,344-byte model in assets/, got an APK of 2,085,592 bytes, and
// `unzip -l | grep assets/` found nothing - so a model could not ship, and the document was the only
// thing that said otherwise.
//
// What is asserted here is the packaging and the read, in that order: the APK carries the entry, its
// bytes are the source file's bytes (sha256 over the extracted entry), and the program prints values
// derived from what it read. The last step runs against tests/android_asset/fake_asset.js, a stand-in
// for the wrapper's asset service, because no emulator is available here - what that leaves unproven
// is written down in the test that runs it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { projectAssets } from '../compiler/backend/apk/build_android.js';

const here = new URL('.', import.meta.url).pathname;
const ruu = join(here, '..', 'bin', 'ruu.js');
const project = join(here, 'android_assets', 'project');
const fake = join(here, 'android_asset', 'fake_asset.js');
const DATA = join(project, 'assets', 'data.txt');
const NOTE = join(project, 'assets', 'nested', 'note.txt');
const DATA_SHA = 'a7b80aca45ec1ebb571ddba2f8fdf9e5f6235829db6d491a2cf43750f63f65d8';
const NOTE_SHA = '688567f81760f0ff670c3651544658530a599674dd12a5b0c440010fb74a2cb3';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const unzip = spawnSync('unzip', ['-v'], { encoding: 'utf8' }).status === 0;
const noBuild = !process.env.RUU_ZIG ? 'no RUU_ZIG in this environment, so no APK can be built' : false;
const noUnzip = unzip ? false : 'no unzip in this environment, so the APK cannot be read';

// The fixture is what the test says it is: a small text file with a known sha256, so a truncated or
// edited fixture fails here instead of quietly weakening every assertion below.
test('the fixture is the file its sha256 names', () => {
  assert.equal(sha(readFileSync(DATA)), DATA_SHA);
  assert.equal(sha(readFileSync(NOTE)), NOTE_SHA);
});

test('projectAssets names every file under assets/, keeps the tree, and sorts', () => {
  const got = projectAssets(join(project, 'main.ruu')).map((e) => e.name);
  assert.deepEqual(got, ['assets/data.txt', 'assets/nested/note.txt']);
});

test('a project with no assets/ packages nothing and says nothing', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-noassets-'));
  copyFileSync(join(project, 'main.ruu'), join(d, 'main.ruu'));
  copyFileSync(join(project, 'ruu.json'), join(d, 'ruu.json'));
  assert.deepEqual(projectAssets(join(d, 'main.ruu')), []);
  rmSync(d, { recursive: true, force: true });
});

test('an assets/ directory with nothing in it packages nothing', () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-emptyassets-'));
  copyFileSync(join(project, 'main.ruu'), join(d, 'main.ruu'));
  mkdirSync(join(d, 'assets'));
  mkdirSync(join(d, 'assets', 'empty-subdir'));
  assert.deepEqual(projectAssets(join(d, 'main.ruu')), []);
  rmSync(d, { recursive: true, force: true });
});

function build(entry, out) {
  const r = spawnSync('node', [ruu, 'build', 'android', entry, '--type=debug-apk', `--out=${out}`],
    { encoding: 'utf8', timeout: 600000, env: process.env });
  assert.equal(r.status, 0, `build failed:\n${r.stdout}\n${r.stderr}`);
  const apk = join(out, readdirSync(out).find((f) => f.endsWith('-debug.apk')) ?? '');
  assert.ok(existsSync(apk), `no APK in ${out}: ${readdirSync(out).join(', ')}`);
  return apk;
}

const listing = (apk) => spawnSync('unzip', ['-l', apk], { encoding: 'utf8' }).stdout;
const extract = (apk, name) => spawnSync('unzip', ['-p', apk, name], { maxBuffer: 64 << 20 }).stdout;

test('a project\'s assets ship in the APK, byte for byte', { skip: noBuild || noUnzip }, () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const apk = build(join(project, 'main.ruu'), out);
  const ls = listing(apk);
  assert.match(ls, /assets\/data\.txt/, `no assets/data.txt in:\n${ls}`);
  assert.match(ls, new RegExp(`\\s${readFileSync(DATA).length}\\s+\\S+\\s+\\S+\\s+assets/data\\.txt`), `data.txt has the wrong size in:\n${ls}`);
  // the nested tree keeps its shape: a program asks for "nested/note.txt", not "note.txt"
  assert.match(ls, /assets\/nested\/note\.txt/, `no assets/nested/note.txt in:\n${ls}`);
  assert.equal(sha(extract(apk, 'assets/data.txt')), DATA_SHA, 'the packaged bytes are not the source bytes');
  assert.equal(sha(extract(apk, 'assets/nested/note.txt')), NOTE_SHA, 'the nested bytes are not the source bytes');
  rmSync(out, { recursive: true, force: true });
});

test('an empty or absent assets/ directory changes no byte of the APK', { skip: noBuild || noUnzip }, () => {
  const bare = mkdtempSync(join(tmpdir(), 'ruu-bare-'));
  copyFileSync(join(project, 'main.ruu'), join(bare, 'main.ruu'));
  copyFileSync(join(project, 'ruu.json'), join(bare, 'ruu.json'));
  const outA = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const apkNoDir = build(join(bare, 'main.ruu'), outA);
  assert.doesNotMatch(listing(apkNoDir), /assets\//, 'a project with no assets/ packaged an assets entry');
  const empty = mkdtempSync(join(tmpdir(), 'ruu-empty-'));
  copyFileSync(join(project, 'main.ruu'), join(empty, 'main.ruu'));
  copyFileSync(join(project, 'ruu.json'), join(empty, 'ruu.json'));
  mkdirSync(join(empty, 'assets'));
  const outB = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const apkEmpty = build(join(empty, 'main.ruu'), outB);
  assert.doesNotMatch(listing(apkEmpty), /assets\//, 'an empty assets/ packaged an assets entry');
  // same entries, same order, same bytes: the two APKs differ only in the package name the manifest
  // and dex carry... which they do not, both were built from the same main.ruu and package, so the
  // whole file must be identical.
  assert.equal(sha(readFileSync(apkNoDir)), sha(readFileSync(apkEmpty)), 'an empty assets/ directory changed the APK');
  for (const d of [bare, empty, outA, outB]) rmSync(d, { recursive: true, force: true });
});

function readBack(apk) {
  return new Promise((res) => {
    const d = mkdtempSync(join(tmpdir(), 'ruu-readback-'));
    mkdirSync(join(d, 'assets', 'nested'), { recursive: true });
    // The bytes come OUT OF THE APK, not off disk: what the program reads is what the build wrote.
    writeFileSync(join(d, 'assets', 'data.txt'), extract(apk, 'assets/data.txt'));
    writeFileSync(join(d, 'assets', 'nested', 'note.txt'), extract(apk, 'assets/nested/note.txt'));
    const fw = spawn('node', [fake, d]);
    let out = '';
    setTimeout(() => {
      const p = spawn('node', [ruu, 'run', join(project, 'main.ruu'), '--cap=env', '--fs-open'],
        { env: { ...process.env, GFX_DIR: d } });
      p.stdout.on('data', (x) => { out += x; });
      p.stderr.on('data', (x) => { out += x; });
      p.on('close', () => { fw.kill(); res({ out, dir: d }); });
      setTimeout(() => { p.kill(); fw.kill(); res({ out, dir: d }); }, 60000);
    }, 500);
  });
}

test('the program reads the packaged bytes back and prints values from them', { skip: noBuild || noUnzip }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-apk-'));
  const apk = build(join(project, 'main.ruu'), out);
  const { out: text, dir } = await readBack(apk);
  const source = readFileSync(DATA, 'utf8');
  const lines = source.split('\n');
  assert.match(text, new RegExp(`len ${Buffer.byteLength(source)}`), text);
  assert.match(text, new RegExp(`lines ${lines.length}`), text);
  assert.match(text, new RegExp(`first ${lines[0]}`), text);
  assert.match(text, new RegExp(`second ${lines[1]}`), text);
  assert.match(text, /nested nested asset, one line/, text);
  assert.match(text, new RegExp(`size ${Buffer.byteLength(source)}`), text);
  // No wrapper, no emulator: what this proves is the Ruu side against a stand-in that answers the
  // wrapper's contract. The Java half is the gap named in the report.
  for (const d of [out, dir]) rmSync(d, { recursive: true, force: true });
});
