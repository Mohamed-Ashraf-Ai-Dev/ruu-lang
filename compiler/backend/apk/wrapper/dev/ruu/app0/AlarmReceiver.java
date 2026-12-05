package dev.ruu.app0;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// Fires when the system wakes up for one alarm. The app may be closed and its activity gone; this
// receiver is the whole app at that moment, which is why it posts the notification itself through
// the same Notifier the activity uses, and why it does not depend on anything the activity set up.
//
// The paths and their order live in Alarms.fire: notification, full-screen intent where the
// platform allows it, then the activity, then the ringtone. This class only hands over the id.
public final class AlarmReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent in) {
    String id = in == null ? null : in.getStringExtra("id");
    if (id == null) id = "";
    Alarms.fire(c, id, true, true);
  }
}
