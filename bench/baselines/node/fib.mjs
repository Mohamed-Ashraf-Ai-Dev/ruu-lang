// Baseline: recursive Fibonacci in plain Node.js.
function fib(n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}
const quick = process.argv.includes('quick');
const n = quick ? 22 : 32;
console.log('RESULT ' + fib(n));
