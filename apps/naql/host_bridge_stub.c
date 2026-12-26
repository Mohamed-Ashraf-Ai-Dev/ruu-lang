// The host has no Android wrapper, so the bridge the keyboard uses answers "nothing". Linked only
// into the host build (the APK gets the real wrapper from the toolchain); a desk has no system
// keyboard, and a build that pretended otherwise would be a screen with a text field that cannot
// be typed into.
long long ruu_bridge_ready(void) { return 0; }
long long ruu_bridge_call(const char* service, const char* payload, char* out, long long cap) {
  (void)service; (void)payload;
  if (out && cap > 0) out[0] = 0;
  return 0;
}
