import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-jdec-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const src = `fn dec_of(raw: string) -> string {
  match json::parse(raw) {
    Err(e) => { return "parse " + e.code; }
    Ok(v) => {
      match json::as_decimal(v) {
        Ok(d) => { return math::decimal_format(d); }
        Err(e) => { return e.code; }
      }
    }
  }
}
fn txt(r: Result<string>) -> string {
  match r { Ok(t) => { return t; } Err(e) => { return e.code; } }
}
fn main() {
  print(dec_of("79.93"));
  print(dec_of("-0.50"));
  print(dec_of("1.5e2"));
  print(dec_of("3E-2"));
  print(dec_of("42"));
  print(dec_of("\\"x\\""));
  print(dec_of("0.1234567890123456789012345678901234567890"));
  let d: decimal = 79.50d;
  print(txt(json::stringify(json::decimal(d))));
  let o = json::obj(Vec::from(["price"]), Vec::from([json::decimal(d)]));
  print(txt(json::stringify(o)));
  match json::parse("{{\\"p\\": 12.30}}") {
    Ok(v) => { print(txt(json::stringify(v))); }
    Err(e) => { print(e.code); }
  }
  match json::parse("1.25") {
    Ok(v) => { match v { JsonValue::Float(f) => { print(to_string(f)); } _ => { print("other"); } } }
    Err(e) => { print(e.code); }
  }
}
`;
const WANT = ['79.93', '-0.50', '150', '0.03', '42', 'json::wrong_type', 'json::bad_decimal', '79.50', '{"price":79.50}', '{"p":12.30}', '1.25'];

test('json decimals are exact on the interpreter and js', () => {
  const f = join(dir, 'a.ruu');
  writeFileSync(f, src);
  const a = spawnSync(process.execPath, [RUU, 'run', f], { encoding: 'utf8' });
  assert.equal(a.status, 0, a.stderr + a.stdout);
  assert.deepEqual(a.stdout.trim().split('\n'), WANT);
  const out = join(dir, 'o');
  const b = spawnSync(process.execPath, [RUU, 'build', f, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.deepEqual(r.stdout.trim().split('\n'), WANT);
});
