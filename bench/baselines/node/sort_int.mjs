// Baseline: Park-Miller LCG fill + sort + checksum in plain Node.js.
const quick = process.argv.includes('quick');
const n = quick ? 30000 : 300000;
const v = new Array(n);
let x = 123456789;
for (let i = 0; i < n; i++) {
  x = (x * 48271) % 2147483647;
  v[i] = x;
}
v.sort((a, b) => a - b);
let sum = 0;
for (let j = 0; j < n; j++) sum = (sum + (v[j] % 1000003)) % 1000003;
console.log('RESULT ' + sum);
