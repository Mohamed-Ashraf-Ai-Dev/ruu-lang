# device-probe

One APK that exercises every Android surface Ruu reaches, and prints what came back.

Install it, open it, read the screen. Each numbered line is one call and the value it returned, so a
call that answers the wrong thing is visible instead of hiding behind "PASS". A capability the phone
does not have says so in the wrapper's own words (`no_vibrator`, `no_flash`, `no_proximity`,
`camera_denied`, `channel::notify notify_denied`).

    RUU_ZIG=/path/to/zig ruu build android examples/device-probe/main.ruu --package=dev.ruu.probe --type=debug-apk

What it covers: files, `save_document`, the picker, camera open/grab/still/close, notifications, the
three permission states, last-known location, alarms, JobScheduler work, the foreground service, the
wake lock, five sensors, audio record and playback, the clipboard, battery, network state, vibration,
the torch, immersive mode, the media buttons, the biometric state, the job service, the reflection
bridge (SDK_INT and MODEL), sharing, and back handling.

Two probes wait for a person: `pick` needs a file chosen, and the share sheet needs a target. Their
lines show the timeout if nobody touches the screen, which is the honest answer.

The program is also the sweep's coverage of the `channel` surface: it imports `channel`, `android`,
`androidapi`, `sound` and `gfx`, so a change that breaks any of those calls fails to build here.
