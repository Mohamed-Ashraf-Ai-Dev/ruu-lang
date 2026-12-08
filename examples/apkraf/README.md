# APK Raf (رف التطبيقات) 1.1.0

An Android app, written in Ruu, that lists the apps installed on the phone and pulls their APK
files out to Downloads. Package `dev.raf.apkraf`, version 1.1.0 (versionCode 2).

---

## العربية

**التطبيق:** «رف التطبيقات» يعرض كل التطبيقات المثبّتة على الهاتف ويستخرج ملف APK لأي منها إلى
مجلد التنزيلات، مع بحث وتصفية وتحديد متعدد وتفاصيل لكل تطبيق.

**المزايا:**
- قائمة بكل التطبيقات: الاسم، اسم الحزمة، الحجم، الإصدار.
- بحث فوري بالاسم أو باسم الحزمة.
- تصفية: الكل / تطبيقات المستخدم / تطبيقات النظام. ترتيب: الاسم / الحجم / الأحدث تثبيتًا.
- تحديد متعدد ثم «استخراج المحدد» — كل ملف يُحفظ في التنزيلات باسم `الاسم-الإصدار.apk`، مع
  نتيجة لكل تطبيق (تم / فشل) وشريط تقدّم.
- تفاصيل التطبيق: الحزمة، الإصدار، الحجم، هدف SDK، تاريخ التثبيت، مسار ملف APK.
- نسخ اسم الحزمة، ومشاركة ملف APK عبر نظام المشاركة.
- واجهة عربية من اليمين إلى اليسار، وضع ليلي/نهاري، تبديل إلى الإنجليزية.
- الواجهة كلها مبنية بمكتبة `kit` (لا عناصر نظام جاهزة) بخطوط مضمّنة (IBM Plex Sans + Amiri).

**ما تغيّر في 1.1 (جولة التصميم):**
1. **سبب الخط الباهت:** كان التطبيق يرسم الشاشة بمقاس 360 بكسل ثم تُمدَّد إلى 1080 — أي أن كل
   خط رفيع يُعاد تشكيله بالتكبير. الآن يُحسب كل مقياس من عرض السطح نفسه ويُرسم بكسل لبكسل:
   1:1 بلا تكبير. هذا وحده هو الفرق الأكبر في وضوح الخط.
2. **التباين:** النص الثانوي `#4B5058` على الأبيض (8.9:1) و`#C7CBD4` على `#121212` (11.4:1)،
   وحدود البطاقات والفاصل الشعري أوضح.
3. **الصف:** السطر الأول الاسم وفي آخره معلومة واحدة (الحجم، أو حالة الاستخراج أثناء العمل)،
   والسطر الثاني اسم الحزمة بعرضه الكامل. لا سطر يحمل ثلاثة أشياء، فلا يُقتطع اسم الحزمة لأجل
   شيء آخر. كلمة «نظام» تظهر بجوار اسم الحزمة في عرض «الكل» فقط.
4. **الكثافة:** ارتفاع الصف 68dp، وارتفاع الاسم 63px على شاشة 1080، والحزمة 45px. الشاشة
   الواحدة تعرض 8 صفوف كاملة.
5. **الرأس ثابت ومعتم** ويُرسم فوق الصفوف، فلا صف يظهر تحته ولا سطر يُغطّى.
6. **التمرير لا يعيد بناء الشجرة:** تُزاح المستطيلات فقط، والرأس لا يُعاد رسمه إذا تحرّكت القائمة
   وحدها، والإطار الذي لا يتغيّر لا يُرسم (0ms).
7. شاشة فارغة مقصودة، وشرائح تصفية كوحدة واحدة، ولوحة تفاصيل ببطاقات أرقام.

**ما تم قياسه فعلًا (على حاسب البناء، برمجيًا لا GPU):**
- كل النصوص (القائمة، الحزمة، الحجم، الرأس، الشرائح، الأزرار، اللوحة) تُرسم عبر مسار `kitfont`
  المُشكّل بخطوط مضمّنة. لا يستخدم التطبيق مسار `gfx::draw_text` (خط 8×8) في أي موضع.
- تغطية الخط: 859 نقطة ترميز في نصوص الواجهة، لا حرف ناقص.
- نص الحالة صار جملة («تم الحفظ» / «فشل الحفظ» / «قيد الحفظ») لا كلمة من حرفين: الشكل المُشكَّل
  لكلمة عربية من حرفين كان يُرسم كرمز واحد فقط داخل صندوقه.
