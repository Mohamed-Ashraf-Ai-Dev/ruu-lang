# Test fixtures

Files a test needs that are not built from this tree. Each one is pinned by digest in the script
that uses it, because a fixture that changes under a test makes the test's numbers describe a
program nobody can recover.

## ruugame-0.6.0-x86_64-release.apk

RuuGame 0.6.0, built by the GPU lane from its own tree at 84c90fa / c6e0d148, not from this
checkout. It is here so tools/emu.sh can answer one question on the emulator: does that game put a
frame on the screen, with its coin texture, its rings and its sfx pool working?

- sha256 27c1fb075cc5846f8bfc497af97d7b22b70aefbe78682b36039fb0af8d5bfcd3, 968,987 B
- package dev.ruu.game, versionCode 6, signed so it installs over the 0.2.0 already on a phone
- three entries: AndroidManifest.xml, classes.dex, lib/x86_64/libprogram.so
- one ABI, x86_64, which is why it installs on the emulator at all. This is a one-ABI build made
  before the two-ABI rule, not a product of it, and it should not be quoted as one.

## shapeprobe-release.apk

The native shaper probe: a program that names text::, loads a font compiled into itself and shapes
Arabic with it. It is here because until the x86_64 text stack existed, no program that names
text:: could be built for this emulator, so text:: shaping had never run on an Android device.

- sha256 6ffe116a0b66d671e5ef247d7d16febe0d51d7ee80755a7366fdaa6e057d043f, 5,779,290 B
- package dev.ruu.shapeprobe, release type
- both ABIs: lib/arm64-v8a/libprogram.so and lib/x86_64/libprogram.so (ELF e_machine 3e00)
- the font is inside the binary, so a difference in its six numbers cannot be a missing file

Its six lines must equal the host's, and tools/emu.sh compares them line for line:
font_load true / glyphs 4168 / run_len 4 / rtl 1 / clusters 6 4 2 0 / width 109.5 px

## Why these are here rather than built

Both artifacts come from lanes whose source is not in this checkout yet. An artifact with no
source in the tree is evidence about a program this repository cannot rebuild, which is exactly why
each is pinned by digest and why each should be deleted the moment its source lands and the
workflow can build it instead.
