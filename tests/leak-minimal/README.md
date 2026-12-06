Minimal programs for the returned-struct-holding-a-Vec free (compiler/backend/llvm.js, site 2).
NOT yet wired into node:test. Build each with --backend=llvm --module-root=examples/demo/kitweb, change the
loop count (100 -> 400), run under tools/leak/mtrack_live.c and compare LIVE total/bytes: both must be equal.
- returned_struct_vec.ruu: must be flat (was +2 blocks / 8,216 B per iteration).
- new_canvas_loop.ruu: must be flat (was +2 blocks / 131,096 B per iteration).
- struct_wraps_param_vec.ruu: the Vec arrives as a parameter, so the callee owns it and the caller must NOT free the
  struct's field. Must print "100200 2 2" at 100 iterations (400: "1600800 2 2") and not crash. It still leaks
  (+4 blocks/iteration) both before and after the change, by design of the conservative proof; the point is no
  double free and no negative live count.
