// THE CHEAP DETECTOR: a rendering test that runs at one device pixel ratio has to SAY SO.
//
// Every rendering test in this tree used to run at ratio 1, where a canvas's logical size and its
// backing store are the same numbers. That is why the buffering text sink could ask for
// getImageData(0, 0, logical w, logical h) and blit it back at (0,0) and pass the whole suite: at
// ratio 2 it captured the top-left quarter of the surface and drew into that quarter (0 of 57,600
// pixels differing at ratio 1, 9,540 of 230,400 at ratio 2, worst channel 191). On a 3x phone the
// text would have come out at a third of its size in the corner, and no test in the tree could see
// it. A default of 1 is how that happened; a default of 1 that somebody has to write down is a
// default somebody notices.
//
// So this file reads the tree. A test that renders - it launches a browser, installs a canvas or GL
// host, or asks for a device scale factor - must either run the ratio matrix from
// tests/_render_ratios.mjs, or carry one line saying why its subject cannot see the ratio and what
// that costs. This is the same rule a capture follows when it names the DPR it was taken at.
//
// It is a source scan, not a browser run: it costs milliseconds, it runs on every push, and it fails
// on the file somebody adds next month that renders at the default and says nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECLARATION, MATRIX_MARKERS, RATIOS, FRACTIONAL_RATIOS } from './_render_ratios.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// WHAT MAKES A FILE A RENDERING TEST, and why this is not a list of imports.
//
// A fixed list of helper names goes quiet exactly when the tree grows: the file somebody adds next
// month imports a wrapper nobody listed, launches a browser through it, and the scan waves it
// through - which is the failure mode this whole file exists to prevent. So the test is a property
// of the code a test can REACH: follow its relative imports (a wrapper that imports the driver that
// spawns the browser is the same act as importing the driver), and ask whether anything in that
// closure spawns a browser, drives the DevTools protocol, installs a canvas or GL host, or asks the
// browser for a device scale factor.
//
// A test that merely builds HTML and reads the file it wrote is not here - no canvas is measured -
// and neither is a compiler test that happens to say "canvas".
const LAUNCHES_A_BROWSER = [
  /--remote-debugging-port/,
  /DevTools listening on/,
  /--headless\b/,
  /--dump-dom/,
  /--virtual-time-budget/,
  /--screenshot\b/,
  /['"`](?:google-chrome|chromium|chromium-browser)['"`]/,
  /Page\.navigate|Emulation\.setDeviceMetricsOverride/,
  /deviceScaleFactor\s*:|force-device-scale-factor/,
];
const INSTALLS_A_HOST = [
  /installCanvasHost\s*\(/,
  /installGlHost\s*\(/,
  /dumpPageWhenReady\s*\(/,
  /\bwithPage\s*\(/,
  /launchChromeOnPort\s*\(/,
  /webglCapability\s*\(|\brequireWebGL\s*\(/,
];
const RENDERS = [...LAUNCHES_A_BROWSER, ...INSTALLS_A_HOST];

// The relative modules a file pulls in, resolved against the tests directory. A specifier that is
// not relative is a package and not ours to follow.
const IMPORT = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;

function closure(start, read) {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const text = read(f);
    if (text === null) continue;
    for (const m of text.matchAll(IMPORT)) {
      const spec = m[1];
      const base = new URL(spec, 'file://' + f).pathname;
      for (const candidate of [base, base + '.mjs', base + '.js', base + '/index.mjs', base + '/index.js']) {
        if (read(candidate) !== null) { stack.push(candidate); break; }
      }
    }
  }
  return [...seen];
}

// Files that are tests rather than helpers. The helpers are the instruments the tests share; they
// have no ratio of their own to declare, they are handed one.
const isTestFile = (name) => /\.test\.js$/.test(name) || /\.e2e\.mjs$/.test(name);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue;
      walk(p, out);
    } else if (isTestFile(entry)) out.push(p);
  }
  return out;
}

/**
 * The scan, as a pure function of a map of path -> source, so the control below can run it against
 * files that are not in the tree. Returns `{rendering, matrix, declared, silent}` where `silent` is
 * the list that has to be empty: rendering tests that name no ratio and give no reason.
 */
export function scan(sources, { files } = {}) {
  const rendering = [], matrix = [], declared = [], silent = [];
  const read = (p) => (files ? files(p) : null);
  for (const [path, text] of sources) {
    // The file itself, plus everything it can reach through a relative import.
    // The closure starts at this file, so the reader has to answer for it too - otherwise the first
    // import is never followed and the scan goes quiet, which is the bug this control caught.
    const reachable = files ? closure('/' + path, (p) => (p === '/' + path ? text : read(p))) : [];
    const sources_ = [text, ...reachable.filter((f) => '/' + path !== f).map((f) => read(f) ?? '')];
    if (!sources_.some((t) => RENDERS.some((re) => re.test(t)))) continue;
    rendering.push(path);
    const m = DECLARATION.exec(text);
    const usesMatrix = MATRIX_MARKERS.some((k) => text.includes(k));
    if (usesMatrix) matrix.push(path);
    if (m) declared.push({ path, why: m[1].trim() });
    if (!usesMatrix && !m) silent.push(path);
  }
  return { rendering, matrix, declared, silent };
}

const sources = new Map(walk(here).map((p) => [relative(root, p).split(sep).join('/'), readFileSync(p, 'utf8')]));
// The reader the closure follows imports with: absolute path in, source or null out.
const files = (abs) => { try { return readFileSync(abs, 'utf8'); } catch { return null; } };

test('every rendering test runs the ratio matrix or says why it cannot', () => {
  const { rendering, matrix, declared, silent } = scan(sources, { files });
  assert.ok(rendering.length >= 15, `the scan found ${rendering.length} rendering tests, which is too few to be reading the tree`);
  assert.deepEqual(
    silent,
    [],
    `${silent.length} rendering test(s) name no device pixel ratio and give no reason:\n  ${silent.join('\n  ')}\n` +
    'A test that renders runs at ratios 1, 2 and 3 (tests/_render_ratios.mjs), or it carries one line\n' +
    '"RATIO-INDEPENDENT: <why its subject cannot see the ratio>" or "RATIO-GAP: <what it cannot see>".\n' +
    'A default of 1 is how the buffering text sink nearly shipped a third-size string in the corner of\n' +
    'a 3x phone: nothing in the tree could see the configuration the phone actually runs at.',
  );
  // Both routes have to be in use, or the rule is one nobody exercises.
  assert.ok(matrix.length >= 5, `only ${matrix.length} rendering tests run the ratio matrix`);
  assert.ok(declared.length >= 5, `only ${declared.length} rendering tests declare why they do not`);
});

test('the tree covers the whole-number ratios and a fractional one', () => {
  // The matrix is only worth having if 3 (his phone) and a fractional ratio are actually reached.
  // A tree that ran only at 1 and 2 would pass a sink that is right at even ratios and wrong at odd
  // ones, and a tree that ran only at whole numbers would miss the rounding a 1.5 display produces.
  assert.deepEqual(RATIOS, [1, 2, 3], 'the matrix is 1, 2 and 3; 3 is what the phone reports');
  assert.ok(FRACTIONAL_RATIOS.some((r) => r === 1.5 || r === 1.25), 'a fractional ratio is in the list');
  const matrixUsers = [...sources].filter(([, t]) => MATRIX_MARKERS.some((k) => t.includes(k)));
  const fractional = matrixUsers.filter(([, t]) => /FRACTIONAL_RATIOS|1\.5\b|1\.25\b/.test(t));
  assert.ok(fractional.length >= 1,
    'no rendering test runs at a fractional ratio: 1.5 and 1.25 are what a zoomed browser and a scaled ' +
    'Windows display report, and a rounding assumption that held at 1 and 2 breaks there');
  const three = matrixUsers.filter(([, t]) => /RATIOS\b|ratioCases\(/.test(t));
  assert.ok(three.length >= 1, 'no rendering test runs at ratio 3, which is the ratio the phone reports');
});

// THE CONTROL. A rule that cannot fail on the file it is for is a comment. This runs the same scan
// over three synthetic files: one that renders at the default ratio and says nothing (the defect this
// file exists for), one that declares why it cannot see the ratio, and one that runs the matrix.
test('the scan bites on a silent ratio-1 rendering test, and accepts the two honest shapes', () => {
  const silent = `import { dumpPageWhenReady } from './_chrome_page.mjs';\ntest('a page', async () => { await dumpPageWhenReady('file://x'); });\n`;
  const declared = `import { dumpPageWhenReady } from './_chrome_page.mjs';\n// RATIO-INDEPENDENT: the page draws no canvas; it asserts a JSON line the compiler printed.\ntest('a page', async () => { await dumpPageWhenReady('file://x'); });\n`;
  const matrix = `import { dumpPageWhenReady } from './_chrome_page.mjs';\nimport { ratioCases } from './_render_ratios.mjs';\nfor (const { dpr, name } of ratioCases('a page')) test(name, () => { void dpr; void dumpPageWhenReady('file://x'); });\n`;
  const plain = `test('a compiler test', () => {});\n`;

  const bad = scan(new Map([['tests/<silent>.test.js', silent], ['tests/<plain>.test.js', plain]]));
  assert.deepEqual(bad.silent, ['tests/<silent>.test.js'], 'a rendering test that names no ratio must be reported');

  const good = scan(new Map([
    ['tests/<silent>.test.js', silent],
    ['tests/<declared>.test.js', declared],
    ['tests/<matrix>.test.js', matrix],
  ]));
  assert.deepEqual(good.silent, ['tests/<silent>.test.js'], 'a declaration or the matrix must clear the file');
  assert.deepEqual(good.declared.map((d) => d.path), ['tests/<declared>.test.js']);
  assert.deepEqual(good.matrix, ['tests/<matrix>.test.js']);
  assert.deepEqual(scan(new Map([['tests/<plain>.test.js', plain]])).rendering, [], 'a test that renders nothing is not in scope');

  // AND A BROWSER REACHED THROUGH A WRAPPER IS STILL A BROWSER. This is the file that will exist next
  // month: it imports a helper this scan has never heard of, and the helper spawns Chrome. A scan that
  // keys on a list of import names waves it through, which is the failure mode the scan exists to
  // prevent - so it follows the relative imports and looks for the launch itself.
  const viaWrapper = `import { openPage } from './_brand_new_helper.mjs';\ntest('a page', async () => { await openPage('file://x'); });\n`;
  const wrapper = `import { spawn } from 'node:child_process';\nexport const openPage = (url) => spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', url]);\n`;
  const wrapped = scan(
    new Map([['tests/<via_wrapper>.test.js', viaWrapper]]),
    { files: (abs) => (abs.endsWith('/tests/_brand_new_helper.mjs') ? wrapper : null) },
  );
  assert.deepEqual(wrapped.silent, ['tests/<via_wrapper>.test.js'],
    'a test that launches a browser through an unlisted wrapper must be reported, not waved through');
});

// THE PAGE AND THE TREE AGREE, OR THE PAGE IS A DOCUMENT THAT DRIFTED. docs/RATIO-GAPS.md is the
// one-screen list of what this suite cannot see; a test that declares a gap and is missing from it is
// a gap nobody will read, and a file listed there that no longer declares one is a page lying about
// the tree. Both directions are checked.
test('docs/RATIO-GAPS.md lists exactly the tests that declare a gap', () => {
  const { declared, matrix } = scan(sources, { files });
  const page = readFileSync(join(root, 'docs', 'RATIO-GAPS.md'), 'utf8');
  // A file "appears" when its path is written on the page, with or without the tests/ prefix.
  const names = new Set(declared.map((d) => d.path.replace(/^tests\//, '')));
  const missing = [...names].filter((n) => !page.includes(n));
  assert.deepEqual(missing, [], `declaring tests that docs/RATIO-GAPS.md does not mention: ${JSON.stringify(missing)}`);
  const listed = [...page.matchAll(/tests\/[\w./-]+\.(?:test\.js|e2e\.mjs)/g)].map((m) => m[0]);
  const declares = new Set([...declared.map((d) => d.path), ...matrix]);
  const stale = [...new Set(listed)].filter((p) => !declares.has(p) && !p.endsWith('_render_ratios.mjs'));
  assert.deepEqual(stale, [], `docs/RATIO-GAPS.md names tests that declare nothing: ${JSON.stringify(stale)}`);
});
