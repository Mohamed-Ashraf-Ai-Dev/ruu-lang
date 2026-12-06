// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// What the command line prints when the compiler itself fails. A stack trace is not an
// error message: the user gets the file being processed and one line saying what broke.
//
// The stack is not left behind RUU_DEBUG any more. A crash that happens once in a hundred builds
// cannot be reproduced on request, so "set RUU_DEBUG and try again" is a dead end, and a crash
// inside the worker thread never reached this function with a stack at all. Every internal error
// now writes the whole story - message, stack, argv, the file being processed, the runtime - to a
// file, and the two lines name that file. RUU_DEBUG only adds the stack to the terminal as well.
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Where the report goes. RUU_CRASH_DIR exists so a test (and a CI lane) can point it somewhere it
// can read back; the default is the system temporary directory, which every platform has.
export function crashReportDir() {
  return process.env.RUU_CRASH_DIR || tmpdir();
}

// Write the report and return its path, or null when even that failed. Reporting a crash must not
// throw: a crash report that dies while reporting is worse than no report at all.
export function writeCrashReport(e, file, extra = {}) {
  try {
    const dir = crashReportDir();
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = join(dir, `ruu-crash-${stamp}-${process.pid}.log`);
    const stack = e && e.stack ? e.stack : '(the error carried no stack)';
    const cause = e && e.cause ? `\ncause: ${e.cause && e.cause.stack ? e.cause.stack : String(e.cause)}` : '';
    const lines = [
      `when: ${new Date().toISOString()}`,
      `node: ${process.version} ${process.platform}/${process.arch}`,
      `pid: ${process.pid}${extra.thread ? ` (${extra.thread})` : ''}`,
      `argv: ${JSON.stringify(process.argv)}`,
      `cwd: ${process.cwd()}`,
      `file: ${file ?? '-'}`,
      ...(extra.note ? [`note: ${extra.note}`] : []),
      '',
      `message: ${e && e.message ? e.message : String(e)}`,
      '',
      'stack:',
      stack,
      cause,
      '',
    ];
    writeFileSync(path, lines.join('\n'));
    return path;
  } catch {
    return null;
  }
}

export function describeInternalError(e, file, debug = false, extra = {}) {
  const name = file ?? 'ruu';
  const at = file ? ` while processing ${file}` : '';
  const msg = e && e.message ? e.message : String(e);
  const report = writeCrashReport(e, file, extra);
  const lines = [
    `${name}: internal error${at}: ${msg}`,
    report
      ? `this is a bug in ruu, not in your program. The stack, the arguments and the file are in ${report}`
      : 'this is a bug in ruu, not in your program. The stack could not be written to a file; set RUU_DEBUG=1 to print it here',
  ];
  if (debug && e && e.stack) lines.push(e.stack);
  return lines;
}
