#!/usr/bin/env python3
"""Hold the Surface back in the wrapper, for the draw-once race workflow only.

surfaceCreated starts the render thread; surfaceChanged is what hands the Surface to native code. A
program that draws exactly once can therefore reach its first blit before the window exists - the
race a slow device loses and a fast one wins. Sleeping here makes the race deterministic so the A/B
in android-draw-once.yml tests the runtime's hold instead of waiting for the weather.

This is a test-only patch. It is applied inside a workflow, never committed as part of a fix.
"""
import sys

P = 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java'

OLD = '''  @Override public void surfaceChanged(SurfaceHolder h, int fmt, int w, int ht) {
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }'''

NEW = '''  @Override public void surfaceChanged(SurfaceHolder h, int fmt, int w, int ht) {
    // TEST BUILD ONLY (workflow android-draw-once): hold the Surface back so the render thread's
    // first blit is guaranteed to run before the window exists. Not part of any fix.
    try { Thread.sleep(400); } catch (Throwable ignored) { }
    if (libLoadError != null) { showStatus("library load failed: " + libLoadError); return; }'''

s = open(P, encoding='utf-8').read()
if NEW.splitlines()[2] in s:
    print('wrapper already patched')
    sys.exit(0)
if OLD not in s:
    print('surfaceChanged no longer looks like this; the race workflow needs updating', file=sys.stderr)
    sys.exit(1)
open(P, 'w', encoding='utf-8').write(s.replace(OLD, NEW, 1))
print('wrapper patched: surfaceChanged sleeps 400 ms before nativeSurface')
