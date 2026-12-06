// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// path: lexical paths, without touching the filesystem.
//
// Every function here is a pure text operation on the forward-slash form, the same form on
// every platform and every backend. Windows accepts forward slashes in the paths it is
// given, so a program that builds its paths with this module works there unchanged; only
// path::separator reports the host's own main separator ('\\' on Windows).
//
// Rules, the same for every function:
//   * '/' separates. A trailing '/' is not part of the last component.
//   * A path is absolute when it starts with '/'. There are no drive letters here: on
//     Windows, "C:/a" is a relative path with one component, "C:".
//   * '..' is resolved by text alone (normalize drops the component before it), so the
//     answer does not depend on where the path really points. Symlinks are the filesystem's
//     business, not this module's.
//   * An empty path is "." after normalize, has no file name, and has no parent.

import { BadArg, safe } from './values.js';

const checkStr = (v, what = 'value') => {
  if (typeof v !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  return v;
};

// [start, end) of the last component, ignoring trailing separators.
function fileNameSpan(p) {
  let e = p.length;
  while (e > 0 && p[e - 1] === '/') e--;
  let s = e;
  while (s > 0 && p[s - 1] !== '/') s--;
  return [s, e];
}

// [start, end) of the extension without its dot, or [0, 0) when there is none.
function extSpan(p) {
  const [s, e] = fileNameSpan(p);
  let dot = e;
  for (let i = e; i > s; i--) if (p[i - 1] === '.') { dot = i - 1; break; }
  // A leading dot is a hidden name, not an extension; a trailing dot has nothing after it.
  if (dot === e || dot === s || dot + 1 === e) return [0, 0];
  return [dot + 1, e];
}

function normalizeText(p) {
  const abs = p.startsWith('/');
  const out = [];
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') { out.pop(); continue; }
      if (abs) continue; // ".." at the root is the root
      out.push('..');
      continue;
    }
    out.push(part);
  }
  const body = out.join('/');
  if (abs) return '/' + body;
  return body === '' ? '.' : body;
}

function parentOf(p) {
  let e = p.length;
  while (e > 0 && p[e - 1] === '/') e--;
  if (e === 0) return p.length > 0 ? '/' : '.';
  let s = e;
  while (s > 0 && p[s - 1] !== '/') s--;
  if (s === 0) return '.';
  let t = s;
  while (t > 0 && p[t - 1] === '/') t--;
  return t === 0 ? '/' : p.slice(0, t);
}

export function register(reg) {
  reg.define('path::separator', 0, safe(() => (typeof process !== 'undefined' && process.platform === 'win32' ? '\\' : '/')));
  reg.define('path::is_absolute', 1, safe((p) => checkStr(p).startsWith('/')));
  reg.define('path::normalize', 1, safe((p) => normalizeText(checkStr(p))));
  reg.define('path::file_name', 1, safe((p) => {
    const [s, e] = fileNameSpan(checkStr(p));
    return p.slice(s, e);
  }));
  reg.define('path::extension', 1, safe((p) => {
    const [s, e] = extSpan(checkStr(p));
    return s === e ? '' : p.slice(s, e);
  }));
  reg.define('path::stem', 1, safe((p) => {
    checkStr(p);
    const [s, e] = fileNameSpan(p);
    const [xs] = extSpan(p);
    return p.slice(s, xs > 0 ? xs - 1 : e);
  }));
  reg.define('path::parent', 1, safe((p) => parentOf(checkStr(p))));
  reg.define('path::with_extension', 2, safe((p, ext) => {
    checkStr(p);
    let x = checkStr(ext, 'extension');
    if (x.startsWith('.')) x = x.slice(1);
    const [, e] = fileNameSpan(p);
    const [xs] = extSpan(p);
    const stemEnd = xs > 0 ? xs - 1 : e;
    const head = p.slice(0, stemEnd);
    return x === '' ? head : head + '.' + x;
  }));
  reg.define('path::components', 1, safe((p) => {
    const n = normalizeText(checkStr(p));
    if (n === '.') return { $vec: [] };
    if (n === '/') return { $vec: ['/'] };
    const abs = n.startsWith('/');
    const parts = n.split('/').filter((x) => x !== '');
    return { $vec: abs ? ['/', ...parts] : parts };
  }));
}
