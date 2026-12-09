// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

import android.content.Intent;
import android.telecom.Call;
import android.telecom.CallScreeningService;

// The second callback in Ruu whose type is a class, and the first the platform reaches by binding a
// Service it names by class name. Nothing here decides anything: the decisions are CallScreen's, on
// a host, in front of a test. This file is the platform's half - the bind, the permission the
// platform checks, and the one callback - and it is deliberately small enough to read in one sitting.
//
// WHAT THE PLATFORM DOES (developer.android.com, CallScreeningService):
//   onScreenCall(Call.Details)  "called when a new incoming call is received ... The app must call
//                               respondToCall(Call.Details, CallResponse) before returning" - the
//                               platform holds the call open until it does, which is why the decision
//                               cannot wait for the program's own loop.
//   respondToCall               "the CallScreeningService can choose to allow or disallow a call"
//                               through a CallResponse built by CallResponse.Builder.
//   the manifest                the service is bound only when it declares
//                               android.permission.BIND_SCREENING_SERVICE, and the platform finds it
//                               by the action android.telecom.CallScreeningService.
// The user also has to choose this app as the call screening app in Settings; that is a device
// grant, and it is why the device run for this asks for the role rather than assuming it.
public final class RuuCallScreen extends CallScreeningService {
  static final String ACTION = "android.telecom.CallScreeningService";

  // One bind at a time, counted rather than stacked: a second bind must not leave two registrations
  // behind, which is the failure CallScreen.bindReply exists to make visible.
  private static int live;
  private static int binds;

  @Override public void onCreate() {
    super.onCreate();
    synchronized (RuuCallScreen.class) { live = 0; }
  }

  // The bind. A null action is the system's own bind and is accepted; any other app's Intent is
  // refused with null, which the platform reports as a failed bind instead of handing us a caller
  // we did not ask for.
  @Override public android.os.IBinder onBind(Intent intent) {
    String action = intent == null ? null : intent.getAction();
    if (!CallScreen.bindAccepted(action, ACTION)) {
      Bridge.postEvent(CallScreen.bindReply(0, binds) + " refused action=" + (action == null ? "-" : Bridge.esc(action)));
      return null;
    }
    synchronized (RuuCallScreen.class) { binds += 1; live = 1; }
    Bridge.postEvent(CallScreen.bindReply(live, binds));
    return super.onBind(intent);
  }

  @Override public boolean onUnbind(Intent intent) {
    synchronized (RuuCallScreen.class) { live = 0; }
    Bridge.postEvent(CallScreen.unbindReply(live, binds));
    return super.onUnbind(intent);
  }

  @Override public void onDestroy() {
    synchronized (RuuCallScreen.class) { live = 0; }
    Bridge.postEvent(CallScreen.bindAfterDestroy());
    super.onDestroy();
  }

  // The callback. It answers before it returns, from the policy in force, and posts one line for the
  // program to read afterwards - the same ring buffer, the same shape as every other callback here.
  @Override public void onScreenCall(Call.Details details) {
    String number = null;
    try {
      if (details != null && details.getHandle() != null) number = details.getHandle().getSchemeSpecificPart();
    } catch (Throwable ignored) {
      // A handle this build cannot read is a number that did not arrive, not a reason to drop the
      // call: CallScreen.decisionWord decides a call with no number by the policy's default.
    }
    String policy = CallScreen.currentPolicy();
    String decision = CallScreen.decisionWord(policy, number);
    boolean block = CallScreen.BLOCK.equals(decision);
    try {
      CallScreeningService.CallResponse response = new CallScreeningService.CallResponse.Builder()
        .setDisallowCall(block)
        .setRejectCall(block)
        .setSilenceCall(false)
        .setSkipCallLog(false)
        .setSkipNotification(false)
        .build();
      respondToCall(details, response);
    } catch (Throwable t) {
      Bridge.postEvent(CallScreen.screenedLine(0, number, "error " + t.getClass().getSimpleName()));
      return;
    }
    Bridge.postEvent(CallScreen.screenedLine(0, number, decision));
  }
}
