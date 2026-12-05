# android: platform services for `ruu build android`

`import android;` (compiler/stdruu/android.ruu) gives an Android app HTTPS GET and POST, a tone, the accelerometer and the
system keyboard. It is plain Ruu over a file bridge: the wrapper activity (MainActivity.java) polls request files in
the app directory ($GFX_DIR) every 150 ms and answers with response files. No new compiler natives.

| call | bridge files | notes |
| --- | --- | --- |
| `http_get(url) -> Result<string>` | http_req.txt, http_resp.txt | HttpsURLConnection; TLS and certificates by Android; 2xx gives the full body; needs `--permission=android.permission.INTERNET`; cleartext http is refused by Android policy (use `net::` with `--net-allow`) |
| `http_post(url, content_type, body) -> Result<string>` | http_req.txt, http_resp.txt | POST with a verbatim UTF-8 body (spaces are stripped from the content type); same reply rules as http_get |
| `play_tone(hz, ms) -> Result<bool>` | snd_req.txt, snd_resp.txt | AudioTrack, 22.05 kHz mono; Ok means the playback head reached the end |
| `accel() -> Result<Accel>` | accel.txt | x, y, z in 1/1000 m/s2 and an event count, about 10 updates per second from onResume |
| `keyboard_show/hide/clear`, `keyboard_text`, `keyboard_done` | kbd_req.txt, kbd_text.txt | hidden EditText, system IME, Done key sets `keyboard_done` |
| `sleep_ms(ms)` | none | the module owns the `ruu_gfx_sleep` extern |

Also in this change: `ruu build android --net-allow=host[,host]` and `--link=<lib.a|obj.o>` (repeatable).

A build that enables `net::` with `--net-allow` and does not also pass
`--permission=android.permission.INTERNET` is refused by name: without that permission every
socket call fails on the phone with EACCES, after a build that otherwise looked fine. The same
rule applies to a project file, through its `permissions` list. `net::` on Android is compiled
and linked here and host-verified. On a device, the project owner confirmed http and https each
returning a 577-byte reply on a realme RMX5070, Android 16 (API 36); wss and the `tcp_*`/`ws_*`
sockets have no device result yet.

Device-confirmed so far (same phone, same API level, reported by the project owner, not run by the
build tools): networking as above, the text-input widget, the three-button menu and SQLite. The
emulator (API 30) and the host cover the rest; each claim in these docs says which level it has.

A `ruu.json` that sits beside the entry file is read by `ruu build android main.ruu` exactly as a
zip project's is (package, name, icon, permissions, version, orientation, SDK levels, signing); a
command-line flag overrides it, and an invalid file is an error. `modules` and `dependencies` are
read by the compiler.

Errors: `android::no_dir`, `android::no_wrapper`, `android::net`, `android::status`, `android::audio`,
`android::unavailable`, `android::bad_arg`, `android::protocol`, `android::io`.

Verified on host against tests/android_platform/fake_wrapper.js (Ruu side of the protocol, including POST and a 20 KB body).
The Java side compiles against android-35 and the dex re-parses with D8. The wrapper itself has
run on a device: the kit-demo and GPU builds open and draw on a phone (device-confirmed
2026-12-03), which is what showed the package-rename defect below.

## channel: the wrapper's platform services

`import channel;` (compiler/stdruu/channel.ruu) is the typed bridge to the wrapper activity. It uses
the same file protocol as `android` above (`chan_req.txt` / `chan_resp.txt`, async events in
`chan_evt.txt` read by `poll()`), and every call fails with a named error rather than doing nothing.
One line per call:

