// A build that imports androidapi but has no bridge, answered instead of refused.
//
// androidapi declares two C entry points (ruu_bridge_ready, ruu_bridge_call) and the APK lane links
// the real ones from android_bridge.c. A host or desktop build of a program that imports the module
// carries the same declarations and nothing to satisfy them, so the link failed with "undefined
// symbol: ruu_bridge_ready" for a program that only wanted to play a sound (tests/android_sound).
//
// Both are weak: a build that does link the real bridge (an APK, or the host JVM bridge in
// tests/bridge_host) overrides them, and a build that does not gets "not ready", which is exactly
// what androidapi answers an APK whose wrapper predates the direct bridge: it falls back to the
// request file, or reports no_bridge by name where a fallback is not safe.
//
// ruu_bridge_call is never reached with ready == 0, so its null return cannot be adopted and freed.

__attribute__((weak)) int ruu_bridge_ready(void) { return 0; }

__attribute__((weak)) char *ruu_bridge_call(const char *req, long long len) {
  (void)req;
  (void)len;
  return 0;
}
