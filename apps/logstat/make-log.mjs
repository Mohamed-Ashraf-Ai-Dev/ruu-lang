// A deterministic access log for logstat's proof: 600 lines over four routes, a spread of
// statuses and latencies, and three lines that are not JSON at all. Seeded, so the file has the
// same sha256 on every machine and the report can be compared byte for byte.
//
//   node apps/logstat/make-log.mjs > events.jsonl
const routes = ['/api/orders', '/api/orders/{id}', '/health', '/static/app.js', '/api/search'];
let seed = 20261220;
const next = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pad = (n, w) => String(n).padStart(w, '0');
let t = 0;
const out = [];
for (let i = 0; i < 600; i += 1) {
  const route = routes[Math.floor(next() * routes.length)];
  const r = next();
  const status = r < 0.86 ? 200 : r < 0.93 ? 404 : r < 0.97 ? 500 : 503;
  const ms = Math.floor(next() ** 3 * 900) + 1;
  t += 1 + Math.floor(next() * 3);
  const ts = `2026-12-20T09:${pad(Math.floor(t / 60) % 60, 2)}:${pad(t % 60, 2)}Z`;
  out.push(JSON.stringify({ ts, route, status, ms }));
  if (i === 211) out.push('{"ts":"2026-12-20T09:40:00Z","route":');
  if (i === 377) out.push('this line is not json at all');
  if (i === 480) out.push('{"ts":"2026-12-20T09:50:00Z","route":"/health","status":"200","ms":4}');
}
process.stdout.write(out.join('\n') + '\n');
