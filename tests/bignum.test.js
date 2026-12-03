// bignum in pure Ruu (import bignum), end to end. The module is hand-written Ruu with no
// native code, so the same arithmetic must come out of the interpreter, the js backend and
// the llvm backend. The fixed vectors live in tests/bignum/main.ruu; the randomized part
// below generates decimal operands and checks every operation against JavaScript BigInt,
// which is the reference implementation for arbitrary-precision integers here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./bignum/main.ruu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-bignum-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('bignum: interpreter passes the fixed vectors', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

test('bignum: js backend passes the fixed vectors', () => {
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 60000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

test('bignum: llvm backend passes the fixed vectors', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 240000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { cwd: dir, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ALL PASS', r.stdout);
});

// ---- randomized cross-check against BigInt ----

// A small deterministic PRNG, so a failure is reproducible from the seed alone.
function lcg(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
    return s;
  };
}

function randomDecimal(rand, digits, neg) {
  let out = '';
  for (let i = 0; i < digits; i++) out += String(Number(rand() % 10n));
  out = out.replace(/^0+(?=\d)/, '');
  return neg ? '-' + out : out;
}

const EDGES = ['0', '1', '-1', '9223372036854775807', '-9223372036854775808',
  '18446744073709551616', '-18446744073709551616', '4294967295', '4294967296',
  '10000000000000000000000000000000000000000', '-10000000000000000000000000000000000000000'];

function buildProgram() {
  const rand = lcg(20261103);
  const values = EDGES.slice();
  for (let i = 0; i < 44; i++) {
    const digits = 1 + Number(rand() % 40n);
    values.push(randomDecimal(rand, digits, (rand() & 1n) === 1n));
  }
  const lines = ['import bignum;', '', 'fn main() {',
    '  let parse = |s: string| -> bignum::Big {',
    '    match bignum::from_decimal(s) {',
    '      Ok(v) => { return v; }',
    '      Err(e) => { print("BAD PARSE " + s); return bignum::zero(); }',
    '    }',
    '  };'];
  const expect = [];
  for (let i = 0; i < values.length; i++) lines.push(`  let a${i} = parse("${values[i]}");`);
  // Unary operations on every value.
  for (let i = 0; i < values.length; i++) {
    const a = BigInt(values[i]);
    lines.push(`  print("${i} neg " + bignum::to_decimal(&bignum::neg(&a${i})));`);
    expect.push([`${i} neg`, (-a).toString()]);
    lines.push(`  print("${i} abs " + bignum::to_decimal(&bignum::abs(&a${i})));`);
    expect.push([`${i} abs`, (a < 0n ? -a : a).toString()]);
    lines.push(`  print("${i} bits " + to_string(bignum::bits(&a${i})));`);
    expect.push([`${i} bits`, a === 0n ? '0' : (a < 0n ? -a : a).toString(2).length.toString()]);
    for (const k of [1, 31, 32, 33, 64, 100]) {
      lines.push(`  print("${i} shl${k} " + bignum::to_decimal(&bignum::shl(&a${i}, ${k})));`);
      expect.push([`${i} shl${k}`, (a << BigInt(k)).toString()]);
      lines.push(`  print("${i} shr${k} " + bignum::to_decimal(&bignum::shr(&a${i}, ${k})));`);
      expect.push([`${i} shr${k}`, (a < 0n ? -((-a) >> BigInt(k)) : a >> BigInt(k)).toString()]);
    }
  }
  // Binary operations on consecutive pairs.
  for (let i = 0; i + 1 < values.length; i++) {
    const a = BigInt(values[i]), b = BigInt(values[i + 1]);
    const j = i + 1;
    lines.push(`  print("${i} add " + bignum::to_decimal(&bignum::add(&a${i}, &a${j})));`);
    expect.push([`${i} add`, (a + b).toString()]);
    lines.push(`  print("${i} sub " + bignum::to_decimal(&bignum::sub(&a${i}, &a${j})));`);
    expect.push([`${i} sub`, (a - b).toString()]);
    lines.push(`  print("${i} mul " + bignum::to_decimal(&bignum::mul(&a${i}, &a${j})));`);
    expect.push([`${i} mul`, (a * b).toString()]);
    lines.push(`  print("${i} cmp " + to_string(bignum::cmp(&a${i}, &a${j})));`);
    expect.push([`${i} cmp`, (a > b ? '1' : a < b ? '-1' : '0')]);
    if (b !== 0n) {
      lines.push(`  match bignum::divmod(&a${i}, &a${j}) {`);
      lines.push('    Ok(dm) => {');
      lines.push(`      print("${i} divq " + bignum::to_decimal(&dm.q));`);
      lines.push(`      print("${i} divr " + bignum::to_decimal(&dm.r));`);
      lines.push('    }');
      lines.push(`    Err(e) => { print("${i} divq ERR"); print("${i} divr ERR"); }`);
      lines.push('  }');
      expect.push([`${i} divq`, (a / b).toString()]);
      expect.push([`${i} divr`, (a % b).toString()]);
    }
  }
  lines.push('}', '');
  return { program: lines.join('\n'), expect };
}

function checkOutput(stdout, expect) {
  const got = new Map();
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const m = /^(\d+ \w+) (.*)$/.exec(line);
    if (!m) continue;
    got.set(m[1], m[2]);
  }
  const bad = [];
  for (const [key, want] of expect) {
    const have = got.get(key);
    if (have !== want) bad.push(`${key}: expected ${want}, got ${have === undefined ? 'nothing' : have}`);
  }
  return bad;
}

test('bignum: randomized operations match BigInt on the interpreter', () => {
  const { program, expect } = buildProgram();
  const file = join(dir, 'random.ruu');
  writeFileSync(file, program);
  const r = spawnSync(process.execPath, [ruu, 'run', file], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const bad = checkOutput(r.stdout, expect);
  assert.deepEqual(bad.slice(0, 10), []);
  assert.equal(bad.length, 0, `${bad.length} mismatches against BigInt`);
});

test('bignum: randomized operations match BigInt on the llvm backend', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const { program, expect } = buildProgram();
  const file = join(dir, 'random_llvm.ruu');
  writeFileSync(file, program);
  const out = join(dir, 'llvm-random');
  const b = spawnSync(process.execPath, [ruu, 'build', file, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
  const r = spawnSync(join(out, 'program'), [], { cwd: dir, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const bad = checkOutput(r.stdout, expect);
  assert.equal(bad.length, 0, bad.slice(0, 10).join('\n'));
});

test('bignum: randomized operations match BigInt on the js backend', () => {
  const { program, expect } = buildProgram();
  const file = join(dir, 'random_js.ruu');
  writeFileSync(file, program);
  const out = join(dir, 'js-random');
  const b = spawnSync(process.execPath, [ruu, 'build', file, '--backend=js', `--out=${out}`], { encoding: 'utf8', timeout: 90000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  const bad = checkOutput(r.stdout, expect);
  assert.equal(bad.length, 0, bad.slice(0, 10).join('\n'));
});
