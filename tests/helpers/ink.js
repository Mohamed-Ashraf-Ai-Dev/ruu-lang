// THE UNIT INK IS MEASURED IN, on the JS side: the twin of tests/helpers/ink.ruu.
//
// This renderer blends in linear light, so a pixel's stored sRGB byte is not its coverage. Decode it
// before counting, or a measurement moves per cent when the ink only moved pixels. Both sides state
// the same curve; tests/ink_light_parity.test.js builds the Ruu one and compares the two, so a change
// to either without the other fails.
export const LIGHT = 1000000;

// sRGB-encoded 0..255 back to linear 0..1: the coverage the pixel was drawn at.
export function srgbToLinear01(v) {
  const f = v / 255;
  return f <= 0.04045 ? f / 12.92 : Math.pow((f + 0.055) / 1.055, 2.4);
}

// The same, scaled by LIGHT and truncated, which is what ink.ruu's lin() returns.
export function srgbToLinearInt(v) {
  return Math.trunc(srgbToLinear01(v) * LIGHT);
}
