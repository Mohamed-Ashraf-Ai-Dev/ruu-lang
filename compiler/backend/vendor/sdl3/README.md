# SDL3 (vendored)

SDL 3.4.22, from the official release tarball
`https://github.com/libsdl-org/SDL/releases/download/release-3.4.22/SDL3-3.4.22.tar.gz`,
sha256 `60311d7eb782ba4db8dcf29c01c25e04071973a464a31dd96016dcdbe3ec9427`.
Licence: zlib, in `LICENSE.txt`, unmodified.

This is a **subset**, not the source tree: 230 of SDL's C sources - exactly the ones SDL's own build
compiles for the configuration in `config/SDL_build_config.h` - plus the headers those sources
include, the public `include/` tree, and the X11 headers the X11 driver needs.

## What is on and what is off

On: video (x11, offscreen, dummy, evdev), events, threads (pthread), timers, filesystem, loadso
(dlopen), io, storage, process, tray, locale.
Off: audio, joystick, haptic, hidapi, sensor, camera, render, gpu, power, wayland, kmsdrm, opengl,
opengles, vulkan, dbus, ibus, liburing.

## Build

    build.sh                          # libSDL3-host.a, this machine
    build.sh <zig> <triple> <out.a>   # one target, written exactly where you say

Needs zig (`$RUU_ZIG` or on PATH). Objects land in `obj-<name>/` and are skipped if present, so a
killed run resumes. The archives are build artifacts and are gitignored.

`build.sh` fails loudly and names every file if `sources.txt` lists something that is not in the
tree. That is deliberate: a shorter archive still links, and then behaves differently with no error.

## Where the config header came from

**Enumeration reference, not a build dependency.** One CMake configure of this same version was run
once, with the option set above, to enumerate two things: the source list CMake derives for those
options, and the `HAVE_*` block that describes this libc. Its output is not in this tree, nothing
regenerates `config/SDL_build_config.h`, and `build.sh` never calls CMake. The X11 block at the
bottom of the header was written by hand; that block is the part that decides what this build can
actually do on a desktop.

The reason for the shortcut is that a hand-written `HAVE_*` block is a silent behaviour change when
it is wrong, not a build error: SDL compiles its own fallback for a libc function it believes is
missing, and the archive then does something slightly different with nothing to show for it.

## How to add a subsystem back

1. Fetch the same tarball (sha256 above) and unpack it somewhere outside the tree.
2. Configure it once with the option you want on, e.g. `-DSDL_AUDIO=ON -DSDL_ALSA=ON`, and read the
   object list out of the generated `CMakeFiles/SDL3-static.dir/build.make`.
3. Add the new sources to `sources.txt` and copy those files plus any headers they include.
4. Turn the matching `#define` on in `config/SDL_build_config.h`.
5. `node --test tests/sdl3_vendor.test.js` - it fails if the list and the header disagree in either
   direction, which is the check that makes step 3 and 4 hard to get half right.
6. `./build.sh` and run a program that calls into the new subsystem. A driver that is compiled but
   never run is a claim, not a capability.

## X11 headers

`x11include/` holds the 46 X11 headers the X11 driver actually includes, taken unprivileged from
these Debian packages (all MIT/X11):

    libx11-dev 1.8.14-1, x11proto-dev 2025.1-1, libxext-dev 1.3.4-1+b4,
    libxrandr-dev 1.5.4-1+b4, libxfixes-dev 6.0.0-2, libxi-dev 1.8.4-1,
    libxcursor-dev 1.2.3-1, libxss-dev 1.2.3-1, libxrender-dev 0.9.13-1, libxtst-dev 1.2.6-1

X11 itself is loaded at run time, not linked: the archive has no undefined Xlib symbol and a program
links it with no `-lX11`. `SDL_VIDEO_DRIVER_X11_DYNAMIC` names `libX11.so.6`, and the eight
extension libraries are named the same way.

## The proof program

`example/drivers.c` is the smallest thing that shows the archive is real: it prints the compiled-in
video drivers, initialises one and prints which. The link line and the expected output are in the
file's header comment, including the one that matters - no `-lX11` anywhere on it.

## Limits, stated rather than discovered

- **Linux only.** There is no Android or wasm configuration here. SDL3's browser target is
  Emscripten, not wasi, so this vendor cannot follow the miniz and PCRE2 path to wasm32-wasi; its
  Android build expects the NDK. `build.sh` says so for a non-Linux triple instead of failing three
  minutes into a link.
- **The x11 driver is run, on a real X server.** Under `xvfb-run -a` (Xvfb, no window manager)
  `SDL_GetCurrentVideoDriver()` answers `x11`, which means SDL reached `libX11.so.6` through
  `SDL_x11dyn.c`'s dlopen table. A window is created, drawn and read back in
  `examples/sdl/window.ruu`: 64000 pixels asserted, 0 mismatches, plus a pushed quit event that the
  event loop terminates on. What is still not proved: a window manager, compositing, DPI scaling,
  vsync, real input, or anything on a phone.
