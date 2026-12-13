// Every row in STRING_PARAM_READS is a claim that a native READS its string argument and keeps nothing.
// A row is what lets the caller free a string it handed to a callee that only reads, so a wrong row is
// a use-after-free, and a missing row is a silent leak. Two things are checked here, for every row in
// the table, including rows added later:
//
//   * the row has a probe - a Ruu body that calls that native with its parameter. A new row with no
//     probe fails this test, so the next person cannot add a name without saying how it is exercised.
//   * the caller's temporary is actually freed. The program hands `to_string(i)` to a helper that only
//     reaches the parameter through that native, and the IR must free that exact register after the
//     call. This is the check that says the row does something, not just that it exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { STRING_PARAM_READS } from '../tools/leak/owned_returns.mjs';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'strparamrows-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// How each row's native is reached from the helper. The body returns an int64 so the caller can add it.
const PROBE = new Map([
  ['print', 'print(s); return 0;'],
  ['len', 'return len(s) as int64;'],
  ['string::byte_len', 'return string::byte_len(s) as int64;'],
  ['string::char_len', 'return string::char_len(s) as int64;'],
  ['collections::contains_string', 'var v: Vec<string> = Vec::new(); v.push("x"); if collections::contains_string(v, s) { return 1; } return 0;'],
  ['collections::index_of_string', 'var v: Vec<string> = Vec::new(); v.push("x"); let f = collections::index_of_string(v, s); return 0;'],
  ['collections::map_get', 'var m = collections::map_new(); m = collections::map_set(m, "k", 1); let g = collections::map_get(m, s); return 0;'],
  ['collections::map_has', 'var m = collections::map_new(); m = collections::map_set(m, "k", 1); if collections::map_has(m, s) { return 1; } return 0;'],
  ['collections::map_remove', 'var m = collections::map_new(); m = collections::map_set(m, "k", 1); m = collections::map_remove(m, s); return 0;'],
  ['collections::set_has', 'var st = collections::set_new(); st = collections::set_add(st, "x"); if collections::set_has(st, s) { return 1; } return 0;'],
  ['collections::set_remove', 'var st = collections::set_new(); st = collections::set_add(st, "x"); st = collections::set_remove(st, s); return 0;'],
  ['json::str', 'let v = json::str(s); match json::stringify(v) { Ok(t) => { return string::byte_len(t) as int64; } Err(e) => { return 0; } }'],
  ['string::compare', 'if string::compare(s, "x") == 0 { return 1; } return 0;'],
  ['string::contains', 'if string::contains(s, "x") { return 1; } return 0;'],
  ['string::starts_with', 'if string::starts_with(s, "x") { return 1; } return 0;'],
  ['string::ends_with', 'if string::ends_with(s, "x") { return 1; } return 0;'],
  ['string::split', 'let parts = string::split(s, "x"); return parts.len() as int64;'],
  ['binary::from_utf8', 'let b = binary::from_utf8(s); return binary::len(b) as int64;'],
  ['string::is_empty', 'if string::is_empty(s) { return 1; } return 0;'],
  ['string::is_ascii', 'if string::is_ascii(s) { return 1; } return 0;'],
  ['string::is_digit', 'if string::is_digit(s) { return 1; } return 0;'],
  ['string::is_alphabetic', 'if string::is_alphabetic(s) { return 1; } return 0;'],
  ['string::is_whitespace', 'if string::is_whitespace(s) { return 1; } return 0;'],
  ['string::is_alphanumeric', 'if string::is_alphanumeric(s) { return 1; } return 0;'],
  ['string::is_uppercase', 'if string::is_uppercase(s) { return 1; } return 0;'],
  ['string::is_lowercase', 'if string::is_lowercase(s) { return 1; } return 0;'],
  ['string::is_punctuation', 'if string::is_punctuation(s) { return 1; } return 0;'],
  ['string::is_valid_identifier', 'if string::is_valid_identifier(s) { return 1; } return 0;'],
  ['string::hash', 'return string::hash(s, 7);'],
  ['string::count', 'return string::count(s, "x") as int64;'],
  ['string::find', 'let f = string::find(s, "x"); return 0;'],
  ['string::rfind', 'let f = string::rfind(s, "x"); return 0;'],
  ['string::chars', 'let cs = string::chars(s); return cs.len() as int64;'],
  ['fs::write_text', 'match fs::write_text("/tmp/ruu-param-probe.txt", s) { Ok(_) => { return 1; } Err(e) => { return 0; } }'],
  ['fs::append_text', 'match fs::append_text("/tmp/ruu-param-probe.txt", s) { Ok(_) => { return 1; } Err(e) => { return 0; } }'],
  ['fs::read_text', 'match fs::read_text(s) { Ok(t) => { return 1; } Err(e) => { return 0; } }'],
  ['string::slice', 'match string::slice(s, 0, 1) { Ok(t) => { return string::byte_len(t) as int64; } Err(e) => { return 0; } }'],
  // The parameter is the url, so the call fails url validation and returns an error block without opening
  // a socket: the probe exercises the native and touches no network.
  ['net::http_get', 'match net::http_get(s) { Ok(t) => { return 1; } Err(e) => { return 0; } }'],
  ['net::https_get', 'match net::https_get(s) { Ok(t) => { return 1; } Err(e) => { return 0; } }'],
  ['net::http_post', 'match net::http_post(s, "b") { Ok(t) => { return 1; } Err(e) => { return 0; } }'],
  ['string::parse_int', 'match string::parse_int(s) { Ok(n) => { return n; } Err(e) => { return 0; } }'],
  ['string::trim', 'let t = string::trim(s); return string::byte_len(t) as int64;'],
  ['string::trim_start', 'let t = string::trim_start(s); return string::byte_len(t) as int64;'],
  ['string::trim_end', 'let t = string::trim_end(s); return string::byte_len(t) as int64;'],
  ['string::to_upper', 'let t = string::to_upper(s); return string::byte_len(t) as int64;'],
  ['string::to_lower', 'let t = string::to_lower(s); return string::byte_len(t) as int64;'],
  ['string::reverse', 'let t = string::reverse(s); return string::byte_len(t) as int64;'],
  ['string::lines', 'let ls = string::lines(s); return ls.len() as int64;'],
  ['string::split_whitespace', 'let ws = string::split_whitespace(s); return ws.len() as int64;'],
  ['string::insert', 'match string::insert(s, 0, "z") { Ok(t) => { return string::byte_len(t) as int64; } Err(e) => { return 0; } }'],
  ['string::has_control_chars', 'if string::has_control_chars(s) { return 1; } return 0;'],
  ['string::is_numeric_text', 'if string::is_numeric_text(s) { return 1; } return 0;'],
  ['string::max_len_ok', 'if string::max_len_ok(s, 8) { return 1; } return 0;'],
  ['io::print', 'io::print(s); return 0;'],
  ['io::print_line', 'io::print_line(s); return 0;'],
  ['io::eprint', 'io::eprint(s); return 0;'],
  ['io::eprint_line', 'io::eprint_line(s); return 0;'],
  ['testing::check', 'let r = testing::check(true, s); return 0;'],
  ['testing::eq_int', 'let r = testing::eq_int(1, 1, s); return 0;'],
  ['testing::eq_string', 'let r = testing::eq_string("a", "a", s); return 0;'],
  ['testing::eq_bool', 'let r = testing::eq_bool(true, true, s); return 0;'],
  ['testing::fail', 'let r = testing::fail(s); return 0;'],
]);

