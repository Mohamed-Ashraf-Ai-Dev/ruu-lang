package android.telephony;

// A stand-in for android.telephony.PhoneStateListener, for tests/call_watch_host.test.js only.
//
// Shaped like platform-35's class, which declares exactly this: two constants and ONE callback
// method, onCallStateChanged(int, String). There is no single-argument form at this API level, so a
// wrapper that overrode one would not compile against the real android.jar - which is how this stub
// was caught being wrong the first time.
public class PhoneStateListener {
  public static final int LISTEN_NONE = 0;
  public static final int LISTEN_CALL_STATE = 32;

  public void onCallStateChanged(int state, String phoneNumber) {
  }
}
