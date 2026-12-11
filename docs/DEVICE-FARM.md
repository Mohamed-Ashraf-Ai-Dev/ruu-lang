# A device farm: what it would take, and what it would answer

Every frame and cold-start number this repo produces on CI comes from an Android emulator booted with
`-gpu swiftshader_indirect` (see `.github/workflows/android-startup.yml` and `android-perf.yml`). The
swap and the composite inside those numbers are software rasterisation on the host CPU. On 11 Dec the
swap stage of a cold start measured 284-1258 ms across eight app-runs on unchanged code, and a clock
inside the app moved as much between two runs as the harness total did - the floor on both instruments
is the emulator's GPU path, not the app.

A real device with a real driver is the only thing that changes that. It is not set up, and this page
records what it would take so nobody re-derives it.

## What it would answer

- the cold start from the tap to the first frame with a driver behind the surface, which is the
  number a person actually experiences;
- how much of the emulator's swap cost is SwiftShader and how much is the app's own paint path;
- whether the 502 ms run-to-run movement on the emulator (see `docs/FRAME-BUDGET.md`) survives on a
  device, which decides whether the noise floor is the instrument or the machine.

## What it needs

1. A Google Cloud project. Firebase Test Lab runs against one; there is none today.
2. The Test Lab API enabled on that project, and **billing attached** - a payment method, which is the
   user's decision and not a setup detail. Test Lab prices physical and virtual devices per
   device-hour; read the current price on Google's pricing page before quoting one, because a price
   remembered from a document is not a price.
3. A service account with the Test Lab role, its JSON stored as a repository secret. Nothing else in
   this repo holds a cloud credential.
4. A workflow step: `gcloud firebase test android run --type robo|instrumentation` with an APK and a
   device matrix (one physical arm64 phone is enough; three devices is three times the price).

## What it does not need

- a build in the user's hands. That is the point of a farm, and it is why this is the route recorded
  here: he has said he is not testing builds any more.
- a new measurement in the app. The runtime already prints `startup app first frame ms=<n>` from the
  first instruction of `main` to the first frame the surface presented, and `startup app no frame`
  when nothing presented; the farm run would read the same lines out of logcat.

## What to watch in the first run

- The number is only comparable with another farm run on the same device model. A device matrix of
  three phones is three instruments.
- A farm run still has its own boot and dispatch jitter; the first thing to do with the output is a
  second run of the same APK on the same device, for the same reason `docs/FRAME-BUDGET.md` asks for
  an A/B inside one run: two runs of unchanged code are the only way to know what a difference means.