| call | what it does | errors |
| --- | --- | --- |
| `ping(payload)` | round trip through the wrapper | `channel::no_wrapper` |
| `gps()` | last known fix: `"<lat_e6> <lon_e6> <acc_m> <age_ms>"` | `channel::gps unavailable` |
| `notify(title, body)` | posts a notification | `channel::notify notify_denied` when POST_NOTIFICATIONS is refused |
| `share(text)` | system share sheet with text | `channel::no_wrapper` |
| `pick(mime)` | system file picker; the uri arrives via `poll()` as `pick <uri>` | `channel::no_wrapper` |
| `clipboard_set(text)` / `clipboard_get()` | system clipboard | `channel::clipget empty` |
| `perm_granted(name)` / `perm_request(name)` | runtime permission state and request; names `camera`, `mic`, `notify`, `location`, `files`, `alarm` | `channel::permcheck` |
| `alarm_set(at_ms, id, title, body) -> Result<string>` | schedules an alarm; `Ok("exact")` or `Ok("inexact")` says what the platform will do | `channel::bad_arg`, `channel::alarm <reason>` |
| `alarm_cancel(id) -> Result<bool>` | cancels one; `false` when the id was unknown | `channel::bad_arg` |
| `alarm_list() -> Result<Vec<Alarm>>` | what is stored right now, each with `id`, `at_ms`, `future` | - |
| `alarm_selftest(mode) -> Result<string>` | runs the fire path with paths switched off (`normal`, `denied`, `deaf`) and reports `posted/fullscreen/started/sound` | `channel::bad_arg` |
| `wake_acquire(ms)` / `wake_release()` / `wake_state()` | partial wake lock, always timed; `"held"` or `"free"` | `channel::bad_arg` |
| `vibrate(ms)` / `vibrate_pattern(p, repeat)` / `vibrate_stop()` | vibration | `channel::vibrate no_vibrator` |
| `fsvc_start(title, body)` / `fsvc_stop()` / `fsvc_state()` | foreground service, so work keeps running off-screen; `"running"` or `"stopped"` | `channel::fsvc <reason>` |
| `toast(text)` | short on-screen message | `channel::toast empty_text` |
| `battery() -> Result<Battery>` | `level` (percent, -1 unknown), `charging`, `plugged` | `channel::battery no_battery` |
| `net() -> Result<Net>` | `connected`, `kind` (`wifi`/`cell`/`ethernet`/`none`), `metered` | `channel::net no_net_service` |
| `open_url(url)` / `open_app(pkg)` | opens a link or another app | `channel::open no_handler` |
| `camera_capture(path)` | asks the camera app for one photo; the outcome arrives via `poll()` as `cam <path> <bytes>`, `cam canceled` or `cam failed <reason>` | `channel::camcap no_camera_app`, `needs_api29` |
| `save_file(path, name, mime)` | copies a file into the gallery (`image/*`) or Downloads and returns its `content://` uri | `channel::save no_file`, `needs_api29` |
| `share_file(path, name, mime)` | saves it, then shares that uri (the app's own file never leaves its directory) | same as `save_file` |
| `record_start(path, max_ms)` / `record_stop()` | AAC `.m4a` recording; stop returns the byte count | `channel::rec perm_denied`, `busy`, `not_recording` |

Cost of one call, measured. The client writes `chan_req.txt`, then polls `chan_resp.txt` every
3 ms, looking once before its first sleep, and gives up when the caller's wait runs out (a wedged
wrapper returns instead of hanging). With a stand-in responder that answers in 2 ms, one `ping`
costs 3-6 ms; before this change the poll slept 100 ms before its first look, so every call on
every service cost 100 ms whether the wrapper had already answered or not
(`tests/channel_poll.test.js` holds both numbers, and the stand-in responder lives in
`tests/fixtures/chan_responder.mjs`). The floor is gone, but a call is still a file round trip:
do not call one per frame - ask a few times a second and keep the last answer.
The cost this removed was found in a game bench that asked for the sound position once per frame;
the 100 ms was measured on the host with the stand-in responder above, and the raw frame delta on a
phone after the change is unconfirmed until someone runs it there. Do not read the fix as a
verified frame rate.

Permissions follow usage. `build_android.js` scans the program's own sources for these names and
declares only what they need, so an app that never sets an alarm ships without an alarm permission:

