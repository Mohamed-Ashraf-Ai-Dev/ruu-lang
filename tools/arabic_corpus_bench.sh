#!/bin/sh
# The Arabic corpus, timed. NOT a gate: it takes about a minute, which is too slow for every push and
# exactly right for the one time somebody touches the font path.
#
# What it is for: this is the only run in the tree that shapes every Arabic string the project cares
# about in one process, so a cost added to the hot path shows up here as a wall clock rather than as a
# test failure. ttf::face_identity was changed to read the whole table directory to fix a cache
# collision, and this run caught that the naive version made shaping three times slower - a wrong key
# answers in microseconds, a right key computed per glyph did not.
#
#   sh tools/arabic_corpus_bench.sh
#
# Expected, same box, same command, three versions:
#   main before the key change             65 s   360 strings, exit 0
#   the key computed on every lookup      >110 s  stopped at 207 strings, about three times slower
#   the key hoisted onto the parsed face   67 s   360 strings, exit 0
# The last line must be "CORPUS 360 strings shaped", and the sha of everything before it is
# 091553e6f9b6da650c0af373314c8f993eac27f84562984975e8cb9f4124c111 - the same baseline
# tests/arabic_corpus.test.js pins. If that sha moves, shaping changed; the test is the gate.
set -e
cd "$(dirname "$0")/.."
start=$(date +%s)
node bin/ruu.js run examples/kit-demo-ar/arabictest.ruu > /tmp/arabic_corpus.out
end=$(date +%s)
tail -1 /tmp/arabic_corpus.out
echo "seconds $((end - start))"
