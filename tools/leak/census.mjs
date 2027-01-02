// A FIXTURE DIRECTORY NOBODY READS IS A FILE IN A TREE, NOT EVIDENCE.
//
// The gate already carries one census, for examples/leak: a row names a file there, and a file no
// row names is a program nothing builds. The tests/leak-* directories are the same hole one level
// up. The fixtures there are reached by a TEST (tests/leak_tuple.test.js builds tests/leak-tuple/)
// or by a row in the shape table, and a directory neither of them names is a set of programs no
// reader ever runs.
//
// THIS IS NOT HYPOTHETICAL. Four fixtures for a string-parameter free arrived in
// tests/leak-string-param/ with no test and no row. The leak gate ran, passed, and printed 77 rows
// with the change's own crash in the tree, because nothing had ever asked whether the new directory
// was read by anything. The unit that failed was the directory, so the directory is the unit here.
//
// WHY THE DIRECTORY AND NOT THE FILE: every consumer in this repo points at a directory
// (tests/leak-tuple/...) rather than at one fixture inside it, and a per-file rule would demand a
// justification for seventy-two files that are already read by name. The directory is also where a
// patch lands: a new tests/leak-<x>/ either has a test or it does not, and that is a question with
// an answer.
export function unreachedFixtureDirs({ dirs, filesByDir, consumers }) {
  const text = consumers.join('\n');
  const unreached = [];
  for (const dir of dirs) {
    const files = filesByDir[dir] ?? [];
    const base = dir.split('/').pop();
    const reached = files.some((f) => text.includes(f))
      || text.includes(`${dir}/`)
      || text.includes(dir)
      || text.includes(base);
    if (!reached) unreached.push({ dir, files });
  }
  return unreached;
}
