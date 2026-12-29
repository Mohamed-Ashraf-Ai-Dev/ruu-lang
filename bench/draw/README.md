# bench/draw — what the drawing path costs

Two instruments and one rule. They exist because three apps in a row were called "slow" and each
time the answer was a different local fix; the drawing path is the language's, so its health is
measured here, on the language, and outlives any app.

## The rule

Read the rows as **ratios**, not as milliseconds. The absolute numbers belong to one machine; the
ratio between two calls that touch the same pixels belongs to the language.

The row that matters is `round_translucent` against `round_opaque`. The inside of a rounded rect is
full cover at any alpha, so the two must cost the same per pixel. On 26 Dec 2026 they did not:
`round_opaque` was 0 ms and `round_translucent` 13-14 ms on a 972x400 card, because the interior
fast path in `engine/gpu/gfx.llvm.ruu` was gated on `alpha(color) == 255` and every translucent
rounded rect - which is what every shadow layer is, since there is no blur primitive - ran the
float64 distance field over the whole rectangle with a `plot()` per pixel. A six-layer shadow was
84 ms; it is 3 ms. Nothing in the tree noticed for weeks.

## microbench.ruu — the engine

    RUU_ZIG=/path/to/zig node bin/ruu.js build bench/draw/microbench.ruu --backend=llvm \
      --module-root=engine/gpu --link=fb/shim_env.c --link=apps/naql/host_bridge_stub.c \
      --android-gfx --cap=args --out=/tmp/drawbench
    SHIM_W=1080 SHIM_H=2400 /tmp/drawbench/program

Prints one line: clear, opaque fill, translucent fill, opaque rounded rect, translucent rounded
rect, gradient, a six-layer shadow, at the size you asked for. `host_bridge_stub.c` is only there to
satisfy the host link; the program draws nothing else from the app.

## hostperf.ruu — an app

Same build line with `--module-root=<app dir>` added, because this one imports the app's own
`ui`, `state` and `fonts` and draws each screen once plus five steady-state frames:

    RUU_ZIG=/path/to/zig node bin/ruu.js build bench/draw/hostperf.ruu --backend=llvm \
      --module-root=apps/naql --module-root=engine/gpu \
      --link=fb/shim_env.c --link=apps/naql/host_bridge_stub.c --android-gfx --cap=args --out=/tmp/hp
    SHIM_W=1080 SHIM_H=2400 /tmp/hp/program

It prints per screen: first draw, five frames, and a framebuffer checksum. The checksum is the
guard for any change to the drawing path - run it before and after and the pixels must be identical.
One caveat learned the hard way: a screen that animates from the clock has no stable checksum
(`apps/naql`'s receive screen is a pulse), so check stability on the unmodified tree before reading
a changed value as a regression.

## Why the host and not a device

A host build with `--backend=llvm` is the same code the phone runs: the APK's `.so` is produced by
that backend (`compiler/backend/apk/build_android.js`). What the host cannot tell you is anything
about process start, dex load, or the wrapper - those need a device, and `tools/emu-perf.sh` is
where that lives.
