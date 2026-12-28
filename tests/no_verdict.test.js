// The no-verdict classifier is proved against the three jobs that were killed on 27 December 2026,
// with their real annotation text and their real step shapes, and against the control that matters
// most: an ordinary red - a lane that ran its tests and failed one - must NOT be classified as a
// shutdown. Without that control the check would report every red as "no verdict", which is a worse
// instrument than none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, annotationsByJobName } from '../tools/ci/no-verdict.mjs';

// run 52150347016, job 161259572694, "test lane 2 of 6 (node 22)", 18:11:15Z -> 18:42:15Z
const exit143 = {
  name: 'test lane 2 of 6 (node 22)',
  conclusion: 'failure',
  steps: [
    { name: 'Set up job', conclusion: 'success' },
    { name: 'Run actions/checkout@v4', conclusion: 'success' },
    { name: 'Test (lane 2 of 6)', conclusion: 'failure' },
    { name: 'Skip gate', conclusion: null },
  ],
  annotations: [
    'Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24: actions/checkout@v4.',
    'Process completed with exit code 143.',
  ],
};

// run 52148157845, job 161252595200, "test lane 0 of 6 (node 22)", 17:58:44Z -> 19:08:45Z
const lostCommunication = {
  name: 'test lane 0 of 6 (node 22)',
  conclusion: 'failure',
  steps: [
    { name: 'Set up job', conclusion: 'success' },
    { name: 'Test (lane 0 of 6)', conclusion: null },
    { name: 'Skip gate', conclusion: null },
  ],
  annotations: ['The hosted runner lost communication with the server. Anything in your workflow that terminates the runner process, starts a Docker container, or makes network calls to the server will also cause this failure.'],
};

// The control: a lane that ran its tests and failed one of them. This is a statement about the change.
const ordinaryRed = {
  name: 'test lane 0 of 6 (node 22)',
  conclusion: 'failure',
  steps: [
    { name: 'Set up job', conclusion: 'success' },
    { name: 'Test (lane 0 of 6)', conclusion: 'failure' },
  ],
  annotations: [
    'not ok 1 - every conformance program the wasm backend accepts matches ruu run',
    'lane 0: every conformance program the wasm backend accepts matches ruu run',
    'lane 0 tests did not pass (outcome: failure)',
  ],
};

// The fourth shape: a red whose annotation says it did not pass and names nothing.
const unnamedRed = {
  name: 'test lane 3 of 6 (node 22)',
  conclusion: 'failure',
  steps: [{ name: 'Test (lane 3 of 6)', conclusion: 'failure' }],
  annotations: ['lane 3 tests did not pass (outcome: failure)'],
};

// A green is not a verdict question at all.
const green = { name: 'test lane 4 of 6 (node 22)', conclusion: 'success', steps: [], annotations: [] };

test('exit 143 is a shutdown, and the sentence says no verdict', () => {
  const c = classify(exit143);
  assert.equal(c.kind, 'exit-143');
  assert.match(c.message, /no verdict about this head/);
  assert.match(c.message, /the change was not measured/);
  assert.match(c.message, /Test \(lane 2 of 6\)/);
});

test('lost communication is the same class as exit 143, not a different one', () => {
  const c = classify(lostCommunication);
  assert.equal(c.kind, 'lost-communication');
  assert.match(c.message, /no verdict about this head/);
});

test('a completed job with null steps is a shutdown even with no annotation at all', () => {
  const c = classify({ ...lostCommunication, annotations: [] });
  assert.equal(c.kind, 'null-steps');
  assert.match(c.message, /no verdict about this head/);
});

test('CONTROL: an ordinary red is not a shutdown and is left alone', () => {
  assert.equal(classify(ordinaryRed), null);
});

test('a red that names no subject is reported as a red without a subject, not as a shutdown', () => {
  const c = classify(unnamedRed);
  assert.equal(c.kind, 'unnamed-red');
  assert.match(c.message, /no verdict about this head/);
});

test('CONTROL: a green is never classified', () => {
  assert.equal(classify(green), null);
});

// THE INSTRUMENT'S OWN CRASH, from run 52183255097, job "no verdict is not a failure", 2026-12-28:
// `(api(...) ?? []).map is not a function`. The annotations endpoint was asked with a JOB id where it
// takes a CHECK-RUN id, answered 404 with an object, and the job died with a TypeError - a red that
// says nothing about the change, produced by the check that exists to say when a red says nothing.
// These three cases are the three ways that call can come back wrong, and each one must be a refusal
// (a precondition) rather than a classification or a crash.
test('a job whose check run cannot be found is a refusal, not an empty annotation list', () => {
  const r = annotationsByJobName({
    jobs: [{ name: 'test lane 1 of 6 (node 22)', conclusion: 'failure' }],
    checkRuns: [{ id: 11, name: 'some other job' }],
    fetchAnnotations: () => ({ ok: true, body: [] }),
  });
  assert.match(r.refused, /no check run with that name/);
});

test('annotations that come back as an object are a refusal, not a crash', () => {
  const r = annotationsByJobName({
    jobs: [{ name: 'test lane 1 of 6 (node 22)', conclusion: 'failure' }],
    checkRuns: [{ id: 11, name: 'test lane 1 of 6 (node 22)' }],
    fetchAnnotations: () => ({ ok: false, status: 404, body: { message: 'Not Found' }, why: 'HTTP 404: Not Found' }),
  });
  assert.match(r.refused, /HTTP 404: Not Found/);
});

test('the check-run id is the one the annotations are asked for, not the job id', () => {
  const asked = [];
  const r = annotationsByJobName({
    jobs: [{ id: 999, name: 'test lane 1 of 6 (node 22)', conclusion: 'failure' }],
    checkRuns: [{ id: 11, name: 'test lane 1 of 6 (node 22)' }],
    fetchAnnotations: (id) => { asked.push(id); return { ok: true, body: [{ message: 'not ok 1 - something' }] }; },
  });
  assert.deepEqual(asked, [11]);
  assert.deepEqual(r.annotations.get('test lane 1 of 6 (node 22)'), ['not ok 1 - something']);
});
