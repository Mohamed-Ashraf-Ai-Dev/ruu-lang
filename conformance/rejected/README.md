# Programs the checker must reject

Each `.ruu` file here is refused by `ruu check` (a reference to a dead local must never reach a
backend). `tests/release_fixes.test.js` runs every file and fails if one is accepted.
