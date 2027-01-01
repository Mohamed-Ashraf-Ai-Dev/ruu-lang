// A file whose only case sits behind a condition that is false. It declares one case and registers
// none, which is the shape that used to report as one passing test: node prints a single top-level
// entry NAMED AFTER THE FILE, so a count of top-level entries cannot tell this apart from a file with
// one real case. The gate reads the name, not only the number.
import test from 'node:test';

if (false) {
  test('a case that never registers', () => {});
}
