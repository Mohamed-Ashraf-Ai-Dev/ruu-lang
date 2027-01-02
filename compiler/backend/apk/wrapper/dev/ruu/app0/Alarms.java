package dev.ruu.app0;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.io.File;
import java.io.FileWriter;
import java.util.List;

// Scheduling, in one place, because three callers need it: the channel service "alarm" sets one,
// "alarm_cancel" removes one, and BootReceiver re-arms the saved ones after a restart.
//
// Exactness is a fact the app has to be able to see. From API 31 an app may only use an exact
// alarm if it holds SCHEDULE_EXACT_ALARM (auto-granted on 31 and 32, refused by default on 33+
// unless the user grants it), so this class answers "exact" or "inexact" for every alarm it sets
// and never quietly downgrades. An inexact alarm can be late by minutes; a caller that cares can
// ask for the exact permission through the wrapper's permreq path and set the alarm again.
public final class Alarms {
  public static final String ACTION = "dev.ruu.app0.ALARM_FIRE";
  public static final String LOG = "alarm_log.txt";

  private Alarms() { }

  public static void log(Context c, String line) {
    FileWriter w = null;
    try {
      w = new FileWriter(new File(c.getFilesDir(), LOG), true);
      w.write(System.currentTimeMillis() + " " + line + "\n");
    } catch (Throwable ignored) {
    } finally {
      try { if (w != null) w.close(); } catch (Throwable ignored) { }
    }
  }

  public static boolean exactAllowed(Context c) {
    if (Build.VERSION.SDK_INT < 31) return true;
    try {
      AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
      return am != null && am.canScheduleExactAlarms();
    } catch (Throwable t) { return false; }
  }

  public static PendingIntent pi(Context c, String id) {
    Intent i = new Intent(c, AlarmReceiver.class);
    i.setAction(ACTION);
    i.setPackage(c.getPackageName());
    i.putExtra("id", id);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
    return PendingIntent.getBroadcast(c, id.hashCode(), i, flags);
  }

  // Arms one alarm that is already in the store. Returns "exact" or "inexact".
  public static String arm(Context c, String id, long at) {
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    if (am == null) throw new IllegalStateException("no AlarmManager");
    PendingIntent p = pi(c, id);
    boolean exact = exactAllowed(c);
    if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
    else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
    return exact ? "exact" : "inexact";
  }

  // Stores, then arms. Storing first means a reboot between the two still re-arms the alarm.
  public static String schedule(Context c, String id, long at, String title, String body) {
    AlarmStore.put(c, id, at, title, body);
    String kind;
    try {
      kind = arm(c, id, at);
    } catch (Throwable t) {
      AlarmStore.remove(c, id);
      throw new RuntimeException(t);
    }
    log(c, "set id=" + id + " at=" + at + " kind=" + kind);
    return kind;
  }

  // Returns true when the id was known. The PendingIntent is cancelled either way, so a stale
  // alarm cannot fire after a cancel that raced a fire.
  public static boolean cancel(Context c, String id) {
    boolean had = AlarmStore.remove(c, id);
    try {
      AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
      if (am != null) am.cancel(pi(c, id));
    } catch (Throwable ignored) { }
    log(c, "cancel id=" + id + " had=" + had);
    return had;
  }

  // Whether a notification may take over the screen. From API 34 USE_FULL_SCREEN_INTENT is granted
  // only to alarm and calling apps and can be refused, so it is asked, never assumed.
  public static boolean canUseFullScreenIntent(Context c) {
    if (Build.VERSION.SDK_INT < 34) return true;
    try {
      android.app.NotificationManager nm = (android.app.NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
      return nm != null && nm.canUseFullScreenIntent();
    } catch (Throwable t) { return false; }
  }

  private static PendingIntent activityIntent(Context c, String id) {
    Intent act = new Intent(c, MainActivity.class);
    act.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    act.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
    return PendingIntent.getActivity(c, id.hashCode() ^ 0x5f5f, act, flags);
  }

  // Rings one alarm. The order is deliberate, and it is the order the platform allows:
  //   1. the notification, carrying a full-screen intent only where that is permitted;
  //   2. starting the activity, which the platform refuses from the background on API 29+ and
  //      which is therefore only an extra attempt;
  //   3. the ringtone, played straight from here, when neither of the first two reached the user.
  // allowNotify and allowStart exist so the self-test can prove steps 2 and 3 rather than describe
  // them; a real fire passes true for both.
  public static String fire(Context c, String id, boolean allowNotify, boolean allowStart) {
    AlarmStore.A a = AlarmStore.get(c, id);
    String title = a != null && a.title.length() > 0 ? a.title : "Alarm";
    String body = a != null ? a.body : "";
    // One-shot: removed as it fires, so a restart cannot ring it a second time.
    AlarmStore.remove(c, id);
    PendingIntent full = null;
    boolean canFull = false;
    try { canFull = canUseFullScreenIntent(c); full = canFull ? activityIntent(c, id) : null; } catch (Throwable ignored) { }
    boolean posted = false;
    if (allowNotify) {
      posted = Notifier.post(c, 0x41000000 | (id.hashCode() & 0xffff), title, body, Notifier.CH_ALARM, full);
    }
    boolean started = false;
    if (allowStart) {
      try {
        Intent act = new Intent(c, MainActivity.class);
        act.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        c.startActivity(act);
        started = true;
      } catch (Throwable ignored) { }
    }
    boolean sound = false;
    if (!posted && !started) sound = Notifier.sound(c, 15000);
    String st = "posted=" + (posted ? "1" : "0") + " fullscreen=" + (posted && canFull ? "1" : "0")
      + " started=" + (started ? "1" : "0") + " sound=" + (sound ? "1" : "0");
    log(c, "fire id=" + id + " " + st + " exact=" + exactAllowed(c));
    return st;
  }

  // After a restart: arm everything still in the future, drop what the device slept through, and
  // return "<armed>/<total>" so the caller can say what happened. A past alarm is written to the
  // log rather than dropped silently: the user set it and deserves to see it was missed.
  public static String rearmAll(Context c) {
    List<AlarmStore.A> list = AlarmStore.load(c);
    // "unreadable" rather than "0/0": a store that could not be read must not be reported as a store
    // with nothing in it, because the second sentence is a claim about the user's alarms and the first
    // is a claim about this process.
    String readError = AlarmStore.loadError();
    if (readError != null) {
      log(c, "rearm could not read the alarm store: " + readError);
      return "unreadable";
    }
    int total = list.size();
    int armed = 0;
    int missed = 0;
    long now = System.currentTimeMillis();
    for (int i = 0; i < list.size(); i++) {
      AlarmStore.A a = list.get(i);
      if (a.at <= now) {
        missed++;
        log(c, "missed id=" + a.id + " at=" + a.at + " (passed while the device was off)");
        AlarmStore.remove(c, a.id);
        continue;
      }
      try { arm(c, a.id, a.at); armed++; }
      catch (Throwable t) { log(c, "rearm-failed id=" + a.id + " " + t.getClass().getName()); }
    }
    log(c, "rearm armed=" + armed + " missed=" + missed + " total=" + total);
    return armed + "/" + total;
  }
}
