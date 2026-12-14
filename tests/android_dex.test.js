import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cases, reportCases } from './helpers/cases.js';

// classes.dex must not depend on the app's package name.
//
// A device run of an app whose package name differed in length from the wrapper's
// placeholder died before its first line: the build used to rewrite the wrapper's
// string table to move its classes into the app's package, and the rewritten
// string_data items were appended after map_list, which the dex format forbids
// (map_list is the last item in the file). The fix is to patch nothing: the wrapper
// keeps its own package, the manifest names the activity by full class name, and
// the .so exports Java_dev_ruu_app0_Program_run for every app.
//
// These tests hold that line: the dex in an APK is byte-for-byte the wrapper
// template, and the template is structurally valid by the rules a class lookup
// depends on (sorted string/type tables, map_list last, activity descriptor found
// by the same binary search Android uses).

const wrapperDex = readFileSync(new URL('../compiler/backend/apk/wrapper/classes.dex', import.meta.url));

function parseDex(dex) {
  const u32 = (o) => dex.readUInt32LE(o);
  const header = {
    fileSize: u32(0x20),
    mapOff: u32(0x34),
    stringIdsSize: u32(0x38), stringIdsOff: u32(0x3c),
    typeIdsSize: u32(0x40), typeIdsOff: u32(0x44),
    classDefsSize: u32(0x60), classDefsOff: u32(0x64),
    dataSize: u32(0x68), dataOff: u32(0x6c),
  };
  const uleb = (o) => {
    let v = 0, s = 0, n = 0;
    for (;;) {
      const b = dex[o + n];
      v |= (b & 0x7f) << s;
      n += 1;
      if (!(b & 0x80)) break;
      s += 7;
    }
    return [v >>> 0, n];
  };
  // string ids -> utf16 code units (package/class names are ASCII, so this is exact enough
  // to order them the way ART's comparison does)
  const strings = [];
  for (let i = 0; i < header.stringIdsSize; i++) {
    const off = u32(header.stringIdsOff + i * 4);
    const [len, n] = uleb(off);
    strings.push(dex.subarray(off + n, off + n + len).toString('latin1'));
  }
  const types = [];
  for (let i = 0; i < header.typeIdsSize; i++) types.push(strings[u32(header.typeIdsOff + i * 4)]);
  const classDefs = [];
  for (let i = 0; i < header.classDefsSize; i++) classDefs.push(types[u32(header.classDefsOff + i * 32)]);
  // map_list: offset of the map_list item and where the last listed item ends
  const mapCount = u32(header.mapOff);
  let lastEnd = 0;
  for (let i = 0; i < mapCount; i++) {
    const off = u32(header.mapOff + 4 + i * 12 + 8);
    lastEnd = Math.max(lastEnd, off);
  }
  return { header, strings, types, classDefs, mapListEnd: header.mapOff + 4 + mapCount * 12 };
}

test('the wrapper dex is structurally valid and map_list is the last item', () => {
  const d = parseDex(wrapperDex);
  assert.equal(d.header.fileSize, wrapperDex.length, 'header file_size matches the file');
  assert.equal(d.mapListEnd, wrapperDex.length, 'map_list must be the last item in the file');
  assert.equal(d.header.dataOff + d.header.dataSize, wrapperDex.length, 'data section ends at the file end');
  // string ids sorted (strictly): Android binary-searches the string table
  for (let i = 1; i < d.strings.length; i++) {
    assert.ok(d.strings[i - 1] < d.strings[i], `string_ids not sorted at ${i}: ${JSON.stringify(d.strings[i - 1])} >= ${JSON.stringify(d.strings[i])}`);
  }
  // type ids sorted by descriptor: DexFile::FindClassDef binary-searches these
  for (let i = 1; i < d.types.length; i++) {
    assert.ok(d.types[i - 1] < d.types[i], `type_ids not sorted at ${i}: ${d.types[i - 1]} >= ${d.types[i]}`);
  }
  assert.ok(d.classDefs.includes('Ldev/ruu/app0/MainActivity;'), `class_defs must contain the activity: ${d.classDefs.join(',')}`);
  assert.ok(d.classDefs.includes('Ldev/ruu/app0/Program;'), 'class_defs must contain the JNI class');
});

test('the activity descriptor is found by the binary search Android performs', () => {
  const d = parseDex(wrapperDex);
  const want = 'Ldev/ruu/app0/MainActivity;';
  let lo = 0, hi = d.types.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (d.types[mid] === want) { found = mid; break; }
    if (d.types[mid] < want) lo = mid + 1; else hi = mid - 1;
  }
  assert.ok(found >= 0, `${want} must be found by binary search over type_ids`);
  assert.ok(d.classDefs.includes(want), 'and it must have a class_def');
});

const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-dex-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Three package names of different lengths (shorter, longer, and much longer than
// the wrapper's dev.ruu.app0): each APK must carry the template dex unchanged and
// name the wrapper activity by its full class name.
test('classes.dex is identical for any package name and the activity resolves', { skip: !zig || !shim || !existsSync(shim) ? 'no zig to build fb/shim_env.c' : false }, () => {
  const app = join(dir, 'app.ruu');
  writeFileSync(app, `fn main() { print("hi"); }\n`);
  const pkgs = ['dev.ruu.a', 'dev.ruu.kitdemo', 'com.example.verylongpackagename.app'];
  for (const pkg of cases('android_dex', pkgs)) {
    const out = join(dir, pkg);
    const b = spawnSync('node', ['bin/ruu.js', 'build', 'android', app, `--package=${pkg}`, '--type=debug-apk', `--out=${out}`], { encoding: 'utf8', env: process.env });
    assert.equal(b.status, 0, `${pkg}: ${b.stderr}`);
    const apk = join(out, `${pkg}-debug.apk`);
    assert.ok(existsSync(apk), `${pkg}: apk was built`);
    const dex = spawnSync('unzip', ['-p', apk, 'classes.dex'], { maxBuffer: 64 << 20 });
    assert.equal(dex.status, 0, `${pkg}: unzip classes.dex`);
    assert.ok(dex.stdout.equals(wrapperDex), `${pkg}: classes.dex must be the wrapper template byte for byte (no package rewriting)`);
    const manifest = spawnSync('unzip', ['-p', apk, 'AndroidManifest.xml'], { maxBuffer: 64 << 20 }).stdout;
    assert.ok(manifest.includes(Buffer.from('dev.ruu.app0.MainActivity', 'latin1')), `${pkg}: manifest must name the wrapper activity`);
    assert.ok(manifest.includes(Buffer.from(pkg, 'latin1')), `${pkg}: manifest must carry the app package`);
    const so = spawnSync('unzip', ['-p', apk, 'lib/arm64-v8a/libprogram.so'], { maxBuffer: 64 << 20 }).stdout;
    assert.ok(so.includes(Buffer.from('Java_dev_ruu_app0_Program_run', 'latin1')), `${pkg}: .so must export the wrapper JNI entry`);
    assert.ok(!so.includes(Buffer.from(`Java_${pkg.replace(/\./g, '_')}_Program_run`, 'latin1')), `${pkg}: .so must not carry a package-specific JNI entry`);
  }
});
test.after(() => reportCases('android_dex', { skipped: true }));
