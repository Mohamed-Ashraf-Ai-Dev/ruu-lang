package dev.ruu.app0;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

// A restart clears every pending alarm, so this receiver puts the saved ones back. Without it a
// phone that reboots loses every alarm silently, which is the worst failure an alarm app can have.
//
// BOOT_COMPLETED only, not LOCKED_BOOT_COMPLETED: the alarm store lives in credential-protected
// storage, which is not readable before the user unlocks, so re-arming any earlier would arm
// nothing and report success.
public final class BootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent in) {
    String act = in == null || in.getAction() == null ? "" : in.getAction();
    if (!Intent.ACTION_BOOT_COMPLETED.equals(act) && !"android.intent.action.QUICKBOOT_POWERON".equals(act)) return;
    String r = Alarms.rearmAll(c);
    Alarms.log(c, "boot " + act + " rearm=" + r);
  }
}
