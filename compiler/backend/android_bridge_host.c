// The direct bridge's two symbols, for builds that do not link a JVM into the process.
//
// WHY THIS FILE EXISTS. compiler/backend/android_bridge.c is appended to the runtime only when the
// target is Android (compiler/backend/llvm.js). That was invisible for as long as nothing but an
// Android build referenced the bridge - and it stopped being invisible when android.ruu began to
// import androidapi for keyboard_secret()'s transport check, because then every program that
// imports android references ruu_bridge_ready, host builds included. The link failed on a symbol
// that IS defined, in a file that was not on the link line: tests/android_platform/platform.ruu
// went red with "ld.lld: error: undefined symbol: ruu_bridge_ready" while
// compiler/backend/android_bridge.c sat there defining it.
//
// WHAT IT ANSWERS. A host has no JVM in the process, so the honest answers are "not ready" and "no
// call". ruu_bridge_ready() returning 0 is not a stub that hides a failure: it is the same answer a
// real Android APK gives when its dex predates Bridge.direct, and androidapi::request() takes the
// file channel in response - which is exactly what the host test drives with its fake wrapper.
//
// The signatures mirror android_bridge.c's, with the ready flag widened to the int64 the Ruu
// declaration asks for. Ruu adopts the buffer ruu_bridge_call returns and frees it with free(), so
// returning null is legal; nothing calls it while ready is 0.

long long ruu_bridge_ready(void) { return 0; }

char *ruu_bridge_call(const char *req, long long len) {
  (void)req;
  (void)len;
  return 0;
}
