#!/usr/bin/env python3
"""Turn one cold start's logcat into the stage table emu-startup.sh prints.

Reads: the main logcat buffer (threadtime), the events buffer (threadtime), the `am start -W`
output, the package name and the run index. Prints one `startup` line per stage with its start
offset from the process start, plus the total, plus a check that the stages sum to it.

Nothing here invents a boundary. Each stage is a line that already exists in the log:

  proc      events: am_proc_start [user,pid,uid,package,type,component]
  onCreate  ruu: onCreate start
  content   ruu: content view set
  lib       ruu: loaded installer lib dir  (or "loaded /data/..." when the APK's copy was used)
  surface   ruu: surface created; starting render thread
  run       ruu: render thread: calling run
  gfx       ruu: gfx: up
  swap      ruu: gfx: first swap ok=1
  visible   ruu: splash: first frame presented, launch cover released (frame N)

A missing stage is reported as "missing", never as zero: an absent line means the run did not
prove that stage, and a zero would read as "it was free".
"""

import re
import sys

MAIN, EVENTS, START, PKG, RUN = sys.argv[1:6]

TS = re.compile(r'^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d\d\d)')
LINE = re.compile(r'^\d\d-\d\d \d\d:\d\d:\d\d\.\d\d\d\s+(\d+)\s+(\d+)\s+[VDIWEFA]\s+(.*)$')


def ts_ms(line):
    m = TS.match(line)
    if not m:
        return None
    d, mo, h, mi, s, ms = (int(x) for x in m.groups())
    return ((d * 24 + h) * 3600 + mi * 60 + s) * 1000 + ms


def read(path):
    rows = []
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            for line in f:
                t = ts_ms(line)
                if t is None:
                    continue
                m = LINE.match(line)
                pid = int(m.group(1)) if m else None
                rows.append((t, pid, line.rstrip('\n')))
    except FileNotFoundError:
        pass
    return rows


main_rows = read(MAIN)
event_rows = read(EVENTS)

# 1. the process start, from the platform's own event for this package.
proc_t = None
pid = None
for t, p, text in event_rows:
    if 'am_proc_start:' in text and PKG in text:
        proc_t = t
        inside = text.split('am_proc_start:', 1)[1].strip()
        inside = inside.strip('[]')
        fields = [f.strip() for f in inside.split(',')]
        if len(fields) > 1 and fields[1].isdigit():
            pid = int(fields[1])
        break

if proc_t is None:
    print(f"startup run={RUN} FAILED: no am_proc_start event for {PKG} in the events buffer, "
          f"so there is no process start and no number can be anchored")
    sys.exit(1)

# 2. the stages. Only lines from this process count: another pid's line is another run.
STAGES = [
    ('onCreate', lambda s: 'onCreate start' in s),
    ('content', lambda s: 'content view set' in s),
    ('lib', lambda s: 'loaded installer lib dir' in s or re.search(r'loaded /data/', s) is not None),
    ('surface', lambda s: 'surface created; starting render thread' in s),
    ('run', lambda s: 'render thread: calling run' in s),
    ('gfx', lambda s: 'gfx: up' in s),
    ('swap', lambda s: 'gfx: first swap ok=1' in s),
    ('visible', lambda s: 'splash: first frame presented, launch cover released' in s),
]

app_rows = [r for r in main_rows if r[1] == pid or r[1] is None]
app_rows.sort()

found = {}
for name, pred in STAGES:
    for t, p, text in app_rows:
        if t < proc_t:
            continue
        if pred(text):
            found[name] = t
            break

# No splash declared: the launch cover is never added, so the program's own first frame is what
# the user sees and "visible" is the swap. Say which case it is instead of quietly reusing swap.
note = ''
if 'visible' not in found and 'swap' in found:
    has_cover = any('splash: launch cover up' in text for _, _, text in app_rows)
    if not has_cover:
        found['visible'] = found['swap']
        note = ' (no splash declared: the cover is never added, so visible = swap)'

order = ['onCreate', 'content', 'lib', 'surface', 'run', 'gfx', 'swap', 'visible']
prev = proc_t
parts = []
sum_ms = 0
missing = []
for name in order:
    if name in found:
        d = found[name] - prev
        sum_ms += d
        parts.append(f"{name}={d}")
        prev = found[name]
    else:
        missing.append(name)

total = (found.get('visible', prev) - proc_t)

# am start -W: the platform's own view of the launch. TotalTime is when the activity was
# displayed (the window's first frame - on a splash build that is the launch colour, not the
# program's frame), WaitTime is what the caller waited for the start call itself.
am_total = am_wait = None
try:
    with open(START, encoding='utf-8', errors='replace') as f:
        for line in f:
            line = line.strip()
            if line.startswith('TotalTime:'):
                am_total = line.split(':', 1)[1].strip()
            elif line.startswith('WaitTime:'):
                am_wait = line.split(':', 1)[1].strip()
except FileNotFoundError:
    pass

# The app's own first-frame split, when it prints one (examples/android-perf does).
build = ''
for t, p, text in app_rows:
    if 'perf build' in text:
        build = text.split('perf build', 1)[1].strip()
        break

print(f"startup run={RUN} package={PKG} pid={pid} total_ms={total} stages_sum_ms={sum_ms} "
      f"am_total_ms={am_total} am_wait_ms={am_wait}{note}")
print(f"startup run={RUN} stage " + ' '.join(parts) +
      (f" missing={','.join(missing)}" if missing else ''))
if build:
    print(f"startup run={RUN} app_clock perf_build {build}")

if missing:
    print(f"startup run={RUN} WARNING: {len(missing)} stage(s) never printed: {','.join(missing)}. "
          f"The total is real; the split is not complete.")
if abs(sum_ms - total) > 1:
    print(f"startup run={RUN} WARNING: the stages sum to {sum_ms} ms but the total is {total} ms")
sys.exit(0)
