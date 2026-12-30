// THE UNITS INK AND COVERAGE ARE MEASURED IN, on the JS side: the twin of tests/helpers/ink.ruu.
//
// TWO UNITS LIVE HERE AND THEY ARE NOT INTERCHANGEABLE, because the renderer does two different things:
//
//   coverage01() - COVERAGE. The surface composites coverage in the encoded values it stores (since
//   25 Dec: at 50 per cent coverage a black-on-white surface gives 128, which is what a browser gives,
//   where the linear-light model gave 187 - tests/fixtures/browser_compositing_capture.json is the
//   measurement). Coverage is therefore linear in the stored byte: (v - bg) / (fg - bg). Reading it
//   through the sRGB inverse instead over-weights the dense part of a glyph, which is how a pen moved
//   125 thousandths of a pixel once measured as the ink moving 199.
//
//   srgbToLinear01() - LIGHT. Resampling still mixes in linear light (blit_scaled), so a measurement of
//   what colour lies between two samples still needs the exact sRGB inverse, not a 2.2 approximation.
//   tests/scale_filter.test.js is the caller that must keep this one.
//
// tests/ink_light_parity.test.js builds the Ruu side of the light curve and compares the two, so a
// change to either without the other fails.
export const LIGHT = 1000000;

// COVERAGE, from a pixel of a surface that composites encoded values: a byte between the background and
// the fill is the fraction of the pixel the fill covered. Defaults are white ink on black, which is what
// most probes in this suite draw.
export function coverage01(v, fg = 255, bg = 0) {
  return (v - bg) / (fg - bg);
}

// sRGB-encoded 0..255 back to linear 0..1: the LIGHT a byte stands for. For resampling measurements.
export function srgbToLinear01(v) {
  const f = v / 255;
  return f <= 0.04045 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
}

// The same, scaled by LIGHT and truncated, which is what ink.ruu's lin() returns.
export function srgbToLinearInt(v) {
  return Math.trunc(srgbToLinear01(v) * LIGHT);
}
