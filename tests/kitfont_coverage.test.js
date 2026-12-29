import { hostShim } from './_shim.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// A string the app builds at run time can carry a code point the embedded faces do not have. It
// then draws as an empty box on the host and as whatever the device's fallback face happens to
// hold on a phone - which is how a footer notice that read "128 icons" came out with a stray Latin
// letter in it. kitfont::uncovered / covered_text answer the question for any string from the same
// chain the renderer draws with, and this test pins the answer for the characters that caused it.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const skip = !zig || !shim ? 'no zig to build the host shim' : false;

const PROGRAM = `import kit;
import kittext;
import kitfont;
import kitfaces;
import font_plex;
import font_data;
fn main() {
  var cat = kit::box_col(0, kit::pad(0));
  kit::add(&mut cat, kit::leaf("Wg", kit::hug(), kit::hug()));
  let no_titles: Vec<string> = Vec::new();
  // the call shape only: kitfont no longer carries a face, so the bundled one is asked for here
  let fk = kitfaces::build(font_plex::font_b64(), font_data::font_b64(), &cat, &no_titles, 25, 18, 28, 21);
  print("plain|" + kitfont::coverage(&fk, "الترتيب بالحجم"));
  print("times|" + kitfont::coverage(&fk, "×"));
  print("dot|" + kitfont::coverage(&fk, "·"));
  print("ascii|" + kitfont::coverage(&fk, "ABC 123 /"));
  print("stripped|" + kitfont::covered_text(&fk, "أيقونات 12×12 · 3/0"));
}
`;

function run() {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-coverage-'));
  try {
    // the app-supplied font modules, as every program that uses kitfont carries
    for (const f of ['font_data.ruu', 'font_plex.ruu']) {
      copyFileSync(join(root, 'examples/android-perf', f), join(dir, f));
    }
    const app = join(dir, 'coverage.ruu');
    writeFileSync(app, PROGRAM);
    const out = join(dir, 'host');
    const b = spawnSync('node', ['bin/ruu.js', 'build', app, '--backend=llvm', `--module-root=${join(root, 'engine/gpu')}`, `--link=${shim}`, `--out=${out}`],
      { encoding: 'utf8', cwd: root, env: process.env });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    const lines = {};
    for (const line of (r.stdout ?? '').split('\n')) {
      const i = line.indexOf('|');
      if (i > 0) lines[line.slice(0, i)] = line.slice(i + 1);
    }
    return lines;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a fully covered Arabic string reports nothing missing', { skip }, () => {
  const l = run();
  assert.match(l.plain, /^14 cps, 0 uncovered$/);
  assert.match(l.ascii, /^9 cps, 0 uncovered$/);
});

test('the two characters that broke the notice are covered by the shipped face', { skip }, () => {
  // They were uncovered while the face was the pre-Latin-1 subset (0d95ab15), and this test pinned
  // that. The shipped face carries both, so the assertion flips with the face: a string with a
  // times or a dot in it now draws instead of showing boxes, and a face that lost them again would
  // be caught here by name.
  const l = run();
  assert.match(l.times, /^1 cps, 0 uncovered$/);
  assert.match(l.dot, /^1 cps, 0 uncovered$/);
});

test('covered_text keeps them and the rest of the string', { skip }, () => {
  const l = run();
  const s = l.stripped;
  assert.ok(s.includes('أيقونات'), `kept the Arabic: ${s}`);
  assert.ok(s.includes('12') && s.includes('3/0'), `kept the numbers: ${s}`);
  assert.ok(s.includes('×') && s.includes('·'), `kept the now-covered code points: ${s}`);
});
