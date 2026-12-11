#!/usr/bin/env python3
"""Turn one cold start's logcat into the stage table emu-startup.sh prints.

    emu-startup-parse.py <main-log> <events-log> <am-start-out> <package> <run> [pid]
    emu-startup-parse.py --summary <startup.txt> <package>

Reads: the main logcat buffer (threadtime), the events buffer (threadtime), the `am start -W`
output, the package name, the run index and (when the driver knows it) this launch's pid.
Prints one `startup` line per stage with its duration, plus the total, plus the app's own
first-frame split when it prints one.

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
prove that stage, and a zero would read as "it was free". A run that never presented has no
total either - it prints total_ms=incomplete, because the alternative is a number that looks
like a cold start and is really "however far it got".
"""

import re
import statistics
import sys

TS = re.compile(r'^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d\d\d)')
LINE = re.compile(r'^\d\d-\d\d \d\d:\d\d:\d\d\.\d\d\d\s+(\d+)\s+(\d+)\s+[VDIWEFA]\s+(.*)$')

ORDER = ['onCreateEntry', 'onCreate', 'theme', 'cover', 'content', 'lib', 'surface', 'run', 'gfx', 'swap', 'visible']
# Printed only when the app has them: a cover exists only when a splash colour is declared, and
# "visible" is the swap when there is no cover. Their absence is not a broken run.
OPTIONAL = {'cover', 'visible'}


def ts_ms(line):
    m = TS.match(line)
    if not m:
        return None
    d, mo, h, mi, s, ms = (int(x) for x in m.groups())
    return ((d * 24 + h) * 3600 + mi * 60 + s) * 1000 + ms


def read(path):
    # (time, file order, pid, text): two lines in the same millisecond keep the order they were
    # written in. Sorting on the timestamp alone reordered them alphabetically, which is how a
    # stage table ends up naming the wrong call for a 0 ms step.
    rows = []
    try:
        with open(path, encoding='utf-8', errors='replace') as f:
            for n, line in enumerate(f):
                t = ts_ms(line)
                if t is None:
                    continue
                m = LINE.match(line)
                pid = int(m.group(1)) if m else None
                rows.append((t, n, pid, line.rstrip('\n')))
    except FileNotFoundError:
        pass
    return rows


def summary(path, pkg):
    """Median of each stage over every run in a startup.txt."""
    per = {}
    totals = []
    app_ms = []
    no_frame = 0
    for line in open(path, encoding='utf-8', errors='replace'):
        m = re.search(r'startup run=\d+ package=\S+ pid=\d+ total_ms=(\d+)', line)
        if m:
            totals.append(int(m.group(1)))
            continue
        m = re.search(r'startup run=\d+ app_clock ms=(\d+)', line)
        if m:
            app_ms.append(int(m.group(1)))
            continue
        if re.search(r'startup run=\d+ app_clock no_frame', line):
            no_frame += 1
            continue
        m = re.search(r'startup run=\d+ stage (.*)$', line.strip())
        if m:
            for kv in m.group(1).split():
                if '=' in kv:
                    k, v = kv.split('=', 1)
                    if v.isdigit():
                        per.setdefault(k, []).append(int(v))
    if not totals:
        print(f"startup summary package={pkg} FAILED: no complete run in {path}")
        return
    parts = []
    for k in ORDER:
        if k in per:
            parts.append(f"{k}={int(statistics.median(per[k]))}")
    app_part = ''
    if app_ms:
        app_part = (f" app_median_ms={int(statistics.median(app_ms))} "
                    f"app_min_ms={min(app_ms)} app_max_ms={max(app_ms)} app_runs={len(app_ms)}")
    if no_frame:
        app_part += f" app_no_frame={no_frame}"
    print(f"startup summary package={pkg} runs={len(totals)} "
          f"total_median_ms={int(statistics.median(totals))} "
          f"total_min_ms={min(totals)} total_max_ms={max(totals)} "
          f"stage_medians " + ' '.join(parts) + app_part)


if sys.argv[1] == '--summary':
    summary(sys.argv[2], sys.argv[3])
    sys.exit(0)

MAIN, EVENTS, START, PKG, RUN = sys.argv[1:6]
WANT_PID = int(sys.argv[6]) if len(sys.argv) > 6 and sys.argv[6].isdigit() else None

main_rows = read(MAIN)
event_rows = read(EVENTS)

# 1. the process start: this launch's own am_proc_start. With a pid, that is the line for it;
#    without one, the newest line for the package.
proc_t = None
pid = WANT_PID
cands = [(t, text) for t, n, p, text in event_rows if 'am_proc_start:' in text and PKG in text]
if pid is not None:
    for t, text in cands:
        if f',{pid},' in text:
            proc_t = t
            break
elif cands:
    t, text = cands[-1]
    proc_t = t
    inside = text.split('am_proc_start:', 1)[1].strip().strip('[]')
    fields = [f.strip() for f in inside.split(',')]
    if len(fields) > 1 and fields[1].isdigit():
        pid = int(fields[1])

