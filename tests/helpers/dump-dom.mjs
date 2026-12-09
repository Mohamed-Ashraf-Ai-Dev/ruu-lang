// The text of the page's <pre id="out"> from a chrome --dump-dom capture.
//
// --dump-dom serializes the DOM, so it escapes text: a check named `rotate 90 -> b=1` arrives as
// `rotate 90 -&gt; b=1`. Comparing a name against that compares against a string the program never
// printed, and the test reports the name missing when it printed fine. Four test files parse this
// output; they all go through here so a fifth cannot be added without it.
//
// Order matters: &amp; is unescaped last, so a literal `&amp;gt;` in the output does not become `>`.
const ENTITIES = [['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&#39;', "'"], ['&amp;', '&']];

export function outText(html) {
  const m = /<pre id="out"[^>]*>([\s\S]*?)<\/pre>/.exec(html ?? '');
  if (!m) return '';
  let s = m[1].replace(/<[^>]+>/g, '');
  for (const [from, to] of ENTITIES) s = s.split(from).join(to);
  return s;
}
