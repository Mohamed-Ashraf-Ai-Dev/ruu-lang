// THE DEVICE PIXEL RATIO A RENDERING TEST RUNS AT, NAMED RATHER THAN INHERITED.
//
// The canvas host composes the screen's device pixel ratio: a program lays out in logical pixels and
// the backing store is that size times the ratio, with the context carrying setTransform(r,0,0,r,0,0).
// So a canvas has two coordinate systems, and several calls live in the other one from their
// neighbours - gl_viewport and gl_scissor take logical values while the buffer is not, gl_read_pixels
// takes logical in and returns device-sized out, getImageData and putImageData are device-pixel while
// canvas widths are logical.
//
// A test that renders at ratio 1 cannot see any of that, because at ratio 1 the two systems are the
// same numbers. That is how the buffering text sink shipped asking for getImageData(0, 0, logical w,
// logical h) and blitting it back at (0,0): 0 of 57,600 pixels differ at ratio 1, 9,540 of 230,400 at
// ratio 2, worst channel 191. Every rendering test in the tree was at ratio 1 and every one of them
// passed it.
//
// So this module is the one place the ratios are listed, and a rendering test names the ones it runs
// at. tests/render_ratio_declared.test.js reads the tree and fails a rendering test that neither runs
// the matrix nor says in one line why its subject cannot see the ratio - the same way a capture has
// to name the DPR it was taken at, because a default nobody writes down is a default nobody notices.
//
// 3 is what his phone reports. 2 alone is not enough: a sink can be right at even ratios and wrong at
// odd ones. And 1.5 / 1.25 are what a Windows display or a zoomed browser gives - a fractional ratio
// is where a rounding assumption that held at 1 and 2 breaks, and it is the configuration nobody runs.

/** The whole-number ratios every rendering test runs at. 3 is the phone; 2 is the cheap control. */
export const RATIOS = [1, 2, 3];

/**
 * Ratios that are not whole numbers: a 150% Windows display, a 125% one, a zoomed browser. A logical
 * pixel covers a fractional device area here, so anything that assumed it can multiply by an integer
 * - a block of r by r device pixels, a truncation, a tiling - breaks. At least one rendering test in
 * the tree has to run at one of these; tests/render_ratio_declared.test.js requires it.
 */
export const FRACTIONAL_RATIOS = [1.5, 1.25];

/** Every ratio the suite knows how to run at, whole numbers first. */
export const ALL_RATIOS = [...RATIOS, ...FRACTIONAL_RATIOS];

/**
 * Chrome's flags for a ratio. The flag is only added above 1: 1 is the browser's default, and a flag
 * that says "do the default" hides which runs actually moved the ratio.
 */
export const chromeArgsForRatio = (dpr, base = []) => (dpr === 1 ? [...base] : [...base, `--force-device-scale-factor=${dpr}`]);

/** The ratio, for a failure message: "ratio 2" rather than "2". */
export const ratioLabel = (dpr) => `ratio ${dpr}`;

/** A test name that carries the ratio it runs at, so a run log says which ratios actually ran. */
export const ratioName = (base, dpr) => `${base} (${ratioLabel(dpr)})`;

/**
 * The matrix as a list of `{dpr, name}` for a `for ... of` around a test declaration. A test that
 * iterates this cannot silently stay at 1, because 1 is one of three names it declares.
 */
export const ratioCases = (base) => ALL_RATIOS.map((dpr) => ({ dpr, name: base ? ratioName(base, dpr) : ratioLabel(dpr) }));

/**
 * The declaration a rendering test makes when its subject genuinely cannot see the ratio, or when it
 * can be made to see it only by changing the thing it measures. It returns the reason so a caller can
 * put it in a test's diagnostic, and it throws on a reason too short to say anything: "n/a" is the
 * silence this whole module exists to replace.
 */
export function ratioIndependent(reason) {
  const why = String(reason ?? '').trim();
  if (why.length < 30) {
    throw new Error(`ratioIndependent needs a reason that says what the test cannot see (got ${JSON.stringify(why)}); ` +
      'a declaration shorter than a sentence is the silence this rule replaces');
  }
  return why;
}

/** How the detector recognises a declaration in a source file. The reason must follow on the line. */
export const DECLARATION = /^[^\n]*RATIO-(?:INDEPENDENT|GAP|MATRIX):[ \t]*(\S.{19,})$/m;

/** The markers a file uses to run the matrix rather than a single ratio. */
export const MATRIX_MARKERS = ['ratioCases(', 'RATIOS', 'ALL_RATIOS', 'FRACTIONAL_RATIOS', 'chromeArgsForRatio(', 'ratioName('];
