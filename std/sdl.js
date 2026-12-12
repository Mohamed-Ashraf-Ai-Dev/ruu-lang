// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// sdl: window and video through the vendored SDL3 - the driver list, which driver is running, the
// SDL version, and the error text when a call fails.
//
// HOST ONLY, and the reason is the vendor's rather than a missing archive: SDL3's browser target is
// Emscripten rather than wasi, and its Android build expects the NDK, so compiler/backend/vendor/sdl3
// carries one configuration and it is Linux. A cross target gets a sentence naming that limit from
// the llvm backend, and the interpreter and the js backend answer Err(sdl::unsupported_backend) here.
//
//   sdl3::init() -> Result<bool>            initialise video; Err(sdl::init_failed) with the reason
//   sdl3::quit() -> int64
//   sdl3::driver_count() -> int64           the video drivers compiled into this build
//   sdl3::driver_name(i) -> string          "" when there is no driver at that index
//   sdl3::current() -> string               the driver in use, "" when video is not initialised
//   sdl3::version() -> string               SDL's own version, "3.4.22"
//   sdl3::error() -> string                 SDL_GetError(), for a caller that wants the last message
//
// A program calls sdl::init and friends (compiler/stdruu/sdl.ruu), which turn the codes into Results.
import { BadArg, safe } from './values.js';

const refuse = (what) => () => {
  throw Object.assign(new Error(`${what} is Err(sdl::unsupported_backend): it needs the llvm backend, because the vendored SDL3 is host-only (SDL3's browser target is Emscripten, not wasi, and its Android build expects the NDK)`), { code: 'sdl3::unsupported_backend' });
};

export function register(reg) {
  reg.define('sdl3::init', 0, safe(refuse('sdl3::init')));
  reg.define('sdl3::quit', 0, safe(refuse('sdl3::quit')));
  reg.define('sdl3::driver_count', 0, safe(refuse('sdl3::driver_count')));
  reg.define('sdl3::driver_name', 1, safe(refuse('sdl3::driver_name')));
  reg.define('sdl3::current', 0, safe(refuse('sdl3::current')));
  reg.define('sdl3::version', 0, safe(refuse('sdl3::version')));
  reg.define('sdl3::error', 0, safe(refuse('sdl3::error')));
  reg.define('sdl3::window', 3, safe(refuse('sdl3::window')));
  reg.define('sdl3::fill', 4, safe(refuse('sdl3::fill')));
  reg.define('sdl3::fill_rect', 8, safe(refuse('sdl3::fill_rect')));
  reg.define('sdl3::present', 1, safe(refuse('sdl3::present')));
  reg.define('sdl3::pixel', 3, safe(refuse('sdl3::pixel')));
  reg.define('sdl3::close_window', 1, safe(refuse('sdl3::close_window')));
  reg.define('sdl3::push_quit', 0, safe(refuse('sdl3::push_quit')));
  reg.define('sdl3::wait_quit', 1, safe(refuse('sdl3::wait_quit')));
}
