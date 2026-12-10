// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The one definition of "the reader of this stream is gone".
//
// A program whose stdout reader goes away must end the way a native program does: exit 141
// (128+SIGPIPE) and print nothing. Node does not report that with one errno. It raises EPIPE when
// the reader has closed the pipe, ECONNRESET when the other end goes away mid-write, and
// ERR_STREAM_DESTROYED when the stream was destroyed under it, and for this decision all three
// mean the same thing. Treating only EPIPE as that turned a closed reader into an ordinary write
// failure, which the CLI reported as "internal error while processing ..." with exit 1 (run
// 48530901715, tests/epipe_exit.test.js).
//
// This predicate used to be written out in four places, and only one of them was ever widened, so
// the same defect kept coming back in a different backend. It lives here now: the CLI
// (bin/ruu.js), the interpreter (compiler/interpreter/interpreter.js), the js runtime
// (compiler/backend/runtime.js) and the wasm harnesses (compiler/backend/wasm.js) all ask this
// function. The last two are copied into a build output, where the compiler is not there to
// import, so their emitter writes this function's own source text in place of the import
// (`pipeGone.toString()`, in compiler/backend/js.js and compiler/backend/wasm.js) instead of
// keeping a second spelling of the list. tests/pipe_gone.test.js holds both halves of that.
//
// Not in this list, deliberately: EAGAIN and EINTR, which mean the write has not gone through yet
// and the caller retries, and every other errno, which is a real failure and must not be swallowed.
export function pipeGone(error) {
  const code = error?.code;
  return code === 'EPIPE' || code === 'ECONNRESET' || code === 'ERR_STREAM_DESTROYED';
}
