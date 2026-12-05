package dev.ruu.app0;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

// The app's one notification path. It lives in its own class because two callers need it: the
// running activity (channel service "notify") and AlarmReceiver, which runs with no activity at
// all when an alarm fires while the app is closed. Two copies would drift, and the alarm copy is
// the one nobody looks at.
public final class Notifier {
  // The plain channel for notify(): default importance, no sound beyond the system default.
  public static final String CH_APP = "ruu";
  // The alarm channel: high importance, so it heads up and makes a sound even with the screen
  // off. An alarm the user never notices is the same as no alarm.
  public static final String CH_ALARM = "ruu_alarm";
  // The foreground-service channel: low importance and no sound. The notification is there to say
  // the app is still working, not to interrupt anyone.
  public static final String CH_FG = "ruu_fg";

  private Notifier() { }

  public static void ensureChannel(Context c, String ch, boolean alarm) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    NotificationChannel nc = new NotificationChannel(ch, alarm ? "Alarms" : "App",
        alarm ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT);
    if (alarm) {
      Uri snd = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
      if (snd == null) snd = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
      if (snd != null) {
        nc.setSound(snd, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
      }
      nc.enableVibration(true);
    }
    nm.createNotificationChannel(nc);
  }

  private static void ensureFg(Context c) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    nm.createNotificationChannel(new NotificationChannel(CH_FG, "Background work", NotificationManager.IMPORTANCE_LOW));
  }

  // Builds the notification without posting it, for callers that must hand it to startForeground
  // (a foreground service's notification is posted by the system, not by notify()).
  public static Notification build(Context c, int nid, String title, String body, String ch, PendingIntent fullScreen) {
    try {
      if (CH_FG.equals(ch)) ensureFg(c); else ensureChannel(c, ch, CH_ALARM.equals(ch));
      Notification.Builder b;
      if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(c, ch);
      else b = new Notification.Builder(c);
      b.setContentTitle(title).setContentText(body).setSmallIcon(android.R.drawable.ic_dialog_info);
      if (CH_FG.equals(ch)) b.setOngoing(true); else b.setAutoCancel(true);
      if (Build.VERSION.SDK_INT >= 21 && fullScreen != null) {
        b.setFullScreenIntent(fullScreen, true);
        b.setContentIntent(fullScreen);
      }
      return b.build();
    } catch (Throwable t) { return null; }
  }

  // Whether a notification posted now would be seen at all. On API 33+ POST_NOTIFICATIONS is a
  // runtime permission, and a denied one makes notify() a silent no-op: the alarm then has to make
  // its sound another way, which is what sound() is for.
  public static boolean enabled(Context c) {
    try {
      NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return false;
      if (Build.VERSION.SDK_INT >= 24) return nm.areNotificationsEnabled();
      return true;
    } catch (Throwable t) { return false; }
  }

  // Posts one notification. fullScreen may be null; when it is set the platform brings the app
  // forward over the lock screen if it is allowed to (USE_FULL_SCREEN_INTENT, granted by default
  // to alarm apps on API 34+, and a heads-up notification otherwise). Returns true when it was
  // handed to the system.
  public static boolean post(Context c, int nid, String title, String body, String ch, PendingIntent fullScreen) {
    try {
      NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return false;
      Notification n = build(c, nid, title, body, ch, fullScreen);
      if (n == null) return false;
      if (!enabled(c)) return false;
      nm.notify(nid, n);
      return true;
    } catch (Throwable t) { return false; }
  }

  // The audible fallback for a denied POST_NOTIFICATIONS: play the alarm ringtone directly. It is
  // best effort by nature - a process with no activity can be killed - so it is only the last
  // path, never the only one. Returns true only when playback actually started, so a caller can
  // say what happened instead of assuming.
  public static boolean sound(Context c, final long ms) {
    try {
      Uri u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
      if (u == null) u = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
      if (u == null) return false;
      final MediaPlayer mp = new MediaPlayer();
      mp.setDataSource(c, u);
      mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
      mp.prepare();
      mp.start();
      new Thread(new Runnable() {
        public void run() {
          try { Thread.sleep(ms); } catch (Throwable ignored) { }
          try { mp.stop(); } catch (Throwable ignored) { }
          try { mp.release(); } catch (Throwable ignored) { }
        }
      }, "ruu-alarm-sound").start();
      return true;
    } catch (Throwable ignored) { return false; }
  }
}