| call | added to the manifest |
| --- | --- |
| `notify`, `alarm_set` | `POST_NOTIFICATIONS` |
| `alarm_set` | `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `RECEIVE_BOOT_COMPLETED`, and the `AlarmReceiver` and `BootReceiver` components |
| `gps` | `ACCESS_FINE_LOCATION` |
| `wake_acquire` | `WAKE_LOCK` |
| `vibrate`, `vibrate_pattern` | `VIBRATE` |
| `fsvc_start` | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, and the `WorkService` component |
| `net` | `ACCESS_NETWORK_STATE` |
| `record_start` | `RECORD_AUDIO` |
| `toast`, `battery`, `open_url`, `open_app`, `save_file`, `share_file`, `camera_capture` | nothing |

The scan is lexical and cannot see a raw `channel::call("alarm", ...)`; an app that does that must
pass `--permission=` itself. A release APK is never debuggable and a debug APK always is, decided
by the build type (`tests/apk_debuggable.test.js`).

Level of proof: the Ruu side and the Java side compile, the manifest each build produces is read
back and asserted (`tests/alarm_wrapper.test.js`), and the wrapper dex is rebuilt from source. The
runtime behaviour of every call above is covered by `tools/alarm-run.sh`, which drives the demo in
`tests/alarm/alarmdemo.ruu` on a device or emulator; it also covers the fallbacks that are easy to
claim and never exercise (a refused notification, a refused background activity start, the
ringtone last resort) and the reboot re-arm. That script has not been run on any Android runtime
yet: treat every one of these calls as host-verified only until it is, and say which runtime it
ran on when it is.

## The wrapper keeps its own package

`classes.dex` is the prebuilt wrapper, used verbatim: its classes stay in `dev.ruu.app0`, the
manifest names the activity as `dev.ruu.app0.MainActivity`, and `libprogram.so` exports
`Java_dev_ruu_app0_Program_run`. `--package` sets the app's install identity, label and data
directory and nothing else, so any valid Java package name works and no dex byte depends on it.
(An earlier build rewrote the wrapper's string table to move its classes into the app's package
and appended the rewritten `string_data` items after `map_list`, which the dex format forbids;
apps whose package name was not the same length as the placeholder died on the phone with a
ClassNotFoundException before their first line ran. `tests/android_dex.test.js` holds the line:
the dex in an APK must equal the wrapper template byte for byte.)

## The surface, the system bars and coordinates

With targetSdk 35, Android 15 and later draw the window edge to edge: the system no longer insets the
content. The wrapper therefore applies the status-bar, navigation-bar and cutout insets to its root
view as padding, so the surface is the content area, drawing and touch share one origin, and a program
never subtracts anything. `import screen;` reads the numbers (`screen::area()`, `screen::insets()`,
`screen::full_bleed()`, from `files/screen.txt`). `ruu build android ... --full-bleed` asks for the whole
window instead: no padding, `screen::insets()` reports what to keep clear. The wrapper logs the insets
and, for the first twelve touches, the raw and local touch coordinates and the surface origin to
`files/crashlog.txt` and the `ruu` logcat tag (the wrapper's own log; `steps.txt` is the native runtime's and exists only once the program runs).

## Starting a stage without a tap

A normal `ruu build android` opens straight into the program: there is no gate and nothing to tap.
The report gate below is the test harness, built in only with `--report-gate` (it adds an
`assets/ruu_gate` marker the wrapper looks for), and it also shows when the library fails to load,
since the report is then the only place the reason can be read. In a `--report-gate` build the
launch screen is the report gate: the previous run's log, and three buttons that load the
library only, create the surface only, or run the program. The report fills the screen and grows
with the log, so the buttons sit at a height that changes from run to run, and a script that taps
them by y coordinate is guessing. A CI run that guessed wrong tapped the report's text, left the
gate up, and uploaded three identical menu screenshots with nothing in the log about the program
having been asked to start.

The stage can be chosen at launch instead:

    adb shell am start -n <pkg>/dev.ruu.app0.MainActivity --es ruu_mode program

`ruu_mode` takes `program`, `surface` or `library`; `--ez autorun true` is the short form for
`program`. With it the wrapper skips the gate and calls the same code the button would, and writes
`autorun <mode>` to both `files/crashlog.txt` and the `ruu` logcat tag, so a script can wait for that line
instead of sleeping. With no extra, or an unknown value, a `--report-gate` build shows its gate and keeps its
buttons, and a normal build starts the program.

`tools/emu.sh` is the driver the emulator workflow runs. It starts each of the three stages with
that extra, waits for the marker, and falls back to `tap_label` only if the marker never appears,
logging that the extra was ignored (an older APK, or a build without this change).

## Presenting a CPU canvas to the surface

A program that draws into a software canvas (`ruu_gfx_fb_init`) has three calls:

    ruu_gfx_ready()                     // bring EGL up (also done lazily by blit and swap)
    ruu_gfx_blit_rect(x, y, w, h)       // draw the canvas into a rect on the surface
    ruu_gfx_swap()                      // present

`ruu_gfx_blit_rect` is a NEAREST-sampled scaled blit, so an integer upscale is pixel-exact and a
360x640 logical screen fills a 1080x2400 phone as 1080x1920 with the theme background above and
below (aspect is preserved; a non-integer factor repeats or drops single rows, which is why
kit-demo picks an integer k). `ruu_gfx_blit(x, y)` is the 1:1 case and is what a canvas the size
of the surface uses.

Neither blit nor swap needs `ruu_gfx_ready()` first: both bring EGL up themselves. That matters
because the first version only did it in `ruu_gfx_ready`, so a program that drew with
blit/swap alone (kit-demo) ran, reported frames, presented nothing and showed a black screen.
On the host the same program looked perfect, because the shim's blit has no surface to bring up.
The first swap logs `gfx: first swap ok=<0|1> glerr=<n>` and, before it, `gfx first frame:
<w>x<h> px4x4 nonblack=<n> sum=<s>` read back from the framebuffer, so a black screen can be
told apart from a failed bring-up without another rebuild.

A program that draws with GL (not a blitted canvas) has to repaint when the wrapper hands it a
new surface: a resize or an inset change calls `nativeSurface` again, which destroys the EGL
surface and leaves the new window empty. `ruu_gfx_ready()` cannot tell you that happened, because
ready() brings the surface up itself, so a poll of it always answers 1 and the "it was down" edge
never occurs (that is exactly how the GPU demo ended up showing a stale frame after a recreate).
Compare `ruu_gfx_surface_gen()` instead: it counts surface changes, so a repaint loop keeps the
value from the last frame it drew and redraws when a later poll sees a different one.

The contract in one line: the generation moves when the framebuffer comes up or changes size, and
a present does not move it. A present must not move it, or an app that polls the generation to
decide whether to repaint would repaint on every frame and never stop. `tests/gfx_surface_gen.test.js`
pins the contract on the host, and `fb/shim_env.c` implements it the same way.

## Verifying a debug APK before you hand it to anyone

Debug APKs from this toolchain carry only the APK Signature Scheme v2 block (no v1 META-INF
files, no v3), which is enough at minSdk 24. A malformed v2 block makes Android report the
package as invalid ("الحزمة غير صالحة") and say nothing else, so verify before sending:

    tools/apk-verify.sh out/dev.ruu.gpu-debug.apk

That script runs Google's apksig through uber-apk-signer, not our own signer's code. A verifier
written by the same author as the signer can repeat the signer's mistake; ours did exactly that
once. It prints `signature verified [v2]` and `zipalign verified` on a good build, and names the
fault (for example `Malformed APK Signature Scheme v2 digest record #1`) on a bad one.

