# The drawing buffer, on three machines

One sentence, because it is the thing that stops this being reopened from the beginning: **the bytes
the drawing path writes into the framebuffer are identical on the host, on aarch64 under qemu, and on
Android.** Everything that is still unexplained happens after the buffer.

## What was measured, and where

`tests/draw_writers/main.ruu` draws the same picture through each writer - `plot()` one pixel at a
time, `px_fill_rect()` one span a row, `blend_span()` one translucent span a row - and prints a
checksum of the framebuffer after each, plus the FNV-1a hash of the whole frame, for three pictures:
full width, under an integer clip a third of the screen wide, and under a clip whose edge falls
inside a pixel.

| machine | plot | rect | span | fb (full width) | fb_clip | fb_fp |
| --- | --- | --- | --- | --- | --- | --- |
| host, x86_64 Linux, LLVM backend, `fb/shim_env.c` | 2867068221 | 2867068221 | 3677106426 | 3714f84dedd7ac83 | c2d706d3bea72283 | 7e779fb45f2d2d83 |
| Android, x86_64 emulator, API 30, SwiftShader (run 52036970809) | 2867068221 | 2867068221 | 3677106426 | 3714f84dedd7ac83 | c2d706d3bea72283 | 7e779fb45f2d2d83 |
| aarch64 under qemu, reference rasterizer | as reported by the perf lane's cross-architecture differential; its numbers live with that report |

Every per-row readback agreed too: `bad_rows=0` on both machines that printed it, which is the check
that a row did not land at the wrong address even if a checksum collided.

## What this does not say

It does not say the screen is right. It says the buffer is right. On 27 Dec 2026 a build drew
horizontal bands on a phone while every one of these numbers matched, and the phone's own screenshot
is the proof that the **surface** was wrong there: `screencap` reads the composited surface, not our
framebuffer, and the smears were in it. So the fault is between the buffer and the surface - the
upload, the draw, the swap - and that is the only space left.

## Why a green here is not a green for a phone

The host has no present at all: `fb/shim_env.c`'s swap writes a PPM and returns. An emulator has a
real EGL present but a software rasteriser (SwiftShader), which copies synchronously. Neither is a
driver that reads our texture while we are writing the next frame into it, and that is the one
mechanism the remaining evidence points at: one texture, no fence, and a frame that now reaches the
present in 23 ms instead of 33. `tests/draw_writers/main.ruu` and `tools/draw-writers.sh` exist to
give a device the chance to disagree with the host, and the pair of hashes they print (`fb` and
`surface`) is the only comparison in this repository that crosses the present.
