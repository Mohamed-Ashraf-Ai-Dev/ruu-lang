// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The pixel seam, in one place, because TWO guards need the same list for different reasons and a
// second copy of it is how a guard stops covering what it claims:
//
//   tests/gfx_copies.test.js    compares the four copies of the drawing code, and needs to know which
//                               names are expected to differ per copy;
//   tests/gfx_seam_targets.js   builds a program that CALLS every seam function on the Android twin,
//                               and needs the same list to know what to call.
//
// It used to be a literal in gfx_copies.test.js only, and gfx_seam_targets carried a hand-written
// program that called the names somebody remembered: gfx::read_back sat in SEAM with nothing calling
// it on any device build. A list a person maintains beside a list a guard reads is the defect, so the
// list lives here and both read it.

// The pixel seam: this is the whole point of having four copies, so they are expected to differ.
export const SEAM = new Set([
  'new_canvas', 'px_get', 'px_set', 'px_fill_rect', 'plot', 'checksum', 'ppm',
  'blend_span', 'surface_probe', 'screen_canvas', 'has_surface',
]);
