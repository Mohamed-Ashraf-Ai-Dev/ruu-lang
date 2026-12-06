#!/bin/sh
# ci-audit: find CI steps that prepare something and never check it exists.
#
# This is a crude pattern match over .github/workflows/*.yml and .github/actions/*/action.yml. It
# flags a step that downloads, extracts, installs, creates an AVD or backgrounds a process when no
# later line in the same step looks at the result. Its hits must be read by hand: it does not
# understand shell, it counts a check in a comment, and it misses anything whose verification lives
# in a later step (which is the defect it is looking for, but it cannot tell that from a helper
# action doing the work). Use it to find candidates, then read them.
#
# Why it exists: run 47645804063's AVD step ran avdmanager, printed no "AVD created", and reported
# success, so a boot loop polled for a device that could never appear for twenty minutes. A sweep
# that lives only in one afternoon's shell history gets repeated next month by someone else.
#
# What it counts is checks, not correct checks. It cannot tell a check that measures what it names
# from one that measures something adjacent - `1 if chains else 0` printed beside a header saying
# two, a tracker row that reads zero, an avdmanager step that exits 0 whatever it finds. Three of
# those in one afternoon, so: a step passing this audit still has to be read against the thing it
# claims to verify.
#
# Usage: sh tools/ci-audit.sh [repo-root]
set -u
root="${1:-.}"
cd "$root" || exit 1
python3 - <<'PY'
import re, glob

CREATE = [
    (r'\bsdkmanager\b.*--install|\bsdkmanager\b\s+"', 'sdkmanager install'),
    (r'avdmanager"? create avd|avdmanager create avd', 'avdmanager create avd'),
    (r'curl\s+[^\n|]*-[a-zA-Z]*o\s+\S+', 'curl download'),
    (r'\bwget\s+[^\n]*', 'wget download'),
    (r'\bunzip\b', 'unzip'),
    (r'\btar\s+-?x', 'tar extract'),
    (r'apt-get\s+install', 'apt-get install'),
    (r'npm\s+(ci|install)', 'npm install'),
    (r'pip[3]?\s+install', 'pip install'),
    (r'git\s+clone', 'git clone'),
    (r'&\s*$', 'backgrounded process'),
]
VERIFY = [r'test\s+-', r'grep\s+-q', r'grep\s+-qx', r'--version', r'command\s+-v', r'\bls\s',
          r'sha256sum', r'if\s+!', r'if\s+\[', r'\|\|\s*\{', r'\|\|\s*exit', r'-list-avds',
          r'\[ -[efrd]', r'version\)', r'source\.properties']

files = sorted(glob.glob('.github/workflows/*.yml') + glob.glob('.github/workflows/*.yaml') +
               glob.glob('.github/actions/*/action.yml'))
hits = 0
for f in files:
    lines = open(f).read().split('\n')
    step_name, cur, start = None, [], 0

    def flush(name, body, start):
        global hits
        if not body:
            return
        found = []
        for i, ln in enumerate(body):
            for pat, label in CREATE:
                if re.search(pat, ln):
                    rest = '\n'.join(body[i + 1:])
                    if not any(re.search(v, rest) for v in VERIFY):
                        found.append((label, ln.strip()[:110], start + i + 1))
                    break
        if found:
            hits += len(found)
            print('%s: step "%s"' % (f, name))
            for label, ln, lnno in found:
                print('   line %d  [%s]  %s' % (lnno, label, ln))

    for idx, ln in enumerate(lines):
        m = re.match(r'\s*-\s+name:\s*(.+)$', ln)
        if m:
            flush(step_name, cur, start)
            step_name = m.group(1).strip().strip('"\'')
            cur, start = [], idx + 1
            continue
        if step_name is not None:
            cur.append(ln)
    flush(step_name, cur, start)

print('')
print('%d candidate(s) in %d file(s). Read each one before believing it.' % (hits, len(files)))
PY
