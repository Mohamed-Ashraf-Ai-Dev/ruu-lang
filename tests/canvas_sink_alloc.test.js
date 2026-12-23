// RATIO-GAP: it runs at ratio 1. Its subject is the allocation counter - one buffer and one ImageData
// for a hundred frames - and the buffer is DEVICE sized and keyed by the ratio, so a ratio-2 run is a
// different buffer size and is the next case to add here. It cannot see a sink that reallocates only
// when the ratio changes, because it never changes the ratio.
// A frame loop that makes its sink per frame allocates no buffer per frame.
//
// This is the allocation the pixel tests cannot see and no Ruu-side instrument can see either: the
// object is an ImageData the HOST makes, so it is counted in canvas_host.js and reported through
// canvas::image_data_allocs(). The natural way to write a UI frame is to make what the frame needs,
// and if that is the expensive way then every app is expensive and nobody knows why - so the buffer
// belongs to the canvas and a new sink over the same canvas refills the buffer that exists.
//
// RED-BEFORE, MEASURED, on this tree: with the reuse in buffer_for disabled, the same fixture over
// 100 frames printed `buffers 100` and `imagedata 100`; with it, `buffers 1` and `imagedata 1`. The
// assertion is the counter, so a change that puts the allocation back names the number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dumpPageWhenReady, GL_ARGS } from './_chrome_page.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const have = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = process.env.RUU_ZIG ? have(process.env.RUU_ZIG, ['version']) : have('zig', ['version']);
const chrome = have('google-chrome', ['--version']);

test('canvas sink: a sink made per frame allocates no buffer per frame', { skip: !(zig && chrome), timeout: 120000 }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ruu-sinkalloc-'));
  const b = spawnSync(process.execPath, [cli, 'build', join(root, 'tests/canvas_sink/per_frame.ruu'), '--backend=js', '--target=html', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr + b.stdout);
  const r = await dumpPageWhenReady('file://' + join(out, 'program.html'), { deadlineMs: 30000, args: GL_ARGS });
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(r.html);
  const text = (m ? m[1] : '').replace(/<[^>]+>/g, '');
  const frames = /frames (\d+) acc (\d+)/.exec(text);
  const buffers = /buffers (\d+)/.exec(text);
  const idata = /imagedata (\d+)/.exec(text);
  assert.ok(frames && buffers && idata, `the page printed no counters: ${text.slice(0, 300)}`);
  // The loop did the work: a loop that drew nothing would allocate nothing either.
  assert.equal(Number(frames[1]), 100, `the loop ran ${frames[1]} frames, not 100`);
  assert.ok(Number(frames[2]) > 0, 'the loop accumulated nothing, so it drew nothing');
  assert.equal(Number(buffers[1]), 1, `${buffers[1]} buffers for 100 frames - a sink made per frame is allocating one a frame`);
  assert.equal(Number(idata[1]), 1, `${idata[1]} ImageData objects for 100 frames - the buffer is being re-made instead of refilled`);
});
