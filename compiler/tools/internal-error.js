// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// What the command line prints when the compiler itself fails. A stack trace is not an
// error message: the user gets the file being processed and one line saying what broke.
//
// The stack is not left behind RUU_DEBUG any more. A crash that happens once in a hundred builds
// cannot be reproduced on request, so "set RUU_DEBUG and try again" is a dead end, and a crash
// inside the worker thread never reached this function with a stack at all. Every internal error
// now writes the whole story - message, stack, argv, the file being processed, the runtime - to a
// file, and the two lines name that file. RUU_DEBUG only adds the stack to the terminal as well.
import { writeFileSync, mkdirSync, writeSync } from 'node:fs';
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

// A throw nothing caught, and a rejection nothing awaited, are internal errors too, and both used to
// leave a build looking successful. Node's default for the first is a stack on stderr and exit 1;
// for the second, inside a worker thread, it is only a warning, so `ruu build` could print its
// success line and exit 0 while an async failure had already been swallowed. A build that did not
// build and says it did is the worst thing this command can do: the user ships a stale artifact and
// believes it is new. Both now write a report and exit non-zero, even when the report itself cannot
// be written - the exit code is the part that must never be wrong.
//
// The report is written synchronously, inside the handler, before the process exits: nothing here
// depends on a flush at exit.
export function installCrashHandlers(fileFor, thread = 'main') {
  let handled = false;
  const handle = (e, note) => {
    if (handled) return;
    handled = true;
    try {
      const lines = describeInternalError(e, fileFor ? fileFor() : null, !!process.env.RUU_DEBUG, { thread, note });
      for (const line of lines) writeSync(2, `${line}\n`);
    } catch { /* a crash report that throws is worse than no report */ }
    process.exit(1);
  };
  process.on('uncaughtException', (e) => handle(e, 'uncaught exception'));
  process.on('unhandledRejection', (e) => handle(e, 'unhandled rejection'));
}

// A rejection nothing awaited, and a callback that throws, are reported at the end of the turn they
// happen in - after the microtask queue drains. A success exit inside that same turn ends the
// process first, so the failure never reaches the handlers above: `ruu build` prints its success
// line and exits 0 while an async failure was already on its way to being reported. One turn of the
// event loop before exiting is enough for both to be seen, and a handler that sees one exits 1 by
// itself. A timer is the later of the two phases: `setImmediate` runs in the check phase of this
// turn, before a `setTimeout(0)` scheduled earlier can fire, so the timer would still be lost.
export async function exitAfterDrain(code = 0) {
  await new Promise((resolve) => setTimeout(resolve, 0));
  process.exit(process.exitCode ?? code);
}
