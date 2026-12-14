// Name what a canvas page did when it did not print its checks, and keep the dump.
//
// Two unrelated branches went red on 9 Dec with the same sentence (runs 48393289918 and
// 48397535819): "the page produced no output (dump 207669 bytes, pre#out 0 bytes); ok lines 0
// against the floor of 90". That says the page loaded and wrote nothing. It does not say which of
// four different bugs that was, and each has a different owner:
//
//   no-output-element  the page has no <pre id="out"> at all - the fixture or the template is wrong
//   ready-and-silent   the program signalled ready and wrote nothing - the program, or the build it
//                      ran, produced no checks at all
//   never-ready        the page never signalled ready inside the deadline - a hang or a boot failure
//   ran-short          it wrote something and stopped - the checks that are missing are named
//
// A count cannot separate those, so the count stays and a word goes beside it. The dump is written
// out as well: 207 KB of page is the only record of what the page actually was, and the log keeps
// its length and nothing else.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export const CANVAS_FAILURE_VERDICTS = ['no-output-element', 'ready-and-silent', 'never-ready', 'ran-short'];

// The page's own output box, and the checks it wrote there. Same extraction the canvas host test
// uses, in one place so the verdict and the message cannot disagree about what the page said.
export function readCanvasOutput(html) {
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(html ?? '');
  const pre = m ? m[1] : null;
  const text = (pre ?? '').replace(/<[^>]+>/g, '');
  const observed = text.split('\n').filter((l) => l.startsWith('ok ')).map((l) => l.slice(3));
  return { hasPre: pre !== null, pre, text, observed, okLines: observed.length };
}

export function classifyCanvasFailure({ html, ready }) {
  const { hasPre, text } = readCanvasOutput(html);
  if (!hasPre) return 'no-output-element';
  if (text.trim() === '') return ready ? 'ready-and-silent' : 'never-ready';
  return 'ran-short';
}

// Write the dump somewhere a person can open it after the run, and say where. RUNNER_TEMP is the
// job's own scratch directory, which is what a failure step uploads; a local run gets the temp
// directory instead, so the same code works on a box and on a runner.
export function captureCanvasDump({ html, tag = 'page', dir = process.env.RUNNER_TEMP ?? tmpdir() }) {
  const safe = String(tag).replace(/[^A-Za-z0-9_.-]+/g, '-');
  const path = join(dir, `canvas-failure-${safe}.html`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, html ?? '');
  return path;
}
