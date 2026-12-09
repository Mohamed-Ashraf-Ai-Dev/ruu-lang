# rescue/boxink-unadapted

These two files exist on no other ref: examples/kit-demo-ar/boxink.ruu and tests/kitfont_boxink.test.js,
both from 7e1f4a2 on fix/kittext-shaped-measure. That branch was cut against 42d3fd9, which predates the
face-based kittext, so it cannot apply, and its kittext half was superseded by f4a2810 "the metrics are
the faces, not a table" and 2516839.

They are kept because the test names an invariant worth keeping: a hug box around text must be the size
the same engine draws, at every size, so a box that does not change with the font size is not a
measurement.

They do not build against current kittext. boxink.ruu:45 calls kittext::shaped_metrics(f, px, px + px / 4)
with three arguments; the signature on main is shaped_metrics(f, fr, px, line_h), four arguments, because
metrics now carry a face for the RTL side as well as the LTR one. The compiler says exactly that:
error[E0216]: expected 4 argument(s), found 3, at boxink.ruu:45:36.

Adapting it means passing the Arabic face as the second argument, which is a change to a file the Arabic
lane owns. Nothing here was rewritten to make it compile: an adapted file that guessed at the face would
be a worse artifact than one that fails with the reason attached.
