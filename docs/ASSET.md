# `asset`: the files packaged with the app

Created by Mohamed Ashraf. https://github.com/Mohamed-Ashraf-Ai-Dev/ruu-lang

`import asset;` reads the files the build packaged into the app: the contents of the `assets/`
directory beside the entry program, which the Android build writes into the APK. They are the
app's own data - a dictionary, a licence, a small table - not files the user put on the device.

Android hands an APK's assets to Java and to nobody else, so every call here is a request to the
wrapper's file bridge: the wrapper reads the bytes, writes them into the app directory as a temp
file, answers with that file's name and the byte count, and this module reads the file, deletes it
and returns the bytes.

Outside the wrapper - the interpreter, the js and wasm backends, a host `llvm` build - there is no
bridge, so every call answers `asset::no_wrapper` at once. A program that has to run in both places
should fall back to `fs::` on that code.

One thing to know before the first call: the module reads `GFX_DIR` through `os::env` to find the
app directory, so a program that uses `asset::` needs the `os.env` capability before it can even
learn that it is not inside the wrapper. Run it with `--cap=env`, or the call stops at the
environment read with `os::denied`.

## The surface

Six functions. `name` is an asset name as the build wrote it: no leading slash, and no `..`.

| function | returns | on failure |
|---|---|---|
| `read(name: string)` | `Result<bytes>` | the whole asset, or the error of the range read below |
| `read_range(name: string, offset: int64, length: int64)` | `Result<bytes>` | the bytes in the range; `length` below zero means "to the end" |
| `exists(name: string)` | `bool` | a real read of one byte, so present **and** readable |
| `size(name: string)` | `Result<int64>` | the length in bytes, by reading the whole asset |
| `left_behind_count()` | `int64` | how many temp files this process read and could not delete |
| `left_behind_path()` | `string` | the path of the most recent one, or `""` |

`read` is `read_range(name, 0, -1)`. A zero length returns an empty `bytes` without calling the
wrapper at all, which is the one call that answers the same everywhere:

```console
$ cat range.ruu
import asset;

fn main() {
  match asset::read_range("anything.bin", 0, 0) {
    Ok(b) => { print("ok " + to_string(binary::len(b)) + " bytes"); }
    Err(e) => { print(e.code); }
  }
  match asset::read_range("anything.bin", -1, 4) {
    Ok(b) => { print("ok"); }
    Err(e) => { print(e.code + ": " + e.message); }
  }
}
$ ruu run range.ruu
ok 0 bytes
asset::bad_range: offset -1 is negative
```

## What a call answers when it fails

Every failure is a `StdError` with a stable code, never an empty value:

| code | when |
|---|---|
| `asset::no_wrapper` | `GFX_DIR` is not set: the interpreter, js, wasm or a host `llvm` build |
| `asset::not_found` | no asset with that name is packaged in this build |
| `asset::too_large` | the asset is larger than the 64 MiB a single reply may carry; use `read_range` |
| `asset::short` | the asset ended before the range did, or the bytes read back are not the byte count the wrapper reported |
| `asset::bad_name` | the name starts with `/` or contains `..` |
| `asset::bad_range` | the offset is negative |
| `asset::bad_reply` | the wrapper answered something that is not `<file> <len>` |
| `asset::io` | the wrapper wrote a file that could not be read back |
| `asset::left_behind` | a call that was already failing could not delete the temp file it had written |

`exists` turns every one of those into `false`, which is what makes it a test of "present and
readable" rather than "listed".

A name that is not packaged is `asset::not_found` with the name in the message
(`no asset named 'dictionary.json'`), not an empty result and not a `false`; a range that starts
past the end is `asset::short`, not a short answer. The two are different questions - "is this asset
here" and "are these bytes here" - and a program that asks the second gets told which part failed.

## What the wrapper does not do for you

- **`read_range` seeks in the asset itself.** A 20 MB data file can be read 200 bytes at a time and
  never held in memory whole; the wrapper seeks, and nothing is extracted to disk.
- **A temp file is deleted after it is read.** A delete that fails *after* a successful read does
  not fail the read - the caller asked for bytes and gets them - and the leftover is counted in
  `left_behind_count()` and named by `left_behind_path()`, so a program that cares can report or
  retry it. A delete that fails on a call that was already failing is `asset::left_behind`, because
  there the error is the whole outcome.
- **A failed call sweeps.** If the wrapper wrote a file before the call failed, anything under its
  temp prefix is removed then and there, so a failure does not leave storage behind.

## What `left_behind_count` and `left_behind_path` are for

They are diagnostics, not part of the read path. On a device where deletion works both stay at zero
and `""`, and nothing in this module reads them back or acts on them; no call succeeds or fails
because of them. They exist for the one case the module cannot fix by itself: the read succeeded,
the caller has its bytes, and the temp file the wrapper wrote cannot be deleted - a directory with no
write permission, or a file something else has open. That is not a reason to fail a read that
worked, and it is not something to swallow either, because one undetected leftover per read fills a
device's storage. So the read returns its bytes and the leftover is counted and named, and a program
that cares can put it in a log, show it, or try to remove it itself. `tests/android_asset.test.js`
holds both halves: a healthy read leaves no file behind, and a read whose delete fails still returns
its bytes with `left_behind=1` and the path.

## Example: the first call outside the wrapper

This is what the program prints on a machine that is not a phone. It is the answer every reader
sees first, and it is the reason a program that must run in both places checks the code:

```console
$ cat read.ruu
import asset;

fn main() {
  match asset::read("dictionary.json") {
    Ok(b) => { print("read " + to_string(binary::len(b)) + " bytes"); }
    Err(e) => { print(e.code); print(e.message); }
  }
  print(to_string(asset::exists("dictionary.json")));
}
$ ruu run read.ruu --cap=env
asset::no_wrapper
GFX_DIR is not set: this build is not running inside the Android wrapper
false
```

The shape an app uses, with the fallback to a file the user has:

```ruu check
import asset;

fn load(name: string) -> Result<bytes> {
  match asset::read(name) {
    Ok(b) => { return core::ok(b); }
    Err(e) => {
      if e.code == "asset::no_wrapper" { return fs::read_bytes(name); }
      return core::err(e.code, e.message);
    }
  }
}

fn main() {
  match load("dictionary.json") {
    Ok(b) => { print(to_string(binary::len(b)) + " bytes"); }
    Err(e) => { print(e.code); }
  }
}
```

## What it does not do

There is no write, no listing, no delete and no directory: the assets are read-only by
construction, because they are inside the installed package. `size` reads the whole asset to count
it, so a program that only needs the length of a large file should ask for the range it can afford
instead. Nothing here works outside the Android wrapper - that is the module's contract, not a
limitation to work around.

## What proves it

`tests/android_asset.test.js` drives this module against a stand-in that speaks the same contract
the Java side does: the request shape, the reply parsing, the temp file, the error mapping and the
deletion. `tests/font_asset.test.js` uses the same stand-in for `font::from_asset`. The real
`AssetManager` path needs a phone, and that is the one part not covered here.
