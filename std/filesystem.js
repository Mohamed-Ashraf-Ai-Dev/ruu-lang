// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// filesystem: reading, writing and listing files, with explicit errors.
//
// Every call that can fail returns Result with a stable code:
//   fs::not_found     the path does not exist
//   fs::exists        create_dir hit an existing path
//   fs::not_a_dir     list_dir or remove_dir on something that is not a directory
//   fs::is_dir        read_text or write_text on a directory
//   fs::permission    the OS refused (EACCES/EPERM/EROFS)
//   fs::outside_root  the path escapes the registry's root, when one is set
//   fs::not_utf8      read_text on a file that is not valid UTF-8
//   fs::io            any other operating-system error
//
// The registry may be created with a root directory. When it is, every path is
// resolved inside that root and `..` can never climb out. With no root, paths
// behave like any other program's paths: relative to the working directory.
//
// Three functions answer a yes/no question: exists, is_file and is_dir. Their
// signature is bool, so a path that cannot be used at all (empty, a NUL byte,
// outside the root) is answered `false` rather than turned into an error a bool
// position cannot carry; the functions that open the path report the reason.

import { readFileSync, writeFileSync, appendFileSync, existsSync, statSync, readdirSync, readlinkSync, mkdirSync, rmSync, rmdirSync, renameSync, realpathSync, lstatSync, openSync, readSync, closeSync } from 'node:fs';
import { resolve, join, basename, dirname, sep, isAbsolute } from 'node:path';
import { BadArg, safe, ok, int64, nulRefusal } from './values.js';

