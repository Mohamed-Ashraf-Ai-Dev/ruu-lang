import { writeFileSync, mkdirSync } from 'node:fs';
const OUT = process.argv[2] ?? 'fuzz-out'; mkdirSync(OUT, { recursive: true });
let seed = 987; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const T = { int8:[-128n,127n], int16:[-32768n,32767n], int32:[-2147483648n,2147483647n], int64:[-(2n**63n),2n**63n-1n], uint8:[0n,255n], uint16:[0n,65535n], uint32:[0n,4294967295n], uint64:[0n,2n**64n-1n] };
const names = Object.keys(T);
const bits = (t) => Number(t.replace(/\D/g, ''));
function val(t) { const [lo, hi] = T[t]; const r = rnd();
  if (r < 0.12) return lo; if (r < 0.24) return hi; if (r < 0.32) return 0n; if (r < 0.4) return 1n; if (r < 0.45 && lo < 0n) return -1n;
  const bitsN = 1 + Math.floor(rnd() * bits(t)); let x = 0n; for (let i = 0; i < bitsN; i += 30) x = (x << 30n) | BigInt(Math.floor(rnd() * 2 ** 30)); x &= (1n << BigInt(bitsN)) - 1n;
  return lo < 0n && rnd() < 0.5 ? -x % (hi + 1n) : x % (hi + 1n); }
const L = (v, t) => { const [l] = T[t]; return v === l && l < 0n ? `(${l + 1n} - 1)` : (v < 0n ? `(${v})` : `${v}`); };
const ops = ['+','-','*','/','%','&','|','^','<<','>>'];
function apply(op, a, b, t) { const w = BigInt(bits(t)); const signed = T[t][0] < 0n;
  switch (op) { case '+': return a + b; case '-': return a - b; case '*': return a * b;
    case '/': return b === 0n ? null : a / b; case '%': return b === 0n ? null : a % b;
    case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
    case '<<': return b >= w ? null : a << b; case '>>': return b >= w ? null : a >> b; } }
let total = 0;
for (let p = 0; p < 60; p++) {
  const fns = [], lines = [], exp = [];
  while (lines.length < 10) {
    const t = pick(names), op = pick(ops); const a = val(t); let b = val(t);
    if (op === '<<' || op === '>>') b = BigInt(Math.floor(rnd() * bits(t)));
    if (op === '<<' && a < 0n) continue;
    const r = apply(op, a, b, t); const [lo, hi] = T[t];
    if (r === null || r < lo || r > hi) continue;
    const i = lines.length;
    fns.push(`fn f${i}(a: ${t}, b: ${t}) -> ${t} { return a ${op} b; }`);
    lines.push(`  print(to_string(f${i}(${L(a, t)}, ${L(b, t)})));`); exp.push(String(r)); total++;
  }
  const n = String(p).padStart(2, '0');
  writeFileSync(`${OUT}/fz${n}.ruu`, `// generated: exact integer ops, no traps (model-checked)\n${fns.join('\n')}\n\nfn main() {\n${lines.join('\n')}\n}\n`);
  writeFileSync(`${OUT}/fz${n}.exp`, exp.join('\n') + '\n');
}
console.log('ops', total);
