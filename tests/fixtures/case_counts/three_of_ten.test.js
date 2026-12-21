// A file that declares ten cases and registers three. Every case is a real test(); seven are behind a
// condition that is false, which is what a refactor that breaks a describe() block looks like. The
// count alone reads as "3 tests, 3 pass" and the file looks green; the recorded count is what makes
// the loss visible.
import test from 'node:test';

for (let i = 0; i < 3; i++) test(`case ${i} registers`, () => {});
for (let i = 3; i < 10; i++) {
  if (false) test(`case ${i} does not`, () => {});
}