if proc_t is None:
    print(f"startup run={RUN} package={PKG} pid={pid} FAILED: no am_proc_start for this launch "
          f"in the events buffer, so there is no process start to anchor anything to")
    sys.exit(1)

# 2. the stages, from this process only. Another pid's line is another launch.
app_rows = sorted((t, n, text) for t, n, p, text in main_rows if p == pid)

STAGES = [
    ('onCreateEntry', lambda s: 'onCreate entry' in s),
    ('onCreate', lambda s: 'onCreate start' in s),
    ('theme', lambda s: 'splash: window background' in s),
    ('cover', lambda s: 'splash: launch cover up' in s),
    ('content', lambda s: 'content view set' in s),
    ('lib', lambda s: 'loaded installer lib dir' in s or re.search(r'loaded /data/', s) is not None),
    ('surface', lambda s: 'surface created; starting render thread' in s),
    ('run', lambda s: 'render thread: calling run' in s),
    ('gfx', lambda s: 'gfx: up' in s),
    ('swap', lambda s: 'gfx: first swap ok=1' in s),
    ('visible', lambda s: 'splash: first frame presented, launch cover released' in s),
]

found = {}
for name, pred in STAGES:
    for t, n, text in app_rows:
        if t < proc_t:
            continue
        if pred(text):
            found[name] = t
            break

note = ''
if 'visible' not in found and 'swap' in found:
    has_cover = any('splash: launch cover up' in text for _, _, text in app_rows)
    if not has_cover:
        found['visible'] = found['swap']
        note = ' (no splash declared: the cover is never added, so visible = swap)'

prev = proc_t
parts = []
sum_ms = 0
missing = []
for name in ORDER:
    if name in found:
        d = found[name] - prev
        sum_ms += d
        parts.append(f"{name}={d}")
        prev = found[name]
    elif name not in OPTIONAL:
        missing.append(name)

presented = 'visible' in found
total = (found['visible'] - proc_t) if presented else None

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

# Inside the gfx stage the runtime already prints each EGL step, so the bring-up splits for free.
# This is where an emulator number stops being about the app: eglMakeCurrent under SwiftShader
# initialises the software pipeline, and that cost does not exist on a phone's driver.
GFX_STEPS = [
    ('poll', 'gfx: poll'),
    ('egl_display', 'gfx: eglGetDisplay'),
    ('egl_init', 'gfx: eglInitialize'),
    ('display_up', 'gfx: display up'),
    ('config', 'gfx: chooseConfig'),
    ('window_surface', 'gfx: eglCreateWindowSurface'),
    ('make_current', 'gfx: eglMakeCurrent'),
    ('up', 'gfx: up'),
]
gfx_hits = []
for t, n, text in app_rows:
    for name, needle in GFX_STEPS:
        if needle in text:
            gfx_hits.append((t, name))
            break

gfx_parts = []
prev = None
for t, name in gfx_hits:
    # A line is printed BEFORE the call it names, so the time from this line to the next one is
    # the cost of THIS call. Label it with the earlier name, never the later one.
    if prev is not None:
        pt, pname = prev
        if t >= pt:
            gfx_parts.append(f"{pname}={t - pt}")
    prev = (t, name)
if gfx_parts:
    print(f"startup run={RUN} gfx_steps " + ' '.join(gfx_parts) +
          " (each is the cost of the EGL call logged before it; make_current is eglMakeCurrent itself)")

build = ''
for t, n, text in app_rows:
    if 'perf build' in text:
        build = text.split('perf build', 1)[1].strip()
        break

# The app's own number: first instruction of main to the first frame the surface presented, reported
# by the runtime from inside the process. It is the one cold-start figure the harness does not take a
# clock of its own for, and it has an outcome as well as a duration: an app that never presented says
# no_frame rather than a small number, which is exactly what the platform's own TotalTime cannot say.
app_clock = None
for t, n, text in app_rows:
    m = re.search(r'startup app first frame ms=(\d+)', text)
    if m:
        app_clock = int(m.group(1))
        break
    if 'startup app no frame' in text:
        app_clock = 'no_frame'
        break
if app_clock is not None:
    print(f"startup run={RUN} app_clock " + (f"ms={app_clock}" if isinstance(app_clock, int) else "no_frame"))

print(f"startup run={RUN} package={PKG} pid={pid} "
      f"total_ms={total if presented else 'incomplete'} "
      f"stages_sum_ms={sum_ms} am_total_ms={am_total} am_wait_ms={am_wait}{note}")
print(f"startup run={RUN} stage " + ' '.join(parts) +
      (f" missing={','.join(missing)}" if missing else ''))
if build:
    print(f"startup run={RUN} app_clock perf_build {build}")

if missing:
    print(f"startup run={RUN} WARNING: {len(missing)} stage(s) never printed for pid {pid}: "
          f"{','.join(missing)}. " +
          ("The app never presented a frame, so there is no cold start here." if not presented
           else "The total is real; the split is not complete."))
if presented and abs(sum_ms - total) > 1:
    print(f"startup run={RUN} WARNING: the stages sum to {sum_ms} ms but the total is {total} ms")
sys.exit(0)
