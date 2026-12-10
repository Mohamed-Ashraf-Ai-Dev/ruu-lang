// A test file that registers no tests.
//
// This is not a placeholder and not a mistake: it is the fixture for the empty-file rule in
// tools/skip-gate.mjs, kept exactly as it would be if a real file's cases had stopped registering.
// The registration below sits behind a condition that is false, which is the shape a real
// regression takes - a flag read wrong, an import that returns nothing, a guard that never opens.
//
// A file like this runs cleanly. node reports it as ONE PASSING TEST, the file itself, with no skip
// line for the skip gate to read, so nothing in the suite notices that the cases inside it never
// ran. The gate notices by name.
const enabled = false;

if (enabled) {
  test('a case that never registers', () => {});
}
