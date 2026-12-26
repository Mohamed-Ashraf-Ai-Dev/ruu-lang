// A PIXEL COMPARED AGAINST ZERO IS A CATEGORY ERROR, not a style preference.
//
// gfx::px_get returns 0 only OUT of bounds (engine/gpu/gfx.llvm.ruu: `if x < 0 || y < 0 || x >= c.w
// || y >= c.h { return 0; }`), and gfx::rgb(r, g, b) is rgba(r, g, b, 255), so a cleared surface
// reads 0x000000FF and every in-bounds pixel is nonzero. There is no program in which an in-bounds
// `px_get(...) != 0` means "this pixel was drawn": it is true everywhere.
//
// That is how the Arabic device stage failed twice. Its ink scan tested `gfx::px_get(...) != 0`,
// reported the whole 1080-pixel canvas as ink for both the case and its control, and read as a
// layout failure. The fact it got wrong was in the tree the whole time - examples/gfx/gfx_selftest
// asserts `px_get(&c, 3, 3) == 255` for "a new canvas is opaque black" - three files away, in a test
// of a different program. A fact that lives in another program's test needs a check that travels.
//
// SCOPE, stated so nobody reads more into it than it holds: this reads .ruu source lines that call a
// pixel getter and compare the result to 0 on the SAME line. A site that stores the pixel in a
// variable and compares the variable later is not seen here; the four legitimate sites below are
// each listed with the reason they are legitimate, so an unlisted one is a site nobody justified.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every site that compares a pixel getter with 0, with the sentence that justifies it. A new one
// fails this test until somebody writes that sentence, which is the point.
//
// A SITE IS ITS CODE, NOT ITS LINE NUMBER. These entries were keyed on file:line, and the Arabic series
// moved two of them - examples/gfx/gfx_fb_selftest.ruu:39 -> 41 and examples/canvas/api_check.ruu:419
// -> 502 - without touching a single comparison, so the list reported two ghosts and two strangers at
// once while nothing about the code had changed. A line number is a position; the source line is the
// identity. The line is still reported when a check fails, so a reader can go straight to it.
const ALLOWED = [
  {
    file: 'examples/gfx/gfx_selftest.ruu',
    text: 'bad += check("outside reads 0", gfx::px_get(&c, -1, 0) == 0 && gfx::px_get(&c, 20, 0) == 0);',
    why: "asserts px_get's own out-of-bounds contract: -1 and 20 on a 20-wide canvas are outside it, and 0 is what the getter returns there",
  },
  {
    file: 'examples/gfx/gfx_fb_selftest.ruu',
    text: 'bad += check("outside reads 0", gfx_fb::px_get(&c, -1, 0) == 0 && gfx_fb::px_get(&c, 20, 0) == 0);',
    why: 'the same out-of-bounds contract for the gfx_fb framebuffer module',
  },
  {
    file: 'examples/canvas/api_check.ruu',
    text: 'check("set_pixel/pixel", canvas::pixel(d, 1, 2) == 4278190335 && canvas::pixel(d, 0, 0) == 0);',
    why: 'a different surface: the 2D canvas\'s fresh pixel really is 0 (transparent), and the same line asserts opaque red as 0xFF0000FF',
  },
];

const PIXEL_CALL = /\b(?:gfx::px_get|gfx_fb::px_get|canvas::pixel|gfx::pixel)\s*\(/;
const ZERO_TEST = /[!=]=\s*0\b/;

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules' || name === 'vendor' || name === 'zig-cache' || name === '.zig-cache') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith('.ruu')) out.push(p);
  }
  return out;
}

const sites = [];
for (const path of walk(root, [])) {
  const rel = relative(root, path);
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((text, i) => {
    // a comment that mentions the pattern is not a site
    const code = text.replace(/\/\/.*$/, '');
    if (PIXEL_CALL.test(code) && ZERO_TEST.test(code)) sites.push({ file: rel, line: i + 1, text: text.trim() });
  });
}

test('every pixel-against-zero comparison is one somebody justified', () => {
  const unexplained = sites.filter((s) => !ALLOWED.some((a) => a.file === s.file && a.text === s.text));
  assert.deepEqual(
    unexplained.map((s) => `${s.file}:${s.line}  ${s.text}`),
    [],
    'a pixel compared with 0 where the getter returns 0 only out of bounds, and nothing says why:\n  ' +
      unexplained.map((s) => `${s.file}:${s.line}  ${s.text}`).join('\n  '),
  );
});

test('the allow-list still describes real sites, so it cannot rot into a list of ghosts', () => {
  const missing = ALLOWED.filter((a) => !sites.some((s) => s.file === a.file && s.text === a.text));
  assert.deepEqual(
    missing.map((a) => `${a.file}  (${a.why})\n    no longer reads: ${a.text}`),
    [],
    'listed sites that no longer compare a pixel with 0 - the code changed or the comparison went, and the entry should go with it:\n  ' +
      missing.map((a) => `${a.file}`).join('\n  '),
  );
});

test('every allowed site carries a reason', () => {
  for (const a of ALLOWED) assert.ok(a.why && a.why.length > 20, `${a.file} has no reason written for it`);
});
