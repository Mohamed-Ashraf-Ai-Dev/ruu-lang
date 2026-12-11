#!/usr/bin/env python3
"""gate-shape-audit: find a CI grep that asserts a line nothing in the tree prints.

A gate that greps for output no program produces can only ever report red. That is not a check
with a bug in it, it is a check that cannot pass, and it is indistinguishable from a real failure
to everyone who reads the job list - which is how .github/ci/masrofy-bench.sh grepped for
"blurprobe summary fixtures=..." for four runs while blurprobe.ruu printed "blurprobe old_ms=...".
The mirror image, a check that cannot fail, is caught by the control each gate is supposed to run;
this tool looks for the other direction.

What it does: for every grep in the CI scripts and workflows whose line ends in `||` (a positive
assertion: the line has to be there), take the literal text before the first regex metacharacter
and look for it anywhere in the tracked tree except the file doing the grepping. If nothing prints
it, print a FLAG with the file, the line and the literal.

Its hits must be read by hand, in both directions:
  - A line printed by the app, by the Android wrapper, by logcat or by /proc is printed by something
    this tool does not read (it does read .java and .c, but not a running process).
  - A grep for a value inside a variable or a command substitution is not a line assertion at all.
  - A literal assembled at runtime ("font_" + "ok") will be missed, because the search is for the
    whole literal.
A clean run is therefore not proof that every gate can pass; it is a short list to read.

usage: tools/ci/gate-shape-audit.py [--root DIR] [--self-test]
"""

import os
import re
import subprocess
import sys
import tempfile

GREP = re.compile(r"""grep\s+(?:-[A-Za-z]+\s+)*(?:-e\s+)?(['"])(.*?)\1""")
META = set(".*+?()|\\^$[]{}")
SOURCE_EXT = ('.ruu', '.sh', '.yml', '.yaml', '.js', '.mjs', '.py', '.md', '.c', '.h', '.java', '.kt')


def scan(root):
    """Return [(file, line_no, pattern, literal)] for positive assertions in the CI files."""
    found = []
    dirs = [os.path.join(root, '.github', 'ci'), os.path.join(root, '.github', 'workflows')]
    actions = os.path.join(root, '.github', 'actions')
    if os.path.isdir(actions):
        for name in sorted(os.listdir(actions)):
            dirs.append(os.path.join(actions, name))
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            if not name.endswith(('.sh', '.yml', '.yaml')):
                continue
            path = os.path.join(d, name)
            for i, line in enumerate(open(path, errors='ignore'), 1):
                for m in GREP.finditer(line):
                    pattern = m.group(2)
                    if '||' not in line[m.end():]:
                        continue  # a negative guard, or a parse: not an assertion that a line exists
                    cut = len(pattern)
                    for j, ch in enumerate(pattern):
                        if ch in META:
                            cut = j
                            break
                    literal = pattern[:cut].strip()
                    if len(literal) < 6:
                        continue
                    found.append((path, i, pattern, literal))
    return found


def producers(root, skip):
    """Every tracked-ish text file in the tree except the one doing the grepping."""
    out = {}
    for base, dirnames, names in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ('.git', 'node_modules', '__pycache__', 'target', 'dist')]
        for name in names:
            if not name.endswith(SOURCE_EXT):
                continue
            path = os.path.join(base, name)
            if os.path.abspath(path) == os.path.abspath(skip):
                continue
            try:
                out[path] = open(path, errors='ignore').read()
            except OSError:
                pass
    return out


def audit(root):
    assertions = scan(root)
    flags = []
    for path, line_no, pattern, literal in assertions:
        blobs = producers(root, path)
        if not any(literal in text for text in blobs.values()):
            flags.append((os.path.relpath(path, root), line_no, pattern, literal))
    return assertions, flags


def self_test():
    """A printed literal must pass and a ghost literal must flag, or the audit is not a check."""
    expected = 3
    ran = 0
    with tempfile.TemporaryDirectory() as tmp:
        ci = os.path.join(tmp, '.github', 'ci')
        os.makedirs(ci)
        with open(os.path.join(tmp, 'probe.ruu'), 'w') as f:
            f.write('print("probe summary cells=12 differing=0")\n')
        with open(os.path.join(ci, 'gate.sh'), 'w') as f:
            f.write('grep -q \'probe summary cells=\' out.txt || fail "no summary"\n')
            f.write('grep -q \'probe summary fixtures=\' out.txt || fail "no fixtures"\n')
        assertions, flags = audit(tmp)
        if len(assertions) == 2:
            print("PASS self-test: the audit read both positive assertions")
            ran += 1
        else:
            print(f"FAIL self-test: the audit read {len(assertions)} positive assertions, expected 2")
        if [f[3] for f in flags] == ['probe summary fixtures=']:
            print("PASS self-test: it passed the line the probe prints and flagged the one it does not")
            ran += 1
        else:
            print(f"FAIL self-test: expected exactly the ghost literal flagged, got {[f[3] for f in flags]}")
        if len({(f[0], f[1]) for f in flags}) == len(flags):
            print("PASS self-test: each flagged assertion is named once, so the list can be read and worked through")
            ran += 1
        else:
            print("FAIL self-test: the same assertion is flagged more than once")
    print(f"self-test: {ran} ran, expected {expected}, {expected - ran} failed")
    return 0 if ran == expected else 1


def main(argv):
    if '--self-test' in argv:
        return self_test()
    root = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True).stdout.strip()
    if '--root' in argv:
        root = argv[argv.index('--root') + 1]
    if not root:
        print("gate-shape-audit: no tree to read (not in a git checkout, and no --root)")
        return 1
    assertions, flags = audit(root)
    for path, line_no, pattern, literal in flags:
        print(f"FLAG {path}:{line_no} asserts a line nothing in the tree prints: {literal!r}")
    for path, line_no, pattern, literal in assertions:
        if (path, line_no, pattern, literal) not in flags:
            print(f"ok   {path}:{line_no} {literal!r}")
    print(f"gate-shape-audit: {len(assertions)} positive assertions read, {len(flags)} flagged for a human.")
    print("A clean run is not proof that every gate can pass: lines printed by a running app, by the")
    print("Android wrapper or by /proc are printed by something this tool does not execute.")
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
