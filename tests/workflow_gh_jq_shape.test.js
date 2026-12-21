// A `gh` FLAG IS NOT A jq EXPRESSION, AND `--jq` TAKES ONE EXPRESSION.
//
// The masrofy reproducibility canary wrote:
//
//   gh run list ... --json databaseId --jq --argjson before "$before" '[.[].databaseId] - $before ...'
//
// gh reads the token after --jq as its jq expression, so --argjson became the expression and
// "before" became a positional argument: `unknown command "before" for "gh run list"`, exit 1.
// That step failed on every scheduled run from 2026-12-14 to 2026-12-21 - the canary had never
// once reached the step that judges the delivery key, and a canary that is red every night for
// the same reason reads exactly like a canary nobody has looked at.
//
// WHAT THIS CHECKS: every `gh` invocation in the workflow and shell files, folded across line
// continuations, where `--jq` is followed by a token that starts with `-`. That is the shape that
// produced the defect.
// WHAT IT DOES NOT CHECK: whether the jq expression is correct, or whether any other gh flag was
// given a value of the wrong shape. It is a guard against this one shape, and it says so.
//
// THE FILE SET IT SEARCHES, so a count from this test can be read: every *.yml and *.yaml under
// .github/workflows, and every tracked *.sh in the repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const wfDir = join(root, '.github/workflows');
const workflowFiles = readdirSync(wfDir)
  .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
  .map((f) => join('.github/workflows', f));

const shellFiles = execFileSync('git', ['-C', root, 'ls-files', '*.sh'], { encoding: 'utf8' })
  .split('\n').map((l) => l.trim()).filter(Boolean);

const files = [...workflowFiles, ...shellFiles];

// Fold continuations so a command split over four lines is read as the one command it is.
function logicalLines(text) {
  const out = [];
  let buf = null;
  for (const line of text.split('\n')) {
    const body = line.replace(/\r$/, '');
    if (buf === null) buf = body; else buf = buf + ' ' + body.trim();
    if (buf.trimEnd().endsWith('\\')) { buf = buf.trimEnd().slice(0, -1); continue; }
    out.push(buf);
    buf = null;
  }
  if (buf !== null) out.push(buf);
  return out;
}

test('the scan reads the files it claims to: a guard over no files passes for the wrong reason', () => {
  assert.ok(workflowFiles.length >= 5, `only ${workflowFiles.length} workflow files were found`);
  assert.ok(shellFiles.length >= 10, `only ${shellFiles.length} tracked *.sh files were found`);
});

test('no gh invocation passes a flag where its --jq expression belongs', () => {
  const offenders = [];
  for (const f of files) {
    const lines = logicalLines(readFileSync(join(root, f), 'utf8'));
    lines.forEach((line, i) => {
      if (!/\bgh\s+[a-z]/.test(line)) return;
      const tokens = line.split(/\s+/);
      const at = tokens.findIndex((t) => t === '--jq');
      if (at === -1) return;
      const next = tokens[at + 1];
      if (next !== undefined && next.startsWith('-')) {
        offenders.push(`${f}:${i + 1}: --jq is followed by ${next}, so gh takes that as the expression`);
      }
    });
  }
  assert.deepEqual(offenders, [],
    'gh reads the token after --jq as its jq expression; give it one expression and pass ' +
    'jq options to jq itself:\n  ' + offenders.join('\n  '));
});

test('the shape this guard exists for is the shape the canary now avoids', () => {
  // A guard is only worth its runtime if the file it was written for is in the scanned set and
  // still calls gh with --jq at all. If the canary is rewritten to stop using --jq, the first
  // assertion above still holds, but this one tells the next reader that the original site moved.
  const canary = readFileSync(join(root, '.github/workflows/masrofy-canary.yml'), 'utf8');
  assert.ok(/gh run list[\s\S]*--json databaseId/.test(canary),
    'masrofy-canary.yml no longer lists runs with --json databaseId; re-read this guard against it');
});
