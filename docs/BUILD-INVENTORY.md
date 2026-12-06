# The accumulation build: exactly what it must contain

One APK, one sha. This page is the checklist the build is held to: every landed change since the
last artifact, what each one adds to the phone run, and how to verify it is in the tree the build
comes from. Written 2026-12-06 06:15 EET against `gpu-game` at `f710065`.

## The artifact

| | |
| --- | --- |
| program | `examples/bench-game/main.ruu` (the only program in it) |
| project file | `examples/bench-game/ruu.json` - name `RuuGame`, package `dev.ruu.benchgame`, portrait, fullscreen, minSdk 24, entry `main.ruu` |
| modules it compiles against | `engine/gpu`, `compiler/stdruu`, `examples/android-arabic` (from `ruu.json`) |
| signing | `release`, keystore `gamebench.json` via `RUU_KEYSTORE` - the same key as every earlier build, so it installs over them |
| version | `ruu.json` still says versionCode 2 / versionName 0.2.0; the held 0.3.0 was produced with `--version-code=3 --version-name=0.3.0` on the command line. **For a CI build, bump `ruu.json` instead** (4 / 0.4.0), so the artifact carries its own version and no flag can be forgotten |

## The source requirement, and the one thing that is not true yet

The build sha must have **`f710065` as an ancestor**. Verified at 06:15 EET:

- `git log --oneline origin/main..gpu-game` lists **19 commits** - i.e. **`origin/main` (`5671240`) contains none of this work**. A CI build "from current main" today produces an APK with no named textures, no fontdraw on the GPU, no atlas line, no PIX, no retrigger, no trigger queue and no pool. It would look like the work and not be it.
- Merging `gpu-game` into `origin/main` is **clean**: no conflicts, verified with `git merge --no-ff --no-commit gpu-game` in a throwaway worktree of `origin/main`.
- The merged tree **builds and runs**: `ruu build examples/bench-game/main.ruu --backend=llvm` on the merge, run at 1080x2400 with `BENCH_FRAMES=1`, produced `DRAWS 24 QUADS 317 SPR 300`, both Arabic lines drawn, `PIX OK` (`/downloads/merged-bench-check.png`).
- So the gate is the merge, not the code.

## Every landed change, by sha, and what it puts on the phone

All of these are ancestors of `f710065` (checked one by one with `git merge-base --is-ancestor`).

| sha | what it adds to this build |
| --- | --- |
| `ec7ec25` | keygen refuses to replace an existing alias - the signing key outlives the machine |
| `1f63b45` | `gfx`: vsync-paced swap; the frame module the bench's loop is built on |
| `f440609` | `sprite`: quads batched by texture and tint through `ruu_gfx_tex_bind` - the draw-call count the bench asserts |
| `a0d9990` | `RUU_KEYSTORE` moves the default keystore path so a rebuild signs with the same key |
| `d12eea6` | shim: a clear paints the framebuffer when there is no scaled surface (host-side; keeps the host picture honest) |
| `d61a686` | fontdraw fixed-point into `shape::draw_rtl`; the combined game bench itself |
| `5415b64` | bench: raw frame delta instead of the clamped `dt`, the work/present split, the wrapper position query every 30 frames |
| `a59ba85` | `channel`: look for the reply before sleeping, then poll every 3 ms (this one is **already in `origin/main` as `daec828`**) |
| `ca87cc2` | bench: where the fontdraw bake's time goes |
| `00b6d35` | tests pinning the two fontdraw cache hazards (host test, not in the APK) |
| `0926ed2` | image: the rect seam held to the reference across a clip boundary |
| `3628331` | rect seam bench (host example, not in the APK) |
| `41fdffb` | `docs/AUDIO.md` and the bench header's device facts (docs, not in the APK) |
| `0c52b52` | **the measurement build**: frame split, 300 sprites, two audio trigger paths, HUD |
| `7797bbf` | fontdraw draws through the GPU from an atlas; `atlas_check` proves 0 differing pixels against the canvas path in three cases |
| `6171d85` | **named textures**: `img_upload` returns a fresh id, `tex_bind`, `img_free`, 64 live in the shim, driver-limited on the device; `tex4_check` (host example) |
| `f0e9eb6` | **PIX point-for-point at one offset**, plus the two instrument defects it exposed (the background literal that made every sample count as ink, and the oracle crop that sat 4 px off and clipped the right edge) |
| `a90d8b3` | `sound::retrigger`: seek 0 + start in one wrapper call; wrapper branch in `MainActivity.java` |
| `f710065` | `sound::trigger` (one file per trigger, no wait), `sound::Pool` (N decoded voices, round-robin trigger), and the wrapper's 4 ms queue drain thread |

## What the held 0.3.0 already contains, and what it does not

0.3.0 was built from `f0e9eb6`, so it **does** contain named textures and fontdraw-on-the-GPU and the
atlas line with PIX - the whole GPU-text story. It does **not** contain `a90d8b3` or `f710065`, and
its wrapper `classes.dex` predates the retrigger branch. Since the bench calls neither `retrigger`
nor `trigger` nor the pool, its phone run would measure exactly what the newer build measures; what
the newer build adds is the audio API on the phone, unexercised.

## What the build must not contain, and what is not in it

- the logical-canvas upscale: **not started**, on instruction.
- `tex4_check`, `atlas_check`, `rect_seam`, `bake_bench`: host examples, never in the APK.
- SoundPool: not implemented; MediaPlayer only.
- a non-blocking `play_once`: still blocking, because the decode happens inside the call.

## What only his phone can answer

Nothing on this list can be measured anywhere else, because the host shim rasterizes triangles in
software and its timings price the shim:

1. the frame cost itself - `W` (work before the present), `SW` (the present), and `MAX` (the worst single frame of each);
2. the atlas text path on real GL - `ATLB` (first draw: shape, bake, pack, upload), `ATLP` (100 cached pushes), and `PIX` against the oracle at one offset;
3. the real cost of the PIX probe's 792 readbacks at frame 3 - `pix_probe_ms`, and whether it shows up in `raw_dt_max`;
4. the audio path under the new trigger: whether the 4 ms queue drain feels like a trigger, how many voices mix cleanly, and whether `retrigger` cuts a voice or overlaps it.

## How this was verified

```sh
git log --oneline origin/main..gpu-game                     # 19 commits, none in main
git merge-base --is-ancestor <sha> f710065                  # each row of the table above
git worktree add /tmp/mtest origin/main && git -C /tmp/mtest merge --no-ff --no-commit gpu-game
                                                            # clean, no conflicts
ruu build examples/bench-game/main.ruu --backend=llvm ...   # on the merge: builds
SHIM_W=1080 SHIM_H=2400 BENCH_FRAMES=1 ...                  # DRAWS 24 QUADS 317, PIX OK
```
