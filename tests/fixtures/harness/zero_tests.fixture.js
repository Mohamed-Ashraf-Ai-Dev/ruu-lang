// A test file that declares nothing. It exists so tests/harness_zero_tests.test.js can prove the
// runner refuses to call it a pass: node --test runs it, finds no tests, prints "# tests 0" and
// exits 0, and before this fixture existed that was indistinguishable from a green file.
//
// It is a .fixture.js and lives under tests/fixtures/ so no lane picks it up: a file here that
// declared no tests and was handed to a lane would be exactly the defect it exists to catch.
