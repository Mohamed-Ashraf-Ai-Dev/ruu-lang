// Standard library names that were RENAMED, with where they went and why.
//
// An alias keeps the trap and hides it behind a deprecation nobody reads; a name that no longer
// resolves costs one compile and teaches the fix. The one that matters: gfx::draw_text was the 5x7
// bitmap fallback carrying the name of the normal way to draw text, and every app drew its UI with
// it - the first real one looked like a terminal and was rejected over it.
//
// Both places that resolve a module member read this: compiler/semantic/checker.js (for a name in
// scope) and compiler/modules/loader.js (for `mod::name`). It lives in its own file so neither has
// to import the other.
export const RENAMED_STD = {
  'gfx::draw_text': {
    to: 'gfx::draw_text_bitmap',
    why: 'that is the 5x7 bitmap font, not the text call. For text a person reads use font::draw '
      + '(compiler/stdruu/font.ruu: a real face, shaped, antialiased); for the bitmap font on purpose '
      + 'use gfx::draw_text_bitmap',
  },
};
