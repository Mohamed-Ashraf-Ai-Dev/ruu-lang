package android.telephony;

// A stand-in for android.telephony.TelephonyManager, for tests/call_watch_host.test.js only.
//
// listen() keeps the listener, and the test delivers a change through it the way the platform does:
// deliver() is the callback an app holding READ_CALL_LOG receives (the number included), and
// deliverWithoutNumber() is the one it receives without that permission - an empty string, which is
// what developer.android.com documents for onCallStateChanged's phoneNumber.
public class TelephonyManager {
  public static final int CALL_STATE_IDLE = 0;
  public static final int CALL_STATE_RINGING = 1;
  public static final int CALL_STATE_OFFHOOK = 2;

  private PhoneStateListener listener;
  private int events;
  private int callState = CALL_STATE_IDLE;

  public int getCallState() { return callState; }

  public void listen(PhoneStateListener l, int e) {
    if (e == PhoneStateListener.LISTEN_NONE) {
      if (l == listener) { listener = null; events = 0; }
      return;
    }
    listener = l;
    events = e;
  }

  // True while a call-state watch is registered: what "stop" has to leave false.
  public boolean watching() {
    return listener != null && events == PhoneStateListener.LISTEN_CALL_STATE;
  }

  public void deliver(int state, String number) {
    callState = state;
    if (listener != null) listener.onCallStateChanged(state, number);
  }

  // The same callback an app without READ_CALL_LOG receives: "an empty string will be passed as an
  // argument" (developer.android.com, PhoneStateListener.onCallStateChanged), not a different method.
  public void deliverWithoutNumber(int state) {
    callState = state;
    if (listener != null) listener.onCallStateChanged(state, "");
  }
}
