// Fixture: a run that is killed part-way, like a shell timeout or an OOM kill. It never reaches its
// summary line. Used by tests/harness-completeness.test.js.
import test from 'node:test';

test('one', () => {});
test('two', () => {
  process.kill(process.pid, 'SIGKILL');
});
test('three', () => {});
