# Test fixtures

Files a test needs that are not built from this tree. Each one is pinned by digest in the script
that uses it, because a fixture that changes under a test makes the test's numbers describe a
program nobody can recover.

## ruugame-0.5.0-x86_64-release.apk

RuuGame 0.5.0, built by the GPU lane from its own tree, not from this checkout. It is here so
tools/emu.sh can answer one question on the emulator: does that game put a frame on the screen?
Its sha256 is 6cea7901f5a197a6077319b34016d28504b9f230ec653878f1eded4b933811ff, 965,995 B, package
dev.ruu.game, one ABI (lib/x86_64/libprogram.so, ELF e_machine 3e00), which is why it installs on
the x86_64 emulator at all.

It should be deleted the moment the game's source is in the tree and the workflow can build it:
an artifact with no source in the tree is evidence about a program this repository cannot rebuild.
