package android.content.pm;

import android.graphics.drawable.Drawable;
import java.util.HashMap;

// A stand-in for android.content.pm.PackageManager: a package name to icon map. A name that was never
// put in it answers NameNotFoundException, which is the platform's own behaviour for a package this
// app cannot see, and the path AppIcons turns into "no_package".
public class PackageManager {
  public static class NameNotFoundException extends Exception {
    public NameNotFoundException(String s) { super(s); }
  }

  private final HashMap<String, Drawable> icons = new HashMap<String, Drawable>();

  public void put(String pkg, Drawable d) { icons.put(pkg, d); }

  public ApplicationInfo getApplicationInfo(String pkg, int flags) throws NameNotFoundException {
    if (!icons.containsKey(pkg)) throw new NameNotFoundException(pkg);
    ApplicationInfo ai = new ApplicationInfo();
    ai.packageName = pkg;
    return ai;
  }

  public Drawable getApplicationIcon(ApplicationInfo ai) { return icons.get(ai.packageName); }
}