- تكلفة الإطار على 1080×2400 مع 719 تطبيقًا: رسم القائمة 49ms، الرأس 46ms، إطار تمرير 60ms،
  إعادة بناء + رسم 108ms، أول إطار 134ms. على 360×800: 25ms / 14ms، إعادة بناء 41ms، والإطار
  الساكن 0ms.
  هذه الأرقام قِيست على جدول مقاسات محفوظ، وذلك الجدول أُزيل: العرض الآن يُشكَّل من الخط نفسه
  ويُحفظ في ذاكرة مؤقتة ثابتة الحجم. أرقام إعادة البناء بعد ذلك، على المفسّر، 400 تطبيق، إعادة
  بناء وحدها، 1080×2400: إعادة بناء شجرة لم تتغيّر 140ms، وإعادة بناء بعد تغيير التصفية 100ms
  (وهي 386ms و444ms بلا تلك الذاكرة، و93ms و51ms على الجدول القديم). أرقام الرسم لم تُعَد قياسًا
  بعد إزالة الجدول، فإجمالي الإطار غير معروف حتى يعمل `host_perf` من جديد.
  هذه أرقام معالج الحاسب برمجيًا؛ زمن الإطار على الهاتف غير مقيس.
- كل الشاشات رُسمت من نفس `app.ruu` الذي يعمل في APK ولُوحظت بالبكسل، بما فيها 1080×2400
  والوضع الليلي ولوحة التفاصيل — الصور في `shots/`.

**ما لم يُتحقق منه:**
- **لا يوجد APK لـ 1.1 بعد.** هذه الحزمة مصدر + صور. آخر APK مبني وموقّع هو 1.0.0.
- **لم يُشغَّل على هاتف أو محاكي**: لا محاكي في بيئة البناء. جلب قائمة التطبيقات والاستخراج على
  جهاز حقيقي لم يُختبر بعد؛ الكود يستخدم `androidapi` (PackageManager) و`channel::save_file`.
- **لا أيقونات للتطبيقات**: يُرسم حرف أول الاسم في مربع ملوّن. قراءة أيقونة تطبيق آخر تحتاج
  مسار صورة نقطية لا يوفّره الجسر اليوم. خدمة تحويل الأيقونات قيد البناء وستُستخدم حين تصل.
- **وزن خط واحد**: المضمّن Regular فقط، و`kitfont` لا يوفّر وزنًا ثانيًا. التراتب الآن بالحجم
  واللون؛ الوزن الثاني (Medium) مطلوب من مالك الخطوط وسيُستخدم فور وصوله.

**البناء:**
```
RUU_ZIG=/path/to/zig node bin/ruu.js build android examples/apkraf/main.ruu \
  --package=dev.raf.apkraf --name="APK Raf" --type=debug-apk --out=out
```
يحتاج Node 20+ و zig فقط. لا يحتاج Android SDK ولا Gradle ولا Java.

---

## English

**What it is:** APK Raf lists every app installed on the phone and pulls its APK file out to
Downloads, with search, filters, batch selection and per-app details.

**Features**
- Every installed app with name, package, size and version.
- Live search over name and package name.
- Filter all / user / system; sort by name, size or newest install.
- Multi-select, then "Extract selected": each APK is saved into Downloads as `Name-Version.apk`,
  with a per-app result (saved / failed + reason) and a progress line.
- Detail sheet: package, version name and code, size, target SDK, install date, APK path.
- Copy package name; share the APK through the system share sheet.
- Arabic RTL UI, light and dark, English switch.
- Entire UI built from the `kit` widget tree (kit, kitdraw, kitscroll, kitbutton, kittext_gpu) with
  embedded IBM Plex Sans + Amiri faces; no native widgets.

**What changed in 1.1 (the redesign pass)**
1. **Why the type looked faint.** The app laid the screen out at 360px and stretched it to 1080, so
   every thin stroke was resampled on the way up. Every metric now derives from the surface width
   and the canvas is the surface: 1:1, no upscale, no blit scaling. This is the largest single
   change to legibility.
2. **Contrast.** Muted text is `#4B5058` on white (8.9:1) and `#C7CBD4` on `#121212` (11.4:1);
   card borders and the row hairline are visible without being loud.
3. **Row anatomy.** Line 1 is the app name with one datum at the far end (the size, or the
   extraction state while a batch runs). Line 2 is the package name with the full width to itself.
   No line carries three things, so the package is no longer truncated to make room. The word for
   a system app sits inline after the package in the mixed "all" view only.
