// Baseline: string building by repeated concatenation in plain Node.js.
const quick = process.argv.includes('quick');
const n = quick ? 20000 : 200000;
let s = '';
for (let i = 0; i < n; i++) {
  s = s + 'item' + String(i % 1000) + ';';
}
console.log('RESULT ' + s.length);
