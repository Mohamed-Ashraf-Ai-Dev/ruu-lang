// What a TAP file says about a failure, not just that there was one.
//
// The shard runner used to print `FAILED rest: <test name>` and nothing else, so a red shard named
// the test and hid the reason: the diagnostic node writes under `not ok` was in the TAP file, and
// that file was not kept. Reading the failing assertion out of a red CI job then meant guessing at
// a cause from the test's name, which is the habit this repo keeps paying for.
//
// This is a pure function over the TAP text so it can be tested without running a test suite.

// `error:` and `location:` are the two fields that answer "what failed and where". node's tap
// reporter indents the diagnostic block under the failing test, and a nested subtest is indented
// further, so the match is on leading whitespace rather than a fixed column.
const FIELD = /^\s+(error|location|code|failureType):\s*(.*)$/;

function clean(s) {
  return s
    .replace(/^['"]|['"]$/g, '')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function failuresWithDetail(tapText) {
  const lines = tapText.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^not ok \d+ - (.*)$/);
    if (!m) continue;
    const name = m[1].trim();
    const fields = {};
    // The diagnostic is the block that follows, up to the block terminator or the next result.
    for (let j = i + 1; j < lines.length && j < i + 40; j++) {
      if (/^\s+\.\.\.\s*$/.test(lines[j])) break;
      if (/^(not ok|ok) \d+/.test(lines[j])) break;
      const f = lines[j].match(FIELD);
      if (f) fields[f[1]] = clean(f[2]);
    }
    const bits = [];
    if (fields.error) bits.push(fields.error);
    if (fields.location) bits.push(`at ${fields.location}`);
    else if (fields.code && !fields.error) bits.push(fields.code);
    out.push({ name, detail: bits.join(' ') });
  }
  return out;
}
