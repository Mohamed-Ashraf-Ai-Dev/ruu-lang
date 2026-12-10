// Run one program under the exact counter, and refuse to report a number unless it ran.
//
// The hole this closes, hit for real tonight: a fixture that takes its iteration count from os::args()
// was built without --cap=args, trapped at startup, and the counter reported a flat pair at three
// sizes. That reads as a clean shape and it was quoted as one. The exit status alone would not have
// caught it either - a program that exits 0 having run zero iterations passes every status check.
//
// So a measurement here is three facts, and the number is withheld unless all three hold:
//   - the process exited 0
//   - the counter printed a total (an absent line is not a zero)
//   - the program echoed the iteration count it was given, so it reached the end of its own loop
//
// It refuses rather than labels: when any of those fail there is no number in the result at all,
// because "measured 0, but the program trapped" is a sentence somebody quotes the first half of.
//
// This is the same code path the gate uses for its rows (tools/leak-check.mjs calls measure()); a
// hand-run is this with a different argv. Two paths is how the clause ended up in the harness and not
// in the person's hands.
import { spawnSync } from 'node:child_process';

// THE SHIM'S LINE IS A PARAMETER. Four instruments print four different lines - the counter's
// "LIVE total=", dfree's "DFREE fires=", the site tracker's "SITE cnt=", livelog's per-event stream -
// and the clause this file owns is the same for all of them: did the program run, and did the
// instrument say anything. Teaching this file one shim at a time is how you get four runners that
// drift, so a caller passes a parser and the runner stays the only place the clause is implemented.
//
// A parser is { name, re, fields(match) }: `name` is what the refusal quotes ("no LIVE total line"),
// `re` finds the line, `fields` turns the match into the numbers the caller asked for.
export const COUNTER = { name: 'LIVE total', re: /LIVE total=(\d+) bytes=(\d+) allocs=(\d+)/, fields: (m) => ({ blocks: Number(m[1]), bytes: Number(m[2]), allocs: Number(m[3]) }) };
export const DFREE = { name: 'DFREE fires', re: /DFREE fires=(\d+)/, fields: (m) => ({ fires: Number(m[1]) }) };
export const SITE = { name: 'SITE cnt', re: /SITE cnt=(\d+) bytes=(\d+)/, fields: (m) => ({ sites: Number(m[1]), bytes: Number(m[2]) }) };

// The counter's own line, or null. Kept because a test pins it.
export function parseTotal(stderr, parser = COUNTER) {
  const m = parser.re.exec(stderr || '');
  return m ? parser.fields(m) : null;
}

// The program's own last line, which is where every fixture echoes what it was asked to do.
export function lastLine(stdout) {
  const lines = (stdout || '').split('\n').filter((l) => l.trim() !== '');
  return lines.length ? lines[lines.length - 1] : '';
}

export function measure({ cmd, args = [], preload, expectEcho = null, env = {}, parser = COUNTER }) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, ...env, ...(preload ? { LD_PRELOAD: preload } : {}) } });
  const out = r.stdout || '';
  const err = r.stderr || '';
  const tail = lastLine(out);
  const refused = (why) => ({ refused: why, exit: r.status, tail, stderr: err });
  if (r.error) return refused(`could not run ${cmd}: ${r.error.message}`);
  if (r.signal) return refused(`the program died on ${r.signal}, so it never reached its own end`);
  if (r.status !== 0) return refused(`${r.status === null ? 'the program was killed by a signal' : `the program exited ${r.status}`}${tail ? ` (its last line was "${tail}")` : ''}${err.trim() ? `: ${err.trim().split('\n').slice(-1)[0]}` : ''}`);
  const total = parseTotal(err, parser);
  if (!total) return refused(`the instrument printed no ${parser.name} line, which is not the same fact as nothing to report`);
  if (expectEcho !== null && !out.includes(String(expectEcho))) return refused(`the program did not echo the iteration count ${expectEcho} it was given (its last line was "${tail}"), so it did not run the shape`);
  return { ...total, value: total, exit: 0, tail, stderr: err };
}

// Hand-run: node tools/leak/measure.mjs --preload=/tmp/mtrack.so --expect=1000 -- ./program arg 1000
if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const flag = (name) => { const a = argv.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
  const sep = argv.indexOf('--');
  const cmd = sep >= 0 ? argv[sep + 1] : null;
  const args = sep >= 0 ? argv.slice(sep + 2) : [];
  const expectEcho = flag('expect');
  if (!cmd) { console.error('usage: measure.mjs --preload=FILE [--parser=counter|dfree|site] [--expect=N] -- CMD [ARGS...]'); process.exit(2); }
  const parsers = { counter: COUNTER, dfree: DFREE, site: SITE };
  const which = flag('parser') || 'counter';
  if (!parsers[which]) { console.error(`unknown --parser=${which}: use ${Object.keys(parsers).join(', ')}`); process.exit(2); }
  const r = measure({ cmd, args, preload: flag('preload'), expectEcho, parser: parsers[which] });
  if (r.refused) { console.error(`REFUSED: ${r.refused}`); process.exit(1); }
  const nums = Object.entries(r.value || {}).map(([k, v]) => `${k}=${v}`).join(' ');
  console.log(`${nums} exit=${r.exit} last="${r.tail}"`);
}
