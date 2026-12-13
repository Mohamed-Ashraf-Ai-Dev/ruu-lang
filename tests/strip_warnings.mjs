// `ruu run` prints the checker's warnings above the program's own output; a built artifact cannot,
// because a warning is a compile-time diagnostic and the artifact has no front end. So every test
// that compares a build's stderr with the interpreter's has to drop the warning blocks from the
// interpreter's side. This module is that drop, and tests/warnings_stripped.test.js is its control:
// a message with a warning in front of it still compares equal to the same message without one, and
// the same warning-free message with a different reason still differs.
//
// A block, as bin/ruu.js prints it:
//
//   /tmp/p.ruu:3:13: warning[E0228]: 'a' is declared here and never used; remove it, or name it '_a'
//      |
//    3 | fn main() { let a = f(true); }
//      |             ^
//
// and, when a file has more warnings than the run shows, one line carrying the true number left:
//
//   /tmp/p.ruu: 5 more warnings in this file, not shown; `ruu check /tmp/p.ruu` lists every one
const HEADER = /^.*:\d+:\d+: warning\[[A-Za-z]+[0-9]+\]: /;
const GUTTER = /^(\s*\||\s*\d+\s*\|)/;
const REST = /^.*: \d+ more warnings? in this file, not shown; /;

export function stripWarnings(text) {
  const out = [];
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (HEADER.test(line)) {
      // The header, then the source excerpt under it: the gutter line, the numbered source line,
      // and the caret line. Nothing else belongs to the block.
      while (i + 1 < lines.length && GUTTER.test(lines[i + 1])) i++;
      continue;
    }
    if (REST.test(line)) continue;
    out.push(line);
  }
  return out.join('\n');
}
