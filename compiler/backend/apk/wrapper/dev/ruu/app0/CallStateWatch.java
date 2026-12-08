// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

import android.content.Context;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyManager;

// The first callback in Ruu whose type is a class.
//
// Every listener the bridge can attach is a java.lang.reflect.Proxy (Bridge.makeProxy), and a Proxy
// can only stand in for an interface. PhoneStateListener is a class, so no proxy can be one, and
// CallScreeningService and NotificationListenerService are bound Services the platform binds by
// class name. A callback of that shape cannot be reached by reflection at all: the wrapper has to
// subclass it, and this is that subclass.
//
// Nothing else about callbacks changes. A callback still writes one line into the bridge's one
// bounded ring buffer and returns (Bridge.postEvent, the same ArrayDeque a proxied listener writes
// to, the same 4096-event cap, the same "D <n>" dropped count), and Ruu still drains that buffer on
// its own loop with androidapi::poll_events / next_event. No Ruu code runs on a Java thread and
// there is no second queue.
//
// WHAT THE PLATFORM ACTUALLY DELIVERS
// developer.android.com, PhoneStateListener.onCallStateChanged(int, String):
//   state        "Requires Permission: READ_PHONE_STATE for applications targeting API level 31+".
//                listen() itself throws SecurityException without it, which svcCall turns into
//                "error perm_denied" instead of letting the exception reach the program.
//   phoneNumber  "call phone number. If application does not have READ_CALL_LOG permission or
//                carrier privileges (see TelephonyManager.hasCarrierPrivileges), an empty string
//                will be passed as an argument."
// So the state arrives either way and the number arrives only with READ_CALL_LOG. That is why the
// watch reply carries numbers=0|1: a program learns at watch time whether it will be told who is
// calling, instead of during a call it cannot inspect.
//
// The listener is registered on the thread that starts it (the channel's handler runs on the UI
// thread, like every other service there), so callbacks arrive on that thread's Looper. Nothing in
// them touches a View: they take a lock, update four fields and post one line.
final class CallStateWatch extends PhoneStateListener {
  private static CallStateWatch current;
  private static TelephonyManager phone;

  // The newest sample, which is what "read" answers with. Written under the class lock and read
  // under it, so a read never sees a state from one call and a number from the next.
  private static long eventId;
  private static long seq;
  private static long sinceMs;
  private static String state = "idle";
  private static String number = "";

  private CallStateWatch() { super(); }

  // Starts the watch and answers the reply body ("watching <state> numbers=<0|1>"), or null when
  // this device has no telephony service (a tablet with no radio answers null, not an exception).
  // Throws SecurityException from the platform when READ_PHONE_STATE is not held; the caller checks
  // first so a refusal is one word rather than an exception class name.
  static String start(Context c, long id, boolean numbers) {
    TelephonyManager tm = (TelephonyManager) c.getSystemService(Context.TELEPHONY_SERVICE);
    if (tm == null) return null;
    synchronized (CallStateWatch.class) {
      if (current != null && phone != null) {
        // One watch at a time: a second start replaces the listener instead of stacking two, and
        // the platform's old registration is dropped first so a change is never reported twice.
        try { phone.listen(current, PhoneStateListener.LISTEN_NONE); } catch (Throwable ignored) { }
      }
      current = new CallStateWatch();
      phone = tm;
      eventId = id;
      seq = 0;
      sinceMs = System.currentTimeMillis();
      state = CallWatch.stateName(tm.getCallState());
      number = "";
      tm.listen(current, PhoneStateListener.LISTEN_CALL_STATE);
    }
    return CallWatch.watchReply(state, numbers);
  }

  // The reply body for "read", or null when no callback has arrived yet. null and not a zeroed
  // sample: a made-up "idle" is a fact the wrapper does not have.
  static String read() {
    synchronized (CallStateWatch.class) {
      if (seq == 0) return null;
      long age = System.currentTimeMillis() - sinceMs;
      return CallWatch.readReply(state, number, seq, age < 0 ? 0 : age);
    }
  }

  // Unregisters and answers how many callbacks the watch delivered.
  static long stop(Context c) {
    TelephonyManager tm = phone;
    synchronized (CallStateWatch.class) {
      if (tm != null && current != null) {
        try { tm.listen(current, PhoneStateListener.LISTEN_NONE); } catch (Throwable ignored) { }
      }
      current = null;
      phone = null;
      return seq;
    }
  }

  // The callback. This one override is the whole capability: it is the class the platform calls,
  // on the Looper of the thread that registered it.
  //
  // There is one method, not two. platform-35's PhoneStateListener declares only
  // onCallStateChanged(int, String) - the single-argument form does not exist at this API level -
  // and the number-less case is that same method called with an empty string, which is what the
  // documentation above says. So a change is recorded exactly once, on one path, and there is no
  // pair of overrides that could double-report it.
  @SuppressWarnings("deprecation")
  @Override public void onCallStateChanged(int callState, String phoneNumber) {
    record(callState, phoneNumber);
  }

  private static void record(int callState, String phoneNumber) {
    String name = CallWatch.stateName(callState);
    String num = phoneNumber == null ? "" : phoneNumber.trim();
    long id;
    synchronized (CallStateWatch.class) {
      seq += 1;
      sinceMs = System.currentTimeMillis();
      state = name;
      number = num;
      id = eventId;
    }
    Bridge.postEvent(CallWatch.eventLine(id, callState, num));
  }
}
