// The default path draws Arabic with the face, not the bitmap: asserted on the pixels.
//
// The complaint this answers is not "does the face work" but "does a person writing an app end up on
// it". So the probe is the smallest realistic app - a card with one Arabic label, the guide's own
// metrics call, layout, draw - and the test looks at what landed on the canvas.
//
// Two binaries from the same source, differing in the metrics table the app hands the kit:
//   default (kittext::shaped_metrics from the bundled faces) - what the guide produces today
//   bitmap  (kittext::bitmap_metrics) - what a person used to end up on, Arabic as empty rectangles
// The bitmap draws a 5x7 cell at scale 2 as a hollow box: no column of the label crosses more than
// two ink runs. A shaped Arabic glyph has counters and joins, so some column crosses three or more.
// That is the statistic, and it is a property of the pixels rather than of any flag: it is what
// "letters instead of rectangles" means where a person sees it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-default-path-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const cands = [process.env.RUU_ZIG, '/tmp/tc/zig-x86_64-linux-0.17.1/zig'];
  for (const c of cands) if (c && existsSync(c)) return c;
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  return which.status === 0 ? which.stdout.trim() : null;
}

const ZIG = zig();
const W = 1080;
const H = 2400;

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-mcpu=baseline', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

function build(mode, out) {
  const src = join(dir, `dp${mode}.ruu`);
  const text = readFileSync(join(root, 'tests/kit/text_default/default_path.ruu'), 'utf8');
  assert.match(text, /var MODE: int64 = 0;/, 'the mode line is in the probe, once');
  writeFileSync(src, text.replace('var MODE: int64 = 0;', `var MODE: int64 = ${mode};`));
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'engine/gpu')}`,
    `--module-root=${join(root, 'examples/kit-demo-ar')}`,
    '--cap=env', `--link=${shim()}`, `--out=${out}`], {
    encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, `the mode ${mode} build:\n${r.stdout}\n${r.stderr}`);
  return join(out, 'program');
}

function render(bin, tag) {
  const dump = join(dir, `${tag}.ppm`);
  const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 300000, cwd: dir, env: { ...process.env, SHIM_W: String(W), SHIM_H: String(H), FB_DUMP_SWAP: '1' } });
  assert.equal(r.status, 0, `the ${tag} program ran:\n${r.stdout}\n${r.stderr}`);
  // the shim dumps to one fixed path, so copy it before the next run
  const raw = readFileSync('/tmp/fb_dump.ppm');
  writeFileSync(dump, raw);
  const m = /^label x=(-?\d+) y=(-?\d+) w=(-?\d+) h=(-?\d+)$/m.exec(r.stdout);
  assert.ok(m, `the ${tag} run printed the label rect:\n${r.stdout}`);
  return { out: r.stdout, rect: { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }, bytes: raw };
}

// P6: magic, "w h", "255", then RGB triples.
function pixels(bytes) {
  const head = bytes.subarray(0, 64).toString('latin1');
  const m = /^P6\n(\d+) (\d+)\n255\n/.exec(head);
  assert.ok(m, 'the dump is a P6 PPM');
  const w = Number(m[1]);
  const h = Number(m[2]);
  return { w, h, data: bytes.subarray(m[0].length) };
}

// Ink runs down each column of the rect: how many separate ink segments a column crosses.
function columnRuns(img, rect) {
  let max = 0;
  let ink = 0;
  let cols = 0;
  for (let x = rect.x; x < rect.x + rect.w; x++) {
    let runs = 0;
    let prev = false;
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      const i = (y * img.w + x) * 3;
      const lit = img.data[i] + img.data[i + 1] + img.data[i + 2] > 330;
      if (lit) ink++;
      if (lit && !prev) runs++;
      prev = lit;
    }
    if (runs > max) max = runs;
    if (runs > 0) cols++;
  }
  return { max, ink, cols };
}

test('the default path draws Arabic with the face, not the bitmap', { skip: ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed' }, () => {
  const face = render(build(0, join(dir, 'a')), 'default');
  const bitmap = render(build(1, join(dir, 'b')), 'bitmap');

  // Both drew something, and not the same thing: a comparison of two blank canvases would pass the
  // shape assertions below for the wrong reason.
  assert.match(face.out, /^mode face ok=true$/m, face.out);
  assert.match(bitmap.out, /^mode bitmap$/m, bitmap.out);
  assert.notEqual(face.bytes.length, 0, 'the default run dumped a picture');

  const fi = pixels(face.bytes);
  const bi = pixels(bitmap.bytes);
  const fs = columnRuns(fi, face.rect);
  const bs = columnRuns(bi, bitmap.rect);

  // The control: the bitmap really is the empty-rectangle render, and this is what it looks like.
  assert.ok(bs.cols > 0, `the bitmap label drew ink (cols=${bs.cols})`);
  assert.equal(bs.max, 2, `a 5x7 cell at scale 2 is a hollow box, so no column of the bitmap label crosses more than two ink runs (got ${bs.max})`);

  // The claim: the default path's label is not that. A shaped glyph has counters and joins, so some
  // column crosses three or more ink runs, and the label carries several times the ink.
  assert.ok(fs.max >= 3, `the default path drew shaped glyphs, so some column of the label crosses three or more ink runs (got ${fs.max})`);
  assert.ok(fs.ink > bs.ink * 3, `the default path's label carries more than three times the bitmap's ink (face ${fs.ink} px, bitmap ${bs.ink} px)`);

  // And the two renders differ as pictures, not only as statistics.
  assert.notEqual(face.bytes.toString('base64'), bitmap.bytes.toString('base64'), 'the default and bitmap renders are different pictures');
});
