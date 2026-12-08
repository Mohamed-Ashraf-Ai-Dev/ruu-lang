# The APK Raf proof

`apk-raf-1.0.0.apk` is the APK built for the app in this folder's parent project (package
`dev.raf.apkraf`, version 1.0.0, versionCode 1, minSdk 26, targetSdk 35), sha256
`426b2002e4981897117ea9f1ddad0db2f250d328d7a73df86370a90ff4a3973e`, recorded in
`apk-raf-1.0.0.apk.sha256`.

It is here so a CI emulator can install the exact bytes that were built and run them. The lane that
built it had no emulator, so the two things the app claims to do on a device - list the installed
packages through `PackageManager`, and write one APK into Downloads through `MediaStore` - had never
happened when it was handed over.

`tools/device-tests-raf.sh` installs this file, launches it, proves the list, taps one row and the
sheet's Extract button, and proves the file that lands in `/sdcard/Download`.

This branch exists to run that proof. It is not a change to the compiler, the wrapper or the
standard library, and it must never be merged into `main`: the APK is a build artifact, and a
3.8 MB binary in the tree is not something the repo should carry.
