// A row in STRING_PARAM_READS says a native only reads its string argument, so a caller that BUILT the
// block may free it the moment the call returns. That was honoured only when the call went through a
// Ruu-bodied function: a direct native call site ignored its own row, and
// `string::byte_len(to_string(i))` in a loop leaked one block per iteration with the row present.
// These checks are the direct call site, one per return shape, so the hole cannot reopen silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const dir = mkdtempSync(join(tmpdir(), 'nativetmp-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// Each shape calls the native directly with a temporary the expression itself built.
const SHAPES = [
  ['a ptr-returning native', 'acc = acc + (string::byte_len(to_string(i)) as int64);', 'ruu_std_str_byte_len'],
  ['a void native', 'io::print_line(to_string(i));', 'ruu_std_io_print_line'],
  ['a bool native', 'if string::contains(to_string(i), "x") { acc = acc + 1; }', 'ruu_std_str_contains'],
];

function mainBody(expr) {
  const src = 'fn main() {\n' +
    '  var i: int64 = 0;\n' +
    '  var acc: int64 = 0;\n' +
    '  while i < 3 {\n' +
    `    ${expr}\n` +
    '    i += 1;\n' +
    '  }\n' +
    '  print(to_string(acc));\n' +
    '}\n';
  const d = mkdtempSync(join(dir, 'b-'));
  const file = join(d, 'main.ruu');
  writeFileSync(file, src);
  const out = join(d, 'out');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `build failed: ${b.stderr}`);
  const ir = readFileSync(join(out, 'program.ll'), 'utf8');
  const start = ir.indexOf('@ruuf_main(');
  return ir.slice(ir.lastIndexOf('define', start), ir.indexOf('\n}', start));
}

for (const [label, expr, native] of SHAPES) {
  test(`a temporary handed straight to ${label} is freed after the call`, { timeout: 300000 }, () => {
    const body = mainBody(expr);
    // The block the expression built.
    const built = body.match(/%(\w+) = call ptr @ruu_rt_i64_to_string\(/);
    assert.ok(built, `no to_string call in main:\n${body}`);
    const tmp = `%${built[1]}`;
    // The native receives exactly that block.
    assert.match(body, new RegExp(`@${native}\\([^\\n]*${tmp}`), `${native} is not called with ${tmp}:\n${body}`);
    // And it is released after the call, not left to the caller: the free must come after the call line.
    const callAt = body.indexOf(`@${native}(`);
    const freeAt = body.indexOf(`call void @ruu_rt_free(ptr ${tmp})`);
    assert.ok(freeAt > callAt, `${tmp} is not freed after @${native} - the row is ignored at a direct native call site:\n${body}`);
  });
}