4. **Density.** Row height 68dp; app name 21dp (63px at 1080), package 15dp (45px). Eight full rows
   per screen with the header, search, chips and footer all present.
5. **Header.** Opaque block, painted over the rows, so no row shows through it and the count line
   cannot overlap the list.
6. **Scroll does not rebuild.** A scroll frame moves rectangles; the chrome is not repainted when
   only the list moves; a frame with nothing changed paints nothing (0ms).
7. A real empty state, chips as one segmented control, and a detail sheet of stat cards.

**Measured (host build, software rasteriser, no GPU)**
- Every string in the app is drawn through the kit shaper path (`kittext::collect_runs` ->
  `kitfont::draw_runs`) with the embedded faces. `gfx::draw_text` (the 8x8 bitmap path) is used
  nowhere in this app.
- Font coverage: 859 code points of UI text itemized against the embedded faces, 0 missing.
- The state datum is a phrase ("تم الحفظ" / "فشل الحفظ" / "قيد الحفظ"), not a two-letter word: a
  two-character Arabic string shaped into a single glyph inside its own box, so the label was
  lengthened and the slot given a fixed width.
- Frame cost at 1080x2400 with 719 apps: list paint 49ms, chrome paint 46ms, one scroll frame 60ms,
  rebuild + paint 108ms, first frame 134ms. At 360x800: 25ms / 14ms, rebuild 41ms, idle frame 0ms.
  Those were measured against a saved table of text widths, and that table is gone: a width is shaped
  from the face and kept in a fixed-size cache. Rebuild cost since then, on the interpreter with 400
  apps, rebuild only, at 1080x2400: an unchanged tree 140ms, a filter change 100ms - against 386ms
  and 444ms without that cache, and 93ms / 51ms on the old table. The paint figures have not been
  re-measured since the table was removed, so the frame total is unknown until `host_perf` runs
  again.
  These are host CPU numbers; on-device frame time is unmeasured.
- Every screen was rendered from the same `app.ruu` the APK runs and inspected as pixels, including
  1080x2400, dark, and the detail sheet — see `shots/`.

**Not verified**
- **There is no 1.1 APK yet.** This delivery is source plus renders; the last signed APK is 1.0.0.
- **Not run on a device or emulator**: no emulator in this build environment. Listing the phone's
  packages and writing APKs to Downloads are unproven on a real Android runtime. Both go through
  Ruu's documented bridges (`androidapi` reflection for PackageManager, `channel::save_file`).
- **No per-app icons**: a coloured monogram tile stands in. Reading another app's `Drawable` needs
  a bitmap path the bridge does not expose. The icon service being built will replace this.
- **One font weight**: only Regular is embedded and `kitfont` exposes no second weight, so
  hierarchy is size and colour. A Medium face is requested; the row hierarchy is built to take it
  at one call site when it lands.

**Build**
```
RUU_ZIG=/path/to/zig node bin/ruu.js build android examples/apkraf/main.ruu \
  --package=dev.raf.apkraf --name="APK Raf" --type=debug-apk --out=out
```
Needs Node 20+ and zig only; no Android SDK, Gradle or Java.

**Files**
- `app.ruu` - model, layout, drawing, input. No Android imports, so it renders on the host too.
- `main.ruu` - Android entry: PackageManager scan through `androidapi`, extraction through
  `channel::save_file` (with `save_document` fallback below API 29), keyboard, frame loop.
- `host_render.ruu` - renders the screens to PPM on a desktop, plus the frame-cost bench.
- `font_data.ruu`, `font_plex.ruu` - embedded Amiri (Arabic) and IBM Plex Sans (Latin) subsets.
- `icon.png` - launcher icon, 512x512.
- `ruu.json` - package, name, icon, permissions, SDK levels.
- `shots/` - host renders: 360x800 screens, and 1080x2400 list / detail / dark.

**Known limits**
- `save_file` writes to Downloads through MediaStore and needs API 29+. On Android 8-9 the app
  falls back to the system file picker, one dialog per APK.
- The package name truncates only at the row edge now, but a name longer than the line still
  ellipsizes; the full value is in the detail sheet and in Copy package.
- Search is a substring match over name and package, not fuzzy.
- The header is fixed, including the search field. Collapsing the search field on scroll would buy
  about two rows on a 2400-tall screen, and was considered and not taken: a control that slides
  away while a one-handed user is typing is a worse trade than two rows on a 700-row list.
