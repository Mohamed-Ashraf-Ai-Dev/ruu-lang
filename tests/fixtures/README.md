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

It should be deleted the moment the game's source is in the tree and the workflow can build it: an
artifact with no source in the tree is evidence about a program this repository cannot rebuild.
