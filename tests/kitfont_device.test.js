import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// THE ARTIFACT, NOT THE SOURCE. "kitfont no longer imports font_plex/font_data" is a claim about a
// binary: a build that still carries the font bytes ships a face whatever the import lines say.
// So this test builds two programs and looks for the base64 of each bundled face in the shared
// library the compiler produced:
//   tests/kitfont_device/main.ruu  - imports kitfont only, no font module anywhere  -> 0 hits
//   tests/kitfont_chain/main.ruu   - imports font_plex and font_data itself        -> hits (control)
// Without the control a zero could mean the probe looks for the wrong bytes.
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-kitfont-device-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The host shim is RUU_SHIMENV: that is the name ci.yml exports wherever these suites run, and the
// name the sibling suites that link this shim already read. This guard used to
// read RUU_SHIM, which no job sets, so the suite skipped in CI and the lane's skip gate failed the
// lane - a check that could not run and did not say so. When the variable is unset the shim is
// built from fb/shim_env.c with the same zig the llvm backend uses, so the suite runs wherever zig
// does instead of skipping.
function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(ZIG, ['cc', '-O2', '-c', join(process.cwd(), 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'building fb/shim_env.c: ' + r.stderr);
  return o;
}
const RUU = join(process.cwd(), 'bin', 'ruu.js');

// THE SENTINEL IS DERIVED, NOT COPIED. A hardcoded chunk of a generated face goes stale the moment
// the face is regenerated, and it fails a control whose artifact is correct: the shipped face
// became the --font-full build, font_data.ruu was rewritten, and the copy of the old chunk matched
// nothing in the new face - so the control reported that a build which does import font_data
// carried none of it. Reading the chunk out of the face the compiler reads makes the probe follow
// the face instead of remembering one.
function faceChunk(path, at) {
  const text = readFileSync(join(process.cwd(), path), 'utf8');
  const lits = [...text.matchAll(/"([A-Za-z0-9+/]{200,})"/g)].map((m) => m[1]);
  assert.ok(lits.length > 0, path + ': no long base64 literal to derive a sentinel from');
  const lit = lits[0];
  const start = Math.floor(lit.length * at);
  return lit.slice(start, start + 48);
}
const PLEX = faceChunk('examples/apkraf/font_plex.ruu', 0);
const AMIRI = faceChunk('examples/apkraf/font_data.ruu', 0.5);

function build(entry, out) {
  const r = spawnSync(process.execPath, [RUU, 'build', entry, '--backend=llvm',
    '--link=' + shimLib(), '--cap=env',
    '--module-root=compiler/stdruu', '--module-root=examples/apkraf', '--module-root=engine/gpu',
    '--out=' + out], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return r;
}

function hits(buf, needle) {
  let n = 0, i = 0;
  const b = Buffer.from(needle, 'latin1');
  while ((i = buf.indexOf(b, i)) !== -1) { n += 1; i += 1; }
  return n;
}

// THE SAME INSTRUMENT ON THE THING THAT SHIPS. A host library is what the compiler produced, not
// what the phone installs. Set RUU_APK to one or more comma-separated APK paths (the emulator
// workflow builds physlab's) and this test reads every lib/<abi>/libprogram.so inside each one and
// looks for the same two base64 chunks. The control is the same host build, so an absence in the
// APK and a hit in the control come off one instrument in one run.
const APKS = (process.env.RUU_APK || '').split(',').map((s) => s.trim()).filter(Boolean);

function apkLibraries(apk) {
  const list = spawnSync('unzip', ['-l', apk], { encoding: 'utf8' });
  assert.equal(list.status, 0, 'unzip -l ' + apk + ': ' + list.stderr);
  const names = list.stdout.split('\n')
    .map((line) => line.trim().split(/\s+/).pop() || '')
    .filter((n) => /^lib\/[^/]+\/libprogram\.so$/.test(n));
  assert.ok(names.length > 0, 'no lib/<abi>/libprogram.so in ' + apk);
  return names.map((n) => ({ name: n, bytes: spawnSync('unzip', ['-p', apk, n], { maxBuffer: 1024 * 1024 * 1024 }).stdout }));
}

test('the APK that ships carries no font bytes either', (t) => {
  if (APKS.length === 0) return t.skip('set RUU_APK to an APK path to check the shipped artifact');
  for (const apk of APKS) {
    for (const lib of apkLibraries(apk)) {
      assert.equal(hits(lib.bytes, PLEX), 0, apk + ' ' + lib.name + ' carries the bundled Latin face');
      assert.equal(hits(lib.bytes, AMIRI), 0, apk + ' ' + lib.name + ' carries the bundled Arabic face');
      t.diagnostic(apk + ' ' + lib.name + ' ' + lib.bytes.length + ' bytes: plex 0, amiri 0');
    }
  }
});

test('an app that ships no face carries no font bytes, and one that does carries them', (t) => {
  if (!ZIG) return t.skip('set RUU_ZIG to a zig binary directory');
  const bare = join(dir, 'bare');
  const b = build('tests/kitfont_device/main.ruu', bare);
  assert.equal(b.status, 0, 'a program that imports kitfont only must build with no font module: ' + b.stdout + b.stderr);
  const lib = join(bare, 'program');
  const bytes = readFileSync(lib);
  assert.equal(hits(bytes, PLEX), 0, 'the built library carries the bundled Latin face');
  assert.equal(hits(bytes, AMIRI), 0, 'the built library carries the bundled Arabic face');
  const r = spawnSync(lib, [], { encoding: 'utf8', cwd: bare });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // no /system/fonts on the host: the device chain is empty, and that is ok=false
  assert.match(r.stdout, /device ok=false rtl=false app=0/, r.stdout);
  // THE LINE A DEVICE RUN ASSERTS. On the host it has to say ok=false with no face; the same line on
  // an emulator, which does have /system/fonts, has to say ok=true with a face identity and a chain
  // length, and a run that reads ok=false there is a failed run and not a fallback.
  assert.match(r.stdout, /kitface ok=false chain=0 rtl=false face=-1 rtlface=-1 px=18/, r.stdout);

  const withFaces = join(dir, 'withfaces');
  const c = build('tests/kitfont_chain/main.ruu', withFaces);
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const control = readFileSync(join(withFaces, 'program'));
  assert.ok(hits(control, PLEX) > 0, 'control: a build that does import font_plex must carry it');
  assert.ok(hits(control, AMIRI) > 0, 'control: a build that does import font_data must carry it');
  // and the same instrument, same build, on the same library the zero came from
  t.diagnostic(`bare ${statSync(lib).size} bytes: plex 0, amiri 0; control ${statSync(join(withFaces, 'program')).size} bytes: plex ${hits(control, PLEX)}, amiri ${hits(control, AMIRI)}`);
});
