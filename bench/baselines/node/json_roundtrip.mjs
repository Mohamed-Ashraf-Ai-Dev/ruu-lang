// Baseline: JSON build/parse/walk/stringify in plain Node.js.
const quick = process.argv.includes('quick');
const n = quick ? 2000 : 20000;
let text = '[';
for (let i = 0; i < n; i++) {
  if (i > 0) text += ',';
  text += '{"id":' + i + ',"name":"item' + (i % 997) + '","price":' + (i % 100) + '.5,"tags":["a","b","c"]}';
}
text += ']';
const v = JSON.parse(text);
let sum = 0;
for (const item of v) sum += item.id;
const out = JSON.stringify(v);
console.log('RESULT ' + sum + ':' + out.length);
