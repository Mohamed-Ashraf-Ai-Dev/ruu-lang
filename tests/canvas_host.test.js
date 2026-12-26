// wasm host imports (marshalling) and the canvas library against real pixels in headless Chrome.
// Needs zig (RUU_ZIG) for the wasm builds and google-chrome for the browser checks; each part
// skips when its tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { dumpPageWhenReady, GL_ARGS } from './_chrome_page.mjs';
import { RATIOS, FRACTIONAL_RATIOS, ratioName, chromeArgsForRatio } from './_render_ratios.mjs';
import { classifyCanvasFailure, captureCanvasDump } from './_canvas_failure.mjs';
import { mkdtempSync, copyFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);
// ONE BUILD PER BACKEND, THREE RUNS. The ratio is a property of the screen, not of the build, so
// rebuilding per ratio would only make the file slower.
const built = new Map();
const build = (src, backend, target) => {
  const key = `${src}|${backend}|${target ?? ''}`;
  if (built.has(key)) return built.get(key);
  const out = mkdtempSync(join(tmpdir(), 'ruu-cv-'));
  const r = spawnSync(process.execPath, [cli, 'build', join(root, src), `--backend=${backend}`, ...(target ? [`--target=${target}`] : []), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  built.set(key, out);
  return out;
};

test('wasm host imports: every extern type crosses both ways', { skip: !zig }, () => {
  const out = build('examples/canvas/marshal.ruu', 'wasm');
  copyFileSync(join(root, 'examples/canvas/marshal_host.mjs'), join(out, 'host.mjs'));
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/FAIL/.test(r.stdout), r.stdout);
  assert.equal((r.stdout.match(/^ok /gm) ?? []).length, 16);
});

// The 93 checks examples/canvas/api_check.ruu performs, in the order it performs them, as the page
// prints them. Recorded from a healthy run of the wasm build in headless Chrome: 93 `ok` lines, 2,003
// bytes of output, a 209,714-byte dump.
//
// Why a list and not a count: the gate used to assert a floor of 90 against a healthy 93, so a run
// that performed 89 checks was the first thing it could see, and it reported "89 against the floor of
// 90" - a number, not a defect. A floor cannot name what is missing, and an equality against the
// page's own total cannot either, because a page that counts its own checks agrees with itself while
// checks are silently absent. Set equality against a recorded list is the only one of the three that
// says "these four checks did not run". The comparison is order-insensitive on purpose: the list
// records which checks must run, not where they appear, because four of them run inside a
// canvas::image_on_load callback whose firing point is a race. Ordering is reported, never asserted.
//
// Observed 1 failure in 22 runs before this list existed, on a page that dumped 209,630 bytes instead
// of 209,714 and performed 89 of the 93 checks - so the shortfall is real and intermittent, and this
// constant is what will name it next time.
//
// A check added to the fixture must be added here in the same commit. That is deliberate: the list is
// the statement of what the program is supposed to do, and it should not grow by accident.
const EXPECTED_CHECKS = [
  'create size',
  'blank is transparent',
  'fill_rect red',
  'outside rect untouched',
  'clear_rect',
  'fill_all',
  'clear',
  'resize',
  'translate+scale blue',
  'translate+scale outside',
  'get_transform a,d,e,f',
  'reset_transform',
  'set_transform',
  'transform multiplies',
  'rotate 90 -&gt; b=1',
  'restore',
  'clip inside',
  'clip outside',
  'clip removed by restore',
  'evenodd clip ring',
  'clip_path circle',
  'linear gradient left dark',
  'linear gradient mid',
  'linear gradient right light',
  'radial center red',
  'radial edge blue',
  'conic opposite sides differ',
  'stroke gradient',
  'pattern tile 1',
  'pattern repeats',
  'pattern no-repeat',
  'pattern_transform scales tiles',
  'triangle fill',
  'in_path',
  'bezier fill',
  'quad fill',
  'arc disc',
  'half arc (clockwise = lower half)',
  'arc_ccw = upper half',
  'ellipse wide not tall',
  'round_rect corner cut',
  'arc_to strokes',
  'fill_evenodd hole',
  'fill nonzero same winding no hole',
  'in_stroke on line',
  'line_dash round trip',
  'dashed line has gaps',
  'fill_path',
  'path_contains',
  'path_from_svg square',
  'path_add + transformed',
  'fill_path_evenodd',
  'stroke_path',
  'path_in_stroke',
  'measure positive',
  'measure scales with size',
  'font round trip',
  'metric width = measure',
  'metric ascent positive',
  'fill_text draws',
  'fill_text_max squeezes',
  'stroke_text draws',
  'letter spacing widens',
  'shadow drawn offset',
  'shadow blur is logical',
  'pattern transform before or after assignment agree',
  'clear_shadow',
  'destination-out erases',
  'composite getter',
  'global alpha blends',
  'alpha getter',
  'multiply',
  'filter invert',
  'line_width round trip',
  'image_data size',
  'set_pixel/pixel',
  'put_image_data',
  'image_data_bytes length',
  'image_data_set_bytes',
  'put_image_data_part',
  'put_image_data_part lands the source pixel at its own offset',
  'to_data_url png',
  'to_data_url jpeg',
  'draw_image canvas',
  'draw_image_scaled',
  'draw_image_sub',
  'image_ready false while loading or failed',
  'font_load starts loading',
  'fonts_ready is a bool',
  'misc setters accepted',
  'request_frame id',
  'request_frame runs with a time',
  'image_from_bytes ready',
  'image size',
  'draw_image decoded',
  'pattern from image',
];

// THE CHECKS THIS PAGE CANNOT ASSERT ABOVE RATIO 1. It is empty, and that is the point of the list
// existing at all: the fixture prints "ratio-blind <name>" for anything it cannot assert at a ratio,
// and this file requires that set to match, so a gap has to be declared in one place instead of
// passing silently. Every entry that used to be here was a call whose argument was in the OTHER unit
// from the one the program laid out in, and each left when the conversion reached its API:
//   draw_image, draw_image_sub, draw_image decoded - a bitmap's pixels are device pixels; intrinsicOf
//     and toLogical in canvas_host.js convert once, and these assert at every ratio now;
//   shadow drawn offset - the offset is applied in the output bitmap's space, so it is scaled by hand
//     at the DOM edge; the same rule now covers shadowBlur, and both assert at 1, 2, 3 and 1.5;
//   pattern tile 1, pattern repeats, pattern_transform scales tiles - a pattern paints a device-sized
//     tile one bitmap pixel per user unit; the 1/ratio lives on the pattern's transform and composes
//     with a program's own pattern_transform, so a ten-logical-pixel tile is ten logical pixels at
//     every ratio.
// The same substitution appeared four times on this tree in one day - the sink, the hit-test checks,
// the shadow, the pattern path - each one API further along. A reader looking for the fifth should
// start here.
const BLIND_AT_RATIO = [];

// THE RATIOS THIS PAGE RUNS AT. 1, 2 and 3 are the suite's whole-number set; 1.5 is here because a
// fractional ratio is where a conversion that is right at whole numbers can still be wrong: a
// logical pixel covers 1.5 device pixels, so a rule that assumed it could multiply by an integer -
// a rounded blur radius, a tile snapped to whole device pixels - breaks here and nowhere else. The
// rule these rows assert is the same 1/ratio at a fractional ratio; see the header of canvas.ruu
// for what that costs (a penumbra a fraction of a device pixel wide, which is why the blur row's
// band is a range and not an equality).
const CANVAS_RATIOS = [...RATIOS, FRACTIONAL_RATIOS[0]];

for (const backend of ['js', 'wasm']) for (const dpr of CANVAS_RATIOS) {
  test(ratioName(`canvas api_check in headless Chrome (${backend})`, dpr), { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, async () => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    // Wait for the page's own completion signal, not a wall clock. The page sets
    // document.body.dataset.ready = "1" once the program has run and nothing is pending; the 30 s
    // deadline is a ceiling that kills a page that hangs, and when it expires the page is dumped
    // and this goes red with what was actually on it. A virtual-time budget was the wrong signal:
    // it expired while the page was still compiling or running, and the dump landed mid-run.
    const page = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000, args: chromeArgsForRatio(dpr, GL_ARGS) });
    const r = { stdout: page.html, status: page.ready ? 0 : -1, stderr: page.error ?? '' };
    const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.stdout);
    const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
    // Every assertion below fails with the same account of what arrived, because the old message
    // was `text.slice(0, 400)` - the content itself - so a run that produced NO content failed with
    // an empty message. Run 48313896246 went red on the count assertion with `error: ''`, and
    // "89 of 90" and "0 of 90" are different defects with different owners: 89 means api_check ran
    // and one check inside it did not, 0 means the page never produced output and the harness has
    // been reporting on nothing. The count is printed either way now.
    // The count alone cannot say which check went missing, so the assertion below compares the
    // observed names against EXPECTED_CHECKS and the message carries the difference.
    const okLines = (text.match(/^ok /gm) ?? []).length;
    const notOk = text.split('\n').filter((l) => l.trim() && !/^ok /.test(l)).slice(0, 6);
    // Say which of the two defects this is in words, and give the number that separates them.
    // Measured on this box: a page that writes nothing dumps 2,165 bytes with an empty <pre
    // id="out">, and the api_check page dumps 210,206 bytes with 2,015 bytes of output. So the
    // dump length alone tells "the page never produced output" from "the page ran short", and the
    // sentence below is what a human reads instead of `error: ''`.
    const pre = m ? m[1] : null;
    const shape =
      pre === null
        ? `the page produced no output (dump ${r.stdout.length} bytes, no <pre id="out"> in it)`
        : pre.length === 0
          ? `the page produced no output (dump ${r.stdout.length} bytes, pre#out 0 bytes)`
          : `the page produced ${pre.length} bytes of output in a dump of ${r.stdout.length} bytes`;
    // A count says how far off the page was; a word says which defect it is, because "0 of 90" is
    // four different bugs with four different owners: no output element at all, a page that
    // signalled ready and wrote nothing, a page that never signalled ready, or one that ran short.
    // The dump is kept as well, so the 207 KB the log only measured can be read after the run.
    const verdict = classifyCanvasFailure({ html: r.stdout, ready: page.ready });
    const dumpPath = captureCanvasDump({ html: r.stdout, tag: `${backend}-${verdict}` });
    const why =
      `${shape}; VERDICT ${verdict}; dump ${dumpPath}; ok lines ${okLines} of ${EXPECTED_CHECKS.length} expected; ` +
      `page ${page.ready ? `signalled ready after ${page.elapsedMs} ms` : `never signalled ready (deadline 30000 ms, waited ${page.elapsedMs} ms)`}` +
      `; boot record ${JSON.stringify(page.boot)}` +
      (r.stderr ? `; stderr ${JSON.stringify(r.stderr.trim().slice(0, 200))}` : '') +
      `; first lines that are not "ok ...": ${JSON.stringify(notOk)}` +
      `; first 200 chars: ${JSON.stringify(text.slice(0, 200))}`;
    const observed = text.split('\n').filter((l) => l.startsWith('ok ')).map((l) => l.slice(3));
    const blind = text.split('\n').filter((l) => l.startsWith('ratio-blind ')).map((l) => l.slice('ratio-blind '.length));
    // At ratio 1 every check runs. Above it the fixture names the ones it cannot assert, and the set
    // has to be exactly the one declared above - a check that silently stopped running is the defect
    // this whole file is about, and a check that quietly started running again has to be noticed too.
    if (dpr !== 1) {
      assert.deepEqual([...blind].sort(), [...BLIND_AT_RATIO].sort(),
        `at ${ratioName('ratio', dpr)} the fixture named a different set of ratio-blind checks than this file declares; ` +
        `ran: ${JSON.stringify(observed.length)} checks`);
    } else {
      assert.deepEqual(blind, [], 'at ratio 1 every check has to run: the fixture must name none as ratio-blind');
    }
    const expectedHere = dpr === 1 ? EXPECTED_CHECKS : EXPECTED_CHECKS.filter((c) => !BLIND_AT_RATIO.includes(c));
    const missing = expectedHere.filter((c) => !observed.includes(c));
    const unexpected = observed.filter((c) => !expectedHere.includes(c));
    const orderOnly =
      missing.length === 0 && unexpected.length === 0 && observed.some((c, i) => c !== EXPECTED_CHECKS[i]);
    const setWhy =
      why +
      `; checks ${observed.length} of ${EXPECTED_CHECKS.length} expected` +
      (missing.length ? `; MISSING: ${JSON.stringify(missing)}` : '') +
      (unexpected.length ? `; UNEXPECTED: ${JSON.stringify(unexpected)}` : '') +
      (orderOnly ? '; same checks, different order' : '') +
      `; observed order: ${JSON.stringify(observed)}`;
    assert.ok(/^done$/m.test(text), setWhy);
    assert.ok(!/FAIL/.test(text), setWhy);
    // Set equality, not order equality. The list above states which checks must run; where a check
    // sits in the output is not something this program controls. Four of them run inside a
    // canvas::image_on_load callback, and whether that callback fires before or after the
    // request_frame check is a race in the language, not a property of the fixture. Asserting the
    // order added a second claim nobody asked for, and it was a coin flip: at ba5811c08, 6 of 10
    // local runs of the js backend failed here with "same checks, different order" while all 93
    // checks passed. The missing/unexpected difference is what this gate is for and it is
    // unchanged; the observed order stays in the message so it can be read.
    assert.deepEqual([...observed].sort(), [...expectedHere].sort(), setWhy);
  });
}
