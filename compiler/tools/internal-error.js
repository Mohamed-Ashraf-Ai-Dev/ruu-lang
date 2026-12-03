// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// What the command line prints when the compiler itself fails. A stack trace is not an
// error message: the user gets the file being processed and one line saying what broke,
// and the stack stays behind RUU_DEBUG for whoever has to fix the compiler.
export function describeInternalError(e, file, debug = false) {
  const name = file ?? 'ruu';
  const at = file ? ` while processing ${file}` : '';
  const msg = e && e.message ? e.message : String(e);
  const lines = [
    `${name}: internal error${at}: ${msg}`,
    'this is a bug in ruu, not in your program. Set RUU_DEBUG=1 to see the stack.',
  ];
  if (debug && e && e.stack) lines.push(e.stack);
  return lines;
}