function build(row) {
  const src = `fn probe(s: string) -> int64 { ${PROBE.get(row)} }\n` +
    'fn main() -> Result<()> {\n' +
    '  var i: int64 = 0;\n' +
    '  var acc: int64 = 0;\n' +
    '  while i < 3 {\n' +
    '    acc = acc + probe(to_string(i));\n' +
    '    i += 1;\n' +
    '  }\n' +
    '  print(to_string(acc));\n' +
    '  return core::ok(());\n' +
    '}\n';
  const d = mkdtempSync(join(dir, 'b-'));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  // --cap=fs because three rows exercise the file calls; a program that does not use them is unaffected.
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${row}: build failed: ${b.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  return ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
}

test('every read-only row is exercised by a probe, and the caller frees the argument', { timeout: 900000 }, () => {
  for (const row of STRING_PARAM_READS.keys()) {
    assert.ok(PROBE.has(row), `${row}: a row in STRING_PARAM_READS with no probe in this test - add one that calls it, or the row is unproven`);
  }
  for (const row of STRING_PARAM_READS.keys()) {
    const body = build(row);
    const m = /call ptr @ruu_rt_i64_to_string\([^\n]*\)\n\s*(%\S+) = call i64 @ruuf_probe\(ptr (%\S+)\)/.exec(body);
    assert.ok(m, `${row}: the program hands a temporary to probe and the IR shows the call`);
    assert.ok(body.includes(`call void @ruu_rt_free(ptr ${m[2]})`), `${row}: the temporary handed to probe is freed`);
    assert.ok(body.indexOf(`call void @ruu_rt_free(ptr ${m[2]})`) > body.indexOf('call i64 @ruuf_probe('), `${row}: the free comes after the call`);
  }
});
