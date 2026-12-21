// wasm host imports (marshalling) and the canvas library against real pixels in headless Chrome.
// Needs zig (RUU_ZIG) for the wasm builds and google-chrome for the browser checks; each part
// skips when its tool is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { dumpPageWhenReady, requirePageOutput } from './_chrome_page.mjs';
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
const build = (src, backend, target) => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-cv-'));
  const r = spawnSync(process.execPath, [cli, 'build', join(root, src), `--backend=${backend}`, ...(target ? [`--target=${target}`] : []), `--out=${out}`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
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

for (const backend of ['js', 'wasm']) {
  test(`canvas api_check in headless Chrome (${backend})`, { skip: backend === 'wasm' ? !(zig && chrome) : !chrome, timeout: 120000 }, async () => {
    const out = build('examples/canvas/api_check.ruu', backend, 'html');
    // Wait for the page's own completion signal, not a wall clock. The page sets
    // document.body.dataset.ready = "1" once the program has run and nothing is pending; the 30 s
    // deadline is a ceiling that kills a page that hangs, and when it expires the page is dumped
    // and this goes red with what was actually on it. A virtual-time budget was the wrong signal:
    // it expired while the page was still compiling or running, and the dump landed mid-run.
    const page = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000 });
    // AN EMPTY DUMP IS A PRECONDITION, NOT A VERDICT. The line that used to sit here was
    // `status: page.ready ? 0 : -1`: a shell exit code, computed and then asserted by nobody, which
    // folded the instrument's state into the shape of a program result and dropped it. Run
    // 50257314102 is what that costs - "the page produced no output (dump 0 bytes); ok lines 0 of 93
    // expected" is 93 failed assertions about the canvas program on a run where the wasm twin
    // passed in 8,953 ms. Either the browser produced output and the assertions below judge it, or
    // this throws a named PageUnavailableError saying the browser produced nothing and no assertion
    // about the program has run. There is no `status` field any more, because there was never a
    // program status to report: it was the harness's own ready flag wearing one.
    requirePageOutput(page, { dumpPath: join(out, 'page-unavailable.html'), deadlineMs: 30000 });
    const r = { stdout: page.html, stderr: page.error ?? '' };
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
    // The "no output at all" branches that used to live here are gone with the precondition: a page
    // that produced nothing has already thrown above, so what reaches this line produced something
    // and the only question left is how much. That is the one a human reads instead of `error: ''`.
    const pre = m[1];
    const shape = `the page produced ${pre.length} bytes of output in a dump of ${r.stdout.length} bytes`;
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
    const missing = EXPECTED_CHECKS.filter((c) => !observed.includes(c));
    const unexpected = observed.filter((c) => !EXPECTED_CHECKS.includes(c));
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
    assert.deepEqual([...observed].sort(), [...EXPECTED_CHECKS].sort(), setWhy);
  });
}