const checkPath = (p, what = 'path') => {
  if (typeof p !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
  if (p.length === 0) throw new BadArg('fs::bad_path', 'path is empty');
  if (p.includes('\0')) throw new BadArg('fs::bad_path', 'path contains a NUL byte');
  return p;
};

// Symlinks: the textual check above cannot see them. Resolve the nearest existing ancestor
// of the path (and of the root) and require the real location to stay inside the real root.
// A dangling symlink counts as an escape. (A race between check and use is not closed.)
const realInsideRoot = (abs, root) => {
  const real = (p) => {
    const rest = [];
    let cur = p;
    for (;;) {
      try { return join(realpathSync(cur), ...rest.reverse()); } catch (e) {
        // A link chain that never lands is fs::io on every backend, not an escape and not a hang:
        // the native builds and wasm say the same, and the message names the loop.
        if (e && e.code === 'ELOOP') {
          throw new BadArg('fs::io', `too many links while resolving: ${p} (a cyclic link, or a chain longer than 40)`);
        }
        try { if (lstatSync(cur).isSymbolicLink()) return null; } catch { /* not there */ }
        const d = dirname(cur);
        if (d === cur) return p;
        rest.push(basename(cur));
        cur = d;
      }
    }
  };
  const r = real(root), a = real(abs);
  return r !== null && a !== null && (a === r || a.startsWith(r + sep));
};

export function register(reg) {
  const full = (p, what) => {
    const raw = checkPath(p, what);
    // resolve() first: a root given as "/tmp/x/" must not turn every child into
    // "/tmp/x//child", which the prefix test below would then reject.
    const root = reg.fsRoot ? resolve(reg.fsRoot) : null;
    if (!root) return isAbsolute(raw) ? resolve(raw) : resolve(process.cwd(), raw);
    const abs = resolve(root, raw);
    if ((abs !== root && !abs.startsWith(root + sep)) || !realInsideRoot(abs, root)) {
      throw new BadArg('fs::outside_root', `path escapes the filesystem root: ${raw}`);
    }
    return abs;
  };

  // For the three predicates: an unusable path is "not there".
  const probe = (p, fn) => {
    try {
      return fn(full(p));
    } catch (e) {
      if (e instanceof BadArg) return false;
      throw e;
    }
  };

  // join, basename and dirname are text operations: they touch no filesystem, so
  // an empty component is not an error and their string signature stays true.
  const textPath = (p, what) => {
    if (typeof p !== 'string') throw new BadArg('std::bad_arg', `${what} must be a string`);
    return p;
  };

  // Where the program is looking, for a message about a path that was not found. The path in
  // the message is the one the program wrote, not the one that was tried, so a file sitting
  // next to the source still reads as "does not exist" and the reader has no way to see why.
  const rootNote = () => {
    if (!reg.fsRoot) return '';
    try { return ` (fs:: is rooted at ${resolve(reg.fsRoot)})`; } catch { return ''; }
  };

  // Maps a Node error to one of the stable codes above.
  const ioErr = (e, path) => {
    const code = e && e.code;
    if (code === 'ENOENT') return ['fs::not_found', `no such file or directory: ${path}${rootNote()}`];
    if (code === 'EEXIST') return ['fs::exists', `already exists: ${path}`];
    if (code === 'ENOTDIR') return ['fs::not_a_dir', `not a directory: ${path}`];
    if (code === 'EISDIR' || code === 'ERR_FS_EISDIR') return ['fs::is_dir', `is a directory: ${path}`];
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return ['fs::permission', `permission denied: ${path}`];
    return ['fs::io', `${path}: ${e && e.message ? e.message : String(e)}`];
  };

  const attempt = (path, fn) => {
    try {
      return ok(fn());
    } catch (e) {
      if (e instanceof BadArg) throw e;
      const [code, message] = ioErr(e, path);
      throw new BadArg(code, message);
    }
  };

  reg.define('fs::read_text', 1, safe((p) => {
    const path = full(p);
    // Strict: a file that is not valid UTF-8 is an error value, not text with replacement
    // characters in it. Returning a silently altered string is the one thing a language that
    // promises exact values must not do. `fs::read_bytes` is there for bytes.
    return attempt(p, () => {
      const bytes = readFileSync(path);
      // THE UTF-8 CHECK COMES FIRST, AND THE ORDER IS THE WHOLE POINT. A NUL is valid UTF-8, so a
      // file whose only fault is a NUL reaches the decoder and comes back as text - that is why the
      // NUL rule exists at all, and it is the language's rule rather than the decoder's. A file that
      // is NOT valid UTF-8 is not text however many NULs it also contains, and `fs::not_utf8` is the
      // answer the native runtime gives it. Checking the NUL first made the interpreter answer
      // `std::nul_in_string` for bytes that are both, where llvm and wasm answer `fs::not_utf8` -
      // measured on conformance/programs/67_fs_bytes.ruu, whose data is 00 ff 10 80 7f.
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw new BadArg('fs::not_utf8', `file is not valid UTF-8: ${p}`);
      }
      // `fs::read_bytes` is the door for a file whose bytes are not text.
      if (bytes.includes(0)) nulRefusal('fs::read_text', 'read the file with fs::read_bytes');
      return text;
    });
  }));
  reg.define('fs::read_bytes', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => new Uint8Array(readFileSync(path)));
  }));
  // A window into a file: at most len bytes starting at offset. Reading past the end returns what
  // is there (possibly nothing) rather than an error, which is what a parser walking a table wants;
  // a file that is shorter than the window is not a failure. The length is bounded so a wrong size
  // cannot ask for an unbounded allocation, and both numbers must be non-negative.
  reg.define('fs::read_range', 3, safe((p, off, len) => {
    const path = full(p);
    const o = int64(off, 'std::bad_arg', 'offset');
    const n = int64(len, 'std::bad_arg', 'len');
    if (o < 0n) throw new BadArg('std::bad_arg', 'offset must not be negative');
    if (n < 0n) throw new BadArg('std::bad_arg', 'len must not be negative');
    if (n > 67108864n) throw new BadArg('std::bad_arg', 'len must be at most 67108864 bytes');
    if (o > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadArg('std::bad_arg', 'offset is too large');
    const start = Number(o);
    const want = Number(n);
    return attempt(p, () => {
      const fd = openSync(path, 'r');
      try {
        const buf = Buffer.allocUnsafe(want);
        let got = 0;
        while (got < want) {
          const r = readSync(fd, buf, got, want - got, start + got);
          if (r === 0) break;
          got += r;
        }
        return new Uint8Array(buf.subarray(0, got));
      } finally {
        closeSync(fd);
      }
    });
  }));
  reg.define('fs::write_text', 2, safe((p, s) => {
    const path = full(p);
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    return attempt(p, () => { writeFileSync(path, s, 'utf8'); return undefined; });
  }));
  reg.define('fs::write_bytes', 2, safe((p, b) => {
    const path = full(p);
    if (!(b instanceof Uint8Array)) throw new BadArg('std::bad_arg', 'bytes must be a bytes value');
    return attempt(p, () => { writeFileSync(path, b); return undefined; });
  }));
  reg.define('fs::append_text', 2, safe((p, s) => {
    const path = full(p);
    if (typeof s !== 'string') throw new BadArg('std::bad_arg', 'text must be a string');
    return attempt(p, () => { appendFileSync(path, s, 'utf8'); return undefined; });
  }));
  reg.define('fs::append_bytes', 2, safe((p, b) => {
    const path = full(p);
    if (!(b instanceof Uint8Array)) throw new BadArg('std::bad_arg', 'bytes must be a bytes value');
    return attempt(p, () => { appendFileSync(path, b); return undefined; });
  }));
  reg.define('fs::exists', 1, safe((p) => probe(p, (path) => existsSync(path))));
  reg.define('fs::is_file', 1, safe((p) => probe(p, (path) => {
    try { return statSync(path).isFile(); } catch { return false; }
  })));
  reg.define('fs::is_dir', 1, safe((p) => probe(p, (path) => {
    try { return statSync(path).isDirectory(); } catch { return false; }
  })));
  reg.define('fs::size', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => BigInt(statSync(path).size));
  }));
  reg.define('fs::list_dir', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => {
      const names = readdirSync(path, { withFileTypes: true }).map((d) => d.name);
      names.sort();
      return { $vec: names };
    });
  }));
  // The last component as it sits: the parent is resolved and confined, the name itself is not
  // resolved through. Reporting a link is not following it, so a link whose target is outside the
  // root is still a link here; the refusal belongs to the call that follows it, which goes through
  // full() like everything else.
  const finalAbs = (p) => {
    const raw = checkPath(p);
    const cut = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf(sep));
    const name = cut < 0 ? raw : raw.slice(cut + 1);
    if (name === '' || name === '.' || name === '..') return full(raw);
    if (cut === 0) return full(raw); // an absolute path keeps the whole-path rule
    return join(full(cut < 0 ? '.' : raw.slice(0, cut)), name);
  };
  // What a path is, without following a link: "file", "dir", "link" or "other". One field and one
  // question, so a listing can say an entry is a link and leave following to the caller.
  reg.define('fs::entry_kind', 1, safe((p) => {
    const path = finalAbs(p);
    return attempt(p, () => {
      const st = lstatSync(path);
      if (st.isSymbolicLink()) return 'link';
      if (st.isDirectory()) return 'dir';
      if (st.isFile()) return 'file';
      return 'other';
    });
  }));
  // The target text of a link, as it is written, never resolved: the caller decides what to do
  // with it, which is the whole point of reporting a link as a link.
  reg.define('fs::read_link', 1, safe((p) => {
    const path = finalAbs(p);
    return attempt(p, () => readlinkSync(path));
  }));
  // The temp directory lives inside the root, not in the operating system's temp dir: it reaches
  // nothing outside the root, so the confinement above already covers it and no capability is
  // needed, which keeps one rule instead of two for one helper. On Android the root is the app's
  // own files directory, so this is app-private storage with no new permission.
  const TEMP = '.ruu-tmp';
  const tempDir = () => {
    const dir = full(TEMP);
    try {
      mkdirSync(dir, { recursive: true });
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e;
    }
    // A path that exists and is not a directory is fs::not_a_dir, not a success: answering a path
    // that cannot hold a file would move the failure to wherever the program writes next.
    const st = lstatSync(dir);
    if (!st.isDirectory()) {
      const e = new Error(`the temp path exists and is not a directory: ${TEMP}`);
      e.code = 'ENOTDIR';
      throw e;
    }
    return dir;
  };
  const checkPrefix = (p) => {
    if (typeof p !== 'string') throw new BadArg('std::bad_arg', 'prefix must be a string');
    if (p.length === 0) throw new BadArg('std::bad_arg', 'prefix must not be empty');
    if (p === '.' || p === '..' || p.includes('/') || p.includes('\\') || p.includes('\0')) {
      throw new BadArg('std::bad_arg', 'prefix must be a plain file name, with no slash');
    }
    return p;
  };
  reg.define('fs::temp_dir', 0, safe(() => attempt(TEMP, () => tempDir())));
  // A new empty file named <prefix>-<n>.tmp for the first n that is free, created exclusively so
  // two runs cannot take the same name. The program removes it: nothing is deleted behind a
  // program's back, because an exit hook that removes a file it still holds a path to is worse
  // than a documented leak.
  reg.define('fs::temp_file', 1, safe((prefix) => {
    const p = checkPrefix(prefix);
    return attempt(p, () => {
      const dir = tempDir();
      for (let n = 0; n < 1000; n++) {
        const cand = `${dir}/${p}-${n}.tmp`;
        try {
          writeFileSync(cand, '', { flag: 'wx' });
          return cand;
        } catch (e) {
          if (!e || e.code !== 'EEXIST') throw e;
        }
      }
      throw new Error('no free temp name for this prefix');
    });
  }));
  // Empties the temp directory and answers how many files it removed. Files and links only: a
  // directory the program made there is the program's, and removing it would be the helper
  // deleting something it did not create.
  reg.define('fs::temp_cleanup', 0, safe(() => attempt(TEMP, () => {
    const dir = tempDir();
    let removed = 0;
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = lstatSync(p);
      if (st.isDirectory()) continue;
      rmSync(p);
      removed += 1;
    }
    return BigInt(removed);
  })));
  reg.define('fs::create_dir', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => { mkdirSync(path); return undefined; });
  }));
  reg.define('fs::create_dir_all', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => { mkdirSync(path, { recursive: true }); return undefined; });
  }));
  reg.define('fs::remove_file', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => { rmSync(path); return undefined; });
  }));
  reg.define('fs::remove_dir', 1, safe((p) => {
    const path = full(p);
    return attempt(p, () => { rmdirSync(path); return undefined; });
  }));
  reg.define('fs::rename', 2, safe((from, to) => {
    const a = full(from, 'from');
    const b = full(to, 'to');
    return attempt(`${from} -> ${to}`, () => { renameSync(a, b); return undefined; });
  }));
  reg.define('fs::join', 2, safe((a, b) => join(textPath(a, 'a'), textPath(b, 'b'))));
  reg.define('fs::basename', 1, safe((p) => basename(textPath(p))));
  reg.define('fs::dirname', 1, safe((p) => dirname(textPath(p))));
}
