package dev.ruu.app0;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.io.InputStream;

// A home-screen widget, drawn by the launcher from two resources the build compiled: an
// AppWidgetProviderInfo that says how big it is and which layout to inflate, and a RemoteViews layout
// holding a LinearLayout and a TextView.
//
// The wrapper has no R class: the resource ids are assigned by the builder, and they depend on which
// other resource types the app carries (an app with an icon has a mipmap type before xml). So the
// build writes the two ids it assigned into assets/ruu_widget_ids, and this class reads them. A
// hard-coded id here would be a widget that works for the apps the author happened to test.
//
// What it can do is what RemoteViews can do: set text on the TextView. It cannot run the program's
// code inside the launcher's process, and it does not try. The program writes the text it wants shown
// (channel::widget_set), this class reads that file when the launcher asks for an update and when the
// program asks for one, and a launcher that never binds the widget is a launcher that shows nothing -
// no exception, no crash, nothing to degrade.
public class RuuWidgetProvider extends AppWidgetProvider {
  static final String TEXT_FILE = "widget_text.txt";
  static final String IDS_ASSET = "ruu_widget_ids";

  @Override
  public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
    push(ctx, mgr, ids);
  }

  // Called by MainActivity when the program writes new text, so the widget changes now instead of at
  // the platform's next periodic wake (30 minutes at the floor). A program that never calls
  // channel::widget_set is a widget that shows whatever was there when it was placed.
  public static int updateAll(Context ctx) {
    try {
      AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
      int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, RuuWidgetProvider.class));
      if (ids == null || ids.length == 0) return 0;
      push(ctx, mgr, ids);
      return ids.length;
    } catch (Throwable t) {
      return 0; // no launcher, no widget manager, no permission: a widget that is not there
    }
  }

  static void push(Context ctx, AppWidgetManager mgr, int[] ids) {
    if (ids == null || ids.length == 0) return;
    int[] r = idsFromAssets(ctx);
    if (r == null) return; // built without the widget resources: nothing to inflate
    String text = readText(ctx);
    for (int id : ids) {
      try {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), r[0]);
        v.setTextViewText(r[1], text);
        mgr.updateAppWidget(id, v);
      } catch (Throwable t) {
        // One widget the launcher refused is not the others' problem.
      }
    }
  }

  // assets/ruu_widget_ids is two lines, "layout <id>" and "text <id>", written by the builder.
  static int[] idsFromAssets(Context ctx) {
    try {
      String s = readAsset(ctx, IDS_ASSET);
      if (s == null) return null;
      int layout = -1, text = -1;
      for (String line : s.split("\n")) {
        String[] p = line.trim().split("\\s+");
        if (p.length != 2) continue;
        int v = Integer.parseInt(p[1]);
        if (p[0].equals("layout")) layout = v;
        else if (p[0].equals("text")) text = v;
      }
      if (layout < 0 || text < 0) return null;
      return new int[] { layout, text };
    } catch (Throwable t) {
      return null;
    }
  }

  static String readAsset(Context ctx, String name) {
    try {
      InputStream in = ctx.getAssets().open(name);
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] b = new byte[1024];
      int n;
      while ((n = in.read(b)) > 0) out.write(b, 0, n);
      in.close();
      return new String(out.toByteArray(), "UTF-8");
    } catch (Throwable t) {
      return null;
    }
  }

  // The program's text, exactly as the program wrote it. The channel is line-based, so the text is one
  // line: channel::widget_set refuses a text with a newline in it rather than truncating one on the
  // way here and leaving a widget showing half a sentence.
  static String readText(Context ctx) {
    try {
      FileInputStream in = ctx.openFileInput(TEXT_FILE);
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] b = new byte[4096];
      int n;
      while ((n = in.read(b)) > 0) out.write(b, 0, n);
      in.close();
      return new String(out.toByteArray(), "UTF-8");
    } catch (Throwable t) {
      return "";
    }
  }

  static String unesc(String s) {
    StringBuilder sb = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c != '%' || i + 2 >= s.length()) { sb.append(c); continue; }
      int v = -1;
      try { v = Integer.parseInt(s.substring(i + 1, i + 3), 16); } catch (Throwable t) { v = -1; }
      if (v < 0) { sb.append(c); continue; }
      sb.append((char) v);
      i += 2;
    }
    return sb.toString();
  }
}
