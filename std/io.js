// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// io: writing text out and reading text in.
//
// The registry owns the streams: createRegistry({ out, err, readStdin }) decides
// where text goes. The defaults write to the process's stdout/stderr and read the
// process's stdin. Tests pass their own writers, which is why nothing here touches
// `process` directly.

import { BadArg, safe, ok, err } from './values.js';

const text = (v, what) => {
  if (typeof v !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return v;
};

export function register(reg) {
  reg.define('io::print', 1, safe((s) => {
    reg.out(text(s, 'value'));
  }));
  reg.define('io::print_line', 1, safe((s) => {
    reg.out(text(s, 'value') + '\n');
  }));
  reg.define('io::eprint', 1, safe((s) => {
    reg.err(text(s, 'value'));
  }));
  reg.define('io::eprint_line', 1, safe((s) => {
    reg.err(text(s, 'value') + '\n');
  }));
  // Reads one line, without the newline. End of input is Err('io::eof').
  reg.define('io::read_line', 0, safe(() => {
    const line = reg.readStdin();
    if (line === null || line === undefined) return err('io::eof', 'no more input');
    if (typeof line !== 'string') throw new BadArg('std::internal', 'the input reader returned a non-string');
    return ok(line.endsWith('\n') ? line.slice(0, -1) : line);
  }));
  // Reads everything that is left. End of input is an empty string, not an error.
  reg.define('io::read_all', 0, safe(() => {
    const rest = reg.readStdin(true);
    if (rest === null || rest === undefined) return ok('');
    if (typeof rest !== 'string') throw new BadArg('std::internal', 'the input reader returned a non-string');
    return ok(rest);
  }));
  // Pushes whatever is buffered out to the operating system. The interpreter and the js backend
  // hand every write to the host as it happens (a file or a terminal synchronously, a pipe
  // queued), so there is nothing buffered to push and this returns at once; it exists so that a
  // program written against a buffered stream keeps working when it is ported.
  reg.define('io::flush', 0, safe(() => undefined));
}