Format notes, since they are easy to get wrong: the signed data is a length-prefixed sequence of
length-prefixed digest records, each record being a uint32 signature algorithm id (0x0103 for
RSASSA-PKCS1-v1_5 with SHA-256) followed by a length-prefixed digest. The sequence and every
record inside it carry their own length prefix. The signature is over the signed-data contents
(without the outer prefix), the digest covers the zip entries, the central directory, and the
end-of-central-directory record with its central-directory offset pointing at the signing block.

## Rebuilding the wrapper (the dex in the tree is the wrapper)

The Java wrapper in `compiler/backend/apk/wrapper/dev/ruu/app0/` is not compiled at APK build
time. `compiler/backend/apk/wrapper/classes.dex` is a checked-in build artifact, and the APK
builder copies it into every APK byte for byte. A Java change without a rebuild ships nothing,
and the APK looks exactly like the old one: that is how a menu with no autorun branch reached the
emulator while the source in the tree did have it.

    ANDROID_HOME=/path/to/sdk bash tools/build-wrapper.sh

The script finds `android.jar` and `d8` under the SDK, compiles the wrapper with `javac` (or
`RUU_ECJ=/path/ecj.jar`), runs `d8 --release --min-api 24`, writes the dex, prints its sha256 and
fails unless the dex contains `ruu_mode`, `autorun.txt` and `intent action=`. `RUU_DEX_OUT=path`
writes the dex somewhere else, which is how the test compares a fresh build with the committed
one without touching the tree.

`tests/apk_wrapper_dex.test.js` is the line that keeps the two together: it greps the shipped dex
for the strings the wrapper needs, and when a Java compiler and d8 are present it rebuilds and
compares the bytes, failing with "the wrapper source and the shipped dex disagree" when they do
not match. Run it after every Java edit.
