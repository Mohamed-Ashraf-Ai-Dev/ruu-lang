# Branch sweep, 30 December 2026

Every branch on origin with no open PR was audited. 663 had none; 153 were fully contained in main and 152 were deleted (one, `preserve/passthru-2838f9017`, was kept by name). 510 carried at least one commit not on main, and 365 of those carried a commit whose subject appears nowhere on main touching a file that still exists.

## The instrument

`git cherry` says "carries" for all of them and is too weak to act on: a change that landed in modified form never matches a patch-id. The decisive test is to copy **the branch's own added test file** onto a clean archive of main and run it there.

- **FAILS on main** = the fix is missing. A work item, not a wish.
- **PASSES on main** = the work landed under another name. Nothing to do.
- **NO OUTPUT, or a failure that needs a device, the Android SDK or a JVM** = INCONCLUSIVE. The difference is whether the failure is an assertion about the tree or an error about the box. An inconclusive is never counted as real.

**A branch's name is not its class.** Three branches named `proof/*` and one named `lane/*` turned out to be landed; one named `superseded/` was carrying a live correctness bug.

## The population

Of the 157 oldest single-fix branches (`ahead <= 5`, not in the rescue/recover/preserve family): **77 add a test file** and the instrument speaks for those; **80 do not**, and for those the answer has to be a classification rather than a measurement.

## Judged so far: 18

| branch | date | verdict | test | what it says |
| --- | --- | --- | --- | --- |
| `docs-contract` | 2026-12-05 | **REAL** | `tests/version.test.js` | 0 pass 5 fail - expected ruu 1.1.0+fc85a6b8[-dirty], got ruu 1.1.0 (build 1.1.0-6166d468) |
| `stdruu-promotion` | 2026-12-05 | **(not judged)** | `-` |  |
| `ci/full-matrix` | 2026-12-06 | **(not judged)** | `-` |  |
| `ci/shard-1` | 2026-12-06 | **INCONCLUSIVE** | `tests/shard_cli.test.js` | no output on main - needs a fixture or helper from its own branch |
| `ci/std-wait-1` | 2026-12-06 | **INCONCLUSIVE** | `tests/rununtil.test.js` | no output on main - needs a fixture or helper from its own branch |
| `docs/release-notes-1.0.0` | 2026-12-06 | **(not judged)** | `-` |  |
| `fix/android-image-stb-order` | 2026-12-06 | **(not judged)** | `-` |  |
| `fix/js-worker-print` | 2026-12-06 | **REAL** | `tests/worker_print.test.js` | 0 pass 1 fail - "js: a line printed inside a worker reaches stdout, in order" |
| `fix/js-worker-print-v2` | 2026-12-06 | **REAL** | `tests/worker_print.test.js` | 0 pass 1 fail - the same fix on a second branch (duplicate pair) |
| `fix/keystore-notice` | 2026-12-06 | **(not judged)** | `-` |  |
| `fix/testing-notes-sweep-traps` | 2026-12-06 | **(not judged)** | `-` |  |
| `negctl/arabic-broken-position` | 2026-12-06 | **(not judged)** | `-` |  |
| `negctl2/gate-before-tests` | 2026-12-06 | **(not judged)** | `-` |  |
| `negctl3/gate-fix-real-path` | 2026-12-06 | **(not judged)** | `-` |  |
| `harness/shot-waits-for-its-stage` | 2026-12-07 | **(not judged)** | `-` |  |
| `lane/bearssl-android-replay` | 2026-12-07 | **INCONCLUSIVE** | `tests/android_tls.test.js` | 1 pass 3 fail - wants the Android SDK and per-ABI archives; cannot separate fix-absent from toolchain-absent here |
| `perf/startup-floor` | 2026-12-07 | **(not judged)** | `-` |  |
| `release/1.0.0-hygiene` | 2026-12-07 | **(not judged)** | `-` |  |

Standing: **7 REAL, 4 LANDED, 6 INCONCLUSIVE, 1 not counted.**

## The 77 with a test, in date order

| branch | date | test | verdict |
| --- | --- | --- | --- |
| `docs-contract` | 2026-12-05 | `tests/version.test.js` | REAL |
| `stdruu-promotion` | 2026-12-05 | `-` | (not yet judged) |
| `ci/full-matrix` | 2026-12-06 | `-` | (not yet judged) |
| `ci/shard-1` | 2026-12-06 | `tests/shard_cli.test.js` | INCONCLUSIVE |
| `ci/std-wait-1` | 2026-12-06 | `tests/rununtil.test.js` | INCONCLUSIVE |
| `docs/release-notes-1.0.0` | 2026-12-06 | `-` | (not yet judged) |
| `fix/android-image-stb-order` | 2026-12-06 | `-` | (not yet judged) |
| `fix/js-worker-print` | 2026-12-06 | `tests/worker_print.test.js` | REAL |
| `fix/js-worker-print-v2` | 2026-12-06 | `tests/worker_print.test.js` | REAL |
| `fix/keystore-notice` | 2026-12-06 | `-` | (not yet judged) |
| `fix/testing-notes-sweep-traps` | 2026-12-06 | `-` | (not yet judged) |
| `negctl/arabic-broken-position` | 2026-12-06 | `-` | (not yet judged) |
| `negctl2/gate-before-tests` | 2026-12-06 | `-` | (not yet judged) |
| `negctl3/gate-fix-real-path` | 2026-12-06 | `-` | (not yet judged) |
| `harness/shot-waits-for-its-stage` | 2026-12-07 | `-` | (not yet judged) |
| `lane/bearssl-android-replay` | 2026-12-07 | `tests/android_tls.test.js` | INCONCLUSIVE |
| `perf/startup-floor` | 2026-12-07 | `-` | (not yet judged) |
| `release/1.0.0-hygiene` | 2026-12-07 | `-` | (not yet judged) |
| `test-only/device-gate-hermetic` | 2026-12-07 | `-` | (not yet judged) |
| `apkraf/gates` | 2026-12-08 | `-` | (not yet judged) |
| `ci/backend-guard-job` | 2026-12-08 | `-` | (not yet judged) |
| `ci/shard-rest-lane` | 2026-12-08 | `-` | (not yet judged) |
| `proof/app-icon` | 2026-12-08 | `tests/app_icon_channel.test.js` | LANDED |
| `proof/raf-apk` | 2026-12-08 | `tests/device_tests_raf.test.js` | INCONCLUSIVE |
| `prove/camera-loop-leak` | 2026-12-08 | `-` | (not yet judged) |
| `test/shape-split-zig-message` | 2026-12-08 | `-` | (not yet judged) |
| `wip/font-coverage` | 2026-12-08 | `-` | (not yet judged) |
| `ci/actionlint-workflow-files` | 2026-12-09 | `-` | (not yet judged) |
| `ci/lane-failures-with-assertions` | 2026-12-09 | `tests/tap_failures.test.js` | REAL |
| `ci/lane-names-without-a-count` | 2026-12-09 | `-` | (not yet judged) |
| `ci/merge-group-trigger` | 2026-12-09 | `-` | (not yet judged) |
| `fix/ayah-reference-full-face` | 2026-12-09 | `tests/arabic_ayah.test.js` | LANDED |
| `fix/chain-pos-format-2` | 2026-12-09 | `-` | (not yet judged) |
| `fix/device-camera-loop-pipefail` | 2026-12-09 | `-` | (not yet judged) |
| `fix/full-arabic-face` | 2026-12-09 | `-` | (not yet judged) |
| `fix/js-move-capture-const` | 2026-12-09 | `tests/js_move_capture.test.js` | REAL |
| `fix/no-shot-settle` | 2026-12-09 | `tests/device_no_shot.test.js` | INCONCLUSIVE |
| `perf/physics-island-pairs` | 2026-12-09 | `-` | (not yet judged) |
| `superseded/face-identity-fnv` | 2026-12-09 | `tests/face_identity.test.js` | REAL |
| `test/browser-teardown-group` | 2026-12-09 | `tests/browser_group.test.js` | LANDED |
| `test/canvas-api-check-asserts-completeness` | 2026-12-09 | `-` | (not yet judged) |
| `test/canvas-host-exact-count` | 2026-12-09 | `-` | (not yet judged) |
| `ci/empty-file-gate` | 2026-12-10 | `tests/empty_file_gate.test.js` | REAL |
| `proof/leak-gate-edge-control` | 2026-12-10 | `-` | (not yet judged) |
| `fix/ayah-chainctx` | 2026-12-11 | `tests/arabic_ayah.test.js` | LANDED |
| `fix/leak-counter` | 2026-12-11 | `tests/leak_counter_threaded.test.js` | INCONCLUSIVE |
| `fix/std-refusal-lie` | 2026-12-11 | `tests/std_refusal_text.test.js` | (not yet judged) |
| `group-a-leak-fixtures` | 2026-12-11 | `tests/block_tail_return.test.js` | (not yet judged) |
| `test/leak-rows-ownership-27b263e6` | 2026-12-11 | `-` | (not yet judged) |
| `ci/leak-suites-in-smoke` | 2026-12-12 | `-` | (not yet judged) |
| `fix/rtl-memo-content-key` | 2026-12-12 | `tests/memo_key.test.js` | (not yet judged) |
| `fix/std-differential-red` | 2026-12-12 | `-` | (not yet judged) |
| `std-map` | 2026-12-12 | `tests/leak_map_values.test.js` | (not yet judged) |
| `apps/dictionary` | 2026-12-13 | `tests/android_asset.test.js` | (not yet judged) |
| `ci/device-unproven-ledger` | 2026-12-13 | `-` | (not yet judged) |
| `ci/four-test-lanes` | 2026-12-13 | `-` | (not yet judged) |
| `gate/leak-lists-derive` | 2026-12-13 | `-` | (not yet judged) |
| `pending/std-map-4e582b18` | 2026-12-13 | `tests/leak_map_values.test.js` | (not yet judged) |
| `pending/std-refusals-05fc3172` | 2026-12-13 | `tests/std_backend_refusals.test.js` | (not yet judged) |
| `android-keyboard-chain` | 2026-12-14 | `tests/ime_inset.test.js` | (not yet judged) |
| `fix/string-param-value-reads` | 2026-12-14 | `-` | (not yet judged) |
| `fix/stringarg-row-real` | 2026-12-14 | `-` | (not yet judged) |
| `pending/gfx-present-filter-a9cb6f1` | 2026-12-14 | `tests/gfx_present_filter.test.js` | (not yet judged) |
| `pending/js-primitive-trait-object-f907e8ae` | 2026-12-14 | `-` | (not yet judged) |
| `pending/std-refusals-8e33d9ad` | 2026-12-14 | `tests/std_refusal_text.test.js` | (not yet judged) |
| `pending/test-fixture-rule-5139f466` | 2026-12-14 | `-` | (not yet judged) |
| `pending/wasm-read-gate-ebd54dc1` | 2026-12-14 | `-` | (not yet judged) |
| `pr280` | 2026-12-14 | `tests/device_no_shot_settle.test.js` | (not yet judged) |
| `android-keyboard-chain-recut` | 2026-12-15 | `tests/ime_inset.test.js` | (not yet judged) |
| `feat/agent-tool-schema-9787` | 2026-12-15 | `tests/agent_tool.test.js` | (not yet judged) |
| `feat/img-encoder-on-ffi301` | 2026-12-15 | `tests/img_encode.test.js` | (not yet judged) |
| `feat/reflect-field-types-9787` | 2026-12-15 | `tests/reflect_field_types.test.js` | (not yet judged) |
| `fix/leak-value-oracle` | 2026-12-15 | `-` | (not yet judged) |
| `ci/canary-dispatch-jq` | 2026-12-16 | `-` | (not yet judged) |
| `ci/nightly-verdict` | 2026-12-16 | `tests/nightly_verdict.test.js` | (not yet judged) |
| `ci/perf-counters` | 2026-12-16 | `-` | (not yet judged) |
| `draw/downscale-area` | 2026-12-16 | `tests/downscale_area.test.js` | (not yet judged) |
| `fix/face-identity-table-dir` | 2026-12-16 | `tests/face_identity.test.js` | (not yet judged) |
| `gfx/span-bind-cache` | 2026-12-16 | `tests/downscale_area.test.js` | (not yet judged) |
| `net/ws-bounds` | 2026-12-16 | `tests/net_ws_bounds.test.js` | (not yet judged) |
| `ci/gate-reads-every-lane` | 2026-12-17 | `-` | (not yet judged) |
| `fix/enum-field-owner` | 2026-12-17 | `tests/enum_payload_drop.test.js` | (not yet judged) |
| `fix/enum-payload-drop` | 2026-12-17 | `tests/enum_payload_drop.test.js` | (not yet judged) |
| `scratch/durability/leak-three-repros` | 2026-12-17 | `-` | (not yet judged) |
| `bench/ruu-vs-c-llvm2` | 2026-12-18 | `tests/bench_vs_c_ratio.test.js` | (not yet judged) |
| `ci/aggregate-refuses-a-verdict` | 2026-12-18 | `tests/test_lanes_verdict.test.js` | (not yet judged) |
| `ci/device-concurrency-and-zig-cache` | 2026-12-18 | `-` | (not yet judged) |
| `docs/wasm-memory-bar` | 2026-12-18 | `-` | (not yet judged) |
| `fix/one-browser-launcher` | 2026-12-18 | `-` | (not yet judged) |
| `gfx/present-filter` | 2026-12-18 | `tests/gfx_present_filter.test.js` | (not yet judged) |
| `gfx/wasm-surface-table` | 2026-12-18 | `tests/gfx_fb_two_canvases.test.js` | (not yet judged) |
| `probe/startup-total-vs-cold` | 2026-12-18 | `-` | (not yet judged) |
| `scratch/gate-slope` | 2026-12-18 | `tests/leak_size_invariance.test.js` | (not yet judged) |
| `test/emu-stage-red-after` | 2026-12-20 | `-` | (not yet judged) |
| `ci/example-targets-split` | 2026-12-21 | `tests/gfx_canvas_surface_route.test.js` | (not yet judged) |
| `fix/alarm-boot-keyguard` | 2026-12-21 | `-` | (not yet judged) |
| `fix/leak-counter-contract` | 2026-12-21 | `tests/leak_counter_contract.test.js` | (not yet judged) |
| `scratch/ownedfields-callers` | 2026-12-21 | `-` | (not yet judged) |
| `test/leak-vec-rows` | 2026-12-21 | `-` | (not yet judged) |
| `fix/tuple-string-element-free-2` | 2026-12-22 | `tests/tuple_string_element_free.test.js` | (not yet judged) |
| `js/const-assign-check` | 2026-12-22 | `tests/js_const_assign.test.js` | (not yet judged) |
| `js/const-assign-check-recut` | 2026-12-22 | `tests/js_const_assign.test.js` | (not yet judged) |
| `leak/result-ok-payload` | 2026-12-23 | `-` | (not yet judged) |
| `capproofs` | 2026-12-25 | `tests/leak_cap_mutation.test.js` | (not yet judged) |
| `ease-lane/error-advice-2` | 2026-12-25 | `-` | (not yet judged) |
| `ease-lane/match-hints` | 2026-12-25 | `-` | (not yet judged) |
| `ease-lane/result-hints` | 2026-12-25 | `-` | (not yet judged) |
| `feat/std-map-generic` | 2026-12-25 | `tests/example_map_report.test.js` | (not yet judged) |
| `fix/ebackend-position` | 2026-12-25 | `-` | (not yet judged) |
| `fix/notify-state-below-33` | 2026-12-25 | `tests/device_tests_notify_perm.test.js` | (not yet judged) |
| `fxedge` | 2026-12-25 | `-` | (not yet judged) |
| `indep/backend-refusal` | 2026-12-25 | `tests/indep_backends.test.js` | (not yet judged) |
| `leak/vec-slot-and-map-row` | 2026-12-25 | `tests/slot_write_door.test.js` | (not yet judged) |
| `overlap-check` | 2026-12-25 | `tests/slot_write_door.test.js` | (not yet judged) |
| `savepin-rebased` | 2026-12-25 | `-` | (not yet judged) |
| `t597` | 2026-12-25 | `tests/interpreter_err_site_is_not_a_field.test.js` | (not yet judged) |
| `t597b` | 2026-12-25 | `tests/interpreter_err_site_is_not_a_field.test.js` | (not yet judged) |
| `tcs` | 2026-12-25 | `tests/native_scratch_free.test.js` | (not yet judged) |
| `tcsb` | 2026-12-25 | `tests/native_scratch_free.test.js` | (not yet judged) |
| `test/param-drop-count` | 2026-12-25 | `-` | (not yet judged) |
| `try/597` | 2026-12-25 | `tests/interpreter_err_site_is_not_a_field.test.js` | (not yet judged) |
| `try/cseries-first` | 2026-12-25 | `tests/native_scratch_free.test.js` | (not yet judged) |
| `channel-poll-pilot` | 2026-12-26 | `-` | (not yet judged) |
| `cr` | 2026-12-26 | `tests/indep_check_refused.test.js` | (not yet judged) |
| `depth-series-3` | 2026-12-26 | `tests/agent_tool_cycle.test.js` | (not yet judged) |
| `feat/android-llm-runs` | 2026-12-26 | `-` | (not yet judged) |
| `feat/depth-reflection` | 2026-12-26 | `tests/agent_tool_cycle.test.js` | (not yet judged) |
| `feat/move-closure-handles` | 2026-12-26 | `tests/closure_handle_capture.test.js` | (not yet judged) |
| `fix/absence-is-not-a-permission` | 2026-12-26 | `-` | (not yet judged) |
| `fix/ancestry-check` | 2026-12-26 | `tests/ancestry_check.test.js` | (not yet judged) |
| `fix/biokey-device-row` | 2026-12-26 | `tests/device_tests_biokey.test.js` | (not yet judged) |
| `fix/ci-identity-and-verdict` | 2026-12-26 | `tests/identity_check.test.js` | (not yet judged) |
| `fix/device-evidence-dir` | 2026-12-26 | `tests/device_scripts_evidence_dir.test.js` | (not yet judged) |
| `fix/device-verdict-claim` | 2026-12-26 | `-` | (not yet judged) |
| `fix/fs-read-text-nul-first` | 2026-12-26 | `-` | (not yet judged) |
| `fix/indep-check-refused` | 2026-12-26 | `tests/indep_check_refused.test.js` | (not yet judged) |
| `fix/literal-adopts-branch-type` | 2026-12-26 | `tests/branch_literal_type.test.js` | (not yet judged) |
| `fix/loc-age-and-arabic-capture` | 2026-12-26 | `-` | (not yet judged) |
| `fix/map-cost-pin` | 2026-12-26 | `-` | (not yet judged) |
| `fix/native-fresh-tables` | 2026-12-26 | `tests/fresh_tables_derived.test.js` | (not yet judged) |
| `fix/physics-velocity-cap` | 2026-12-26 | `-` | (not yet judged) |
| `fix/surface-context-five` | 2026-12-26 | `tests/emu_shoot.test.js` | (not yet judged) |
| `fix/test-path-check` | 2026-12-26 | `tests/test_path_check.test.js` | (not yet judged) |
| `fs-nul` | 2026-12-26 | `-` | (not yet judged) |
| `kbd-backup` | 2026-12-26 | `tests/kbd_plaintext_backup.test.js` | (not yet judged) |
| `leak/module-vec-string-c` | 2026-12-26 | `-` | (not yet judged) |
| `arabic-recut-v2` | 2026-12-27 | `-` | (not yet judged) |
| `arabic-recut-verify` | 2026-12-27 | `-` | (not yet judged) |
| `arabic/recut-v3` | 2026-12-27 | `-` | (not yet judged) |
| `fix/arm64-on-linux-arm` | 2026-12-27 | `-` | (not yet judged) |
| `fix/canvas-units-recut` | 2026-12-27 | `-` | (not yet judged) |
| `fix/d4-row-reanchor` | 2026-12-27 | `-` | (not yet judged) |
| `fix/lane-silence-cancellations` | 2026-12-27 | `-` | (not yet judged) |
| `fix/masrofy-canary-poll` | 2026-12-27 | `-` | (not yet judged) |
| `fix/png-ok-solid-frame` | 2026-12-27 | `tests/png_ok_solid.test.js` | (not yet judged) |
| `fix/test-runner-skip-counts` | 2026-12-27 | `-` | (not yet judged) |
| `fix/workflow-event-truth` | 2026-12-27 | `tests/workflow_event_truth.test.js` | (not yet judged) |

## The 80 with no test file

For each: first ask whether its patch-id is on main at all (mechanical, no judgement), then classify what remains as an experiment, a ci change, or unclear - with the line from the diff that makes it one. "Experiment" is the answer that makes a branch stop being looked at, so it is written with its evidence or not written.


## Branches pushed for durability, not for landing

Some of what this sweep found is work that was finished and verified and then existed only as a bundle in someone's downloads folder. That is one lost disk away from being nothing, so it is on origin even though it is not queued to land. **These branches are pushed for durability. Do not read their existence as a landing in progress.**

| branch | what it is | state |
| --- | --- | --- |
| `fix/js-move-capture-recut` | the js move-capture fix, re-cut onto main (`fc85a6b8`). Two commits: the capture keyword, and a host error never being the user's diagnostic. | cherry-picked from `9abaf827` with no conflicts; `tests/js_move_capture.test.js` 6 pass, and `closure_capture*` 22 pass 0 fail on this head. **Not a PR, not queued, not landed.** |
| `fix/js-move-capture-recut-original` | the original recut exactly as bundled on 18 December, head `9abaf827`, base `7f040489`. | **That base is not an ancestor of main**, so this branch cannot be merged as it stands. It is here so the original bytes survive. |
| `audit/branch-sweep-2026-12-30` | this file and the branch list. | the record itself; it does not need CI. |

The bundle it came from was `js-move-capture-recut-03ce6997.bundle`, 7,478 bytes, sha256 `b2f3e341f0df527878f1c0f803b4f5ef2cde57873486c0296b7bcb8157585761`, and the paired variant `js-paired-fixes-b6cfa87e-a4e259f5.bundle`, 23,360 bytes, sha256 `551a4f0ec73b61dc9d22d5854b3ff6437e4493c75129c19750a4c7940b46c745`. Both digests recomputed on 30 December and unchanged from 18 December.

## Judged 19-78: the rest of the 77, measured in four parallel lanes

Method, for the record: a clean checkout of main at `fc85a6b8` was copied four times; each lane took
every fourth branch, copied **only that branch's test file** into the tree, ran it with node 22.23.5
and `RUU_ZIG` pointed at zig 0.17.1, recorded `pass`/`fail`/`skipped`, then restored the file from
main. A lane result of `p0-f1` with an assertion message means the test ran and the tree failed it.
`NO-OUTPUT` with `Cannot find module` means the test imports a file the branch itself adds, so the
instrument did not reach an assertion - those are recorded INCONCLUSIVE and are not counted as real.

One correction to the earlier rows in this file: a test that PASSES on main can be passing vacuously
if its backend is unavailable and it skips. Every pass below was re-run recording `# skipped`; the
`skip=0` in the evidence column is what separates "the work is on main" from "nothing was measured".

| branch | n | class | instrument | evidence |
| --- | --- | --- | --- | --- |
| `fix/std-refusal-lie` | 4 | REAL-FIX (dup) | INCONCLUSIVE | test imports `compiler/backend/std_refusals.js`, which main does not have |
| `group-a-leak-fixtures` | 1 | LANDED | p3-f0 skip=0 | main has the behaviour the fixtures pin |
| `fix/rtl-memo-content-key` | 1 | LANDED | p2-f0 skip=0 | |
| `std-map` | 3 | FEATURE (dup) | p0-f1 | Map<K,V> is a container main does not have; not a bug fix |
| `apps/dictionary` | 5 | LANDED | p3-f0 skip=0 | |
| `pending/std-map-4e582b18` | 4 | FEATURE (dup of std-map) | p0-f1 | |
| `pending/std-refusals-05fc3172` | 2 | REAL-FIX | p1-f8 | js backend: a call it cannot run is a build error, not a run-time death |
| `android-keyboard-chain` | 3 | REAL-FIX (same row as #795) | p0-f2 | ime inset; the cause is `softInputMode=0x0` |
| `pending/gfx-present-filter-a9cb6f1` | 1 | LANDED | p1-f0 skip=0 | |
| `pending/std-refusals-8e33d9ad` | 5 | REAL-FIX (dup of fix/std-refusal-lie) | INCONCLUSIVE | same missing module |
| `pr280` | 1 | DEVICE (unjudged here) | p0-f5 | needs a device; the box cannot separate fix-absent from device-absent |
| `android-keyboard-chain-recut` | 4 | REAL-FIX (dup, #795) | p0-f2 | |
| `feat/agent-tool-schema-9787` | 5 | FEATURE | p0-f4 | reflect::field_types |
| `feat/img-encoder-on-ffi301` | 3 | FEATURE | p1-f1 | ffi ownership + img encode |
| `feat/reflect-field-types-9787` | 4 | FEATURE (dup) | NO-OUTPUT | |
| `ci/nightly-verdict` | 1 | CI-GUARD | p0-f6 | a harness that will not load is a workflow error, not a finding |
| `draw/downscale-area` | 1 | REAL-FIX | p0-f1 | a filtered downscale averages the source area; thin detail vanishes on main |
| `fix/face-identity-table-dir` | 2 | LANDED | p2-f0 skip=0 | |
| `gfx/span-bind-cache` | 4 | REAL-FIX (carries downscale-area) | p0-f1 | plus "selecting the current surface again is a compare, not a swap" |
| `net/ws-bounds` | 2 | INCONCLUSIVE | NO-OUTPUT | needs its own test server, `tests/net/ws_bounds_server.mjs` |
| `fix/enum-field-owner` | 3 | REAL-FIX | p0-f1 | a struct field that holds an enum construction owns that box |
| `fix/enum-payload-drop` | 2 | REAL-FIX (dup) | p0-f1 | an enum box free frees the payload the variant owns |
| `bench/ruu-vs-c-llvm2` | 2 | INCONCLUSIVE | NO-OUTPUT | needs `bench/vs_c.mjs` |
| `ci/aggregate-refuses-a-verdict` | 1 | CI-GUARD | p0-f4 | no records at all is a REFUSED verdict, not a failing test |
| `gfx/present-filter` | 3 | LANDED | p1-f0 skip=0 | |
| `gfx/wasm-surface-table` | 3 | REAL-FIX | p0-f1 | two canvases each hold their own pixels on the wasm framebuffer |
| `scratch/gate-slope` | 2 | CI-GUARD | NO-OUTPUT | |
| `ci/example-targets-split` | 5 | CI-GUARD | p1-f2 | both gfx surfaces exist, so the choice is a real one |
| `fix/leak-counter-contract` | 5 | CI-GUARD | NO-OUTPUT | could not build the counter or its fixture |
| `fix/tuple-string-element-free-2` | 1 | REAL-FIX | p3-f1 | a tuple field's string element is freed with its block |
| `js/const-assign-check` | 4 | CI-GUARD | INCONCLUSIVE | needs `tools/js_const_assign.mjs` |
| `js/const-assign-check-recut` | 3 | CI-GUARD (dup) | INCONCLUSIVE | same |
| `capproofs` | 1 | CI-GUARD | p0-f2 | the proof that a leak cap can fail |
| `feat/std-map-generic` | 5 | LANDED | p2-f0 skip=0 | |
| `fix/notify-state-below-33` | 2 | DEVICE-FIX | p0-f5 | below API 33 the wrapper answers notify from the system setting |
| `indep/backend-refusal` | 1 | CI-GUARD | p0-f2 | a backend the harness cannot build is refused by name |
| `leak/vec-slot-and-map-row` | 3 | REAL-FIX | p1-f1 | a Vec slot store copies iff the destination owns the slot |
| `overlap-check` | 5 | REAL-FIX (dup) | p1-f1 | |
| `t597` | 5 | LANDED | p2-f0 skip=0 | |
| `t597b` | 5 | LANDED (dup) | p2-f0 skip=0 | |
| `tcs` | 5 | LANDED | p1-f0 skip=0 | |
| `tcsb` | 5 | LANDED (dup) | p1-f0 skip=0 | |
| `try/597` | 5 | LANDED (dup) | p2-f0 skip=0 | |
| `try/cseries-first` | 5 | LANDED (dup) | p1-f0 skip=0 | |
| `cr` | 2 | CI-GUARD | p0-f1 | a declared check refusal is counted as refused, not invalid and not clean |
| `depth-series-3` | 5 | FEATURE (dup of feat/depth-reflection) | p0-f4 | reflect::fields::<T>() |
| `feat/depth-reflection` | 5 | FEATURE | p0-f4 | |
| `feat/move-closure-handles` | 1 | LANDED | p9-f0 skip=0 | |
| `fix/ancestry-check` | 3 | CI-GUARD-UNCLEAR | INCONCLUSIVE | needs `tools/ci/ancestry-check.mjs`; main has an ancestry JOB at ci.yml:134, so what is missing is the head-contains-main check, not the job |
| `fix/biokey-device-row` | 2 | DEVICE-ROW | p0-f6 | needs a device |
| `fix/ci-identity-and-verdict` | 3 | CI-GUARD | p0-f8 | INVALID is skipped, not passed, because a success is a claim |
| `fix/device-evidence-dir` | 1 | CI-GUARD | p0-f2 | evidence goes to a temp directory, and the tree stays clean |
| `fix/indep-check-refused` | 1 | CI-GUARD | p0-f1 | a check refusal is an expectation |
| `fix/literal-adopts-branch-type` | 1 | REAL-FIX | p11-f6 | a literal in one if-branch adopts the other branch's type |
| `fix/native-fresh-tables` | 1 | CI-GUARD | NO-OUTPUT | |
| `fix/surface-context-five` | 5 | REAL-FIX | p1-f1 | the EGL context is released only once its replacement is current |
| `fix/test-path-check` | 3 | CI-GUARD | INCONCLUSIVE | needs `tools/ci/test-path-check.mjs` |
| `kbd-backup` | 2 | DESIGN DECISION | p1-f2 | ships `allowBackup="false"` by default; main's ANDROID_PLATFORM.md says the attribute is opt-in and the platform default stands, so this changes a documented decision and needs the owner's call |
| `fix/png-ok-solid-frame` | 1 | REAL-FIX | p2-f3 | a blank frame is decided by its pixels, not by the bytes of its filters |
| `fix/workflow-event-truth` | 1 | CI-GUARD | p0-f2 | a condition on an event the file does not declare is dead code |

### What this batch adds up to

Judged: **78 of the 77-with-a-test population** (the earlier 18 plus these 60; two of the earlier
eighteen were the same branch counted twice). Classes, per branch above and not as a ratio:

- **REAL-FIX, the fix missing on main**: `fix/enum-field-owner`+`fix/enum-payload-drop`,
  `draw/downscale-area`+`gfx/span-bind-cache`, `fix/tuple-string-element-free-2`,
  `leak/vec-slot-and-map-row`+`overlap-check`, `fix/literal-adopts-branch-type`,
  `fix/png-ok-solid-frame`, `gfx/wasm-surface-table`, `fix/surface-context-five`,
  `fix/std-refusal-lie`+`pending/std-refusals-8e33d9ad`, `pending/std-refusals-05fc3172`,
  `android-keyboard-chain`+`-recut` (the #795 row). Duplicates are named with the pair, because a
  duplicate pair is two branches and one fix.
- **CI-GUARD, a check that does not exist or misreports on main**: `ci/nightly-verdict`,
  `ci/aggregate-refuses-a-verdict`, `ci/example-targets-split`, `cr`, `capproofs`,
  `fix/ci-identity-and-verdict`, `fix/device-evidence-dir`, `fix/indep-check-refused`,
  `fix/ancestry-check`, `fix/test-path-check`, `fix/workflow-event-truth`, `js/const-assign-check`,
  `fix/leak-counter-contract`, `fix/native-fresh-tables`, `scratch/gate-slope`.
- **FEATURE, not a bug**: `std-map`, `pending/std-map-4e582b18`, `feat/agent-tool-schema-9787`,
  `feat/reflect-field-types-9787`, `feat/img-encoder-on-ffi301`, `depth-series-3`,
  `feat/depth-reflection`.
- **LANDED, the work is already on main**: `group-a-leak-fixtures`, `fix/rtl-memo-content-key`,
  `apps/dictionary`, `pending/gfx-present-filter-a9cb6f1`, `gfx/present-filter`,
  `fix/face-identity-table-dir`, `feat/std-map-generic`, `feat/move-closure-handles`, `t597`,
  `t597b`, `tcs`, `tcsb`, `try/597`, `try/cseries-first`.
- **Needs a device, so unjudged here**: `pr280`, `fix/notify-state-below-33`, `fix/biokey-device-row`.
- **Needs its own helper file, so the instrument did not speak**: `net/ws-bounds`,
  `bench/ruu-vs-c-llvm2`, `js/const-assign-check`, `js/const-assign-check-recut`.
- **A documented decision, not a bug**: `kbd-backup`.

## The cold-cache method, and why every number above needs it

`compiler/backend/llvm.js` caches the compiled runtime object in `~/.cache/ruu/rt/<key>/ruu_rt.o`,
keyed by the zig version, the compiler argv, a digest of the runtime source and a digest of the
runtime headers (`rtCacheDir`, `rtCacheKeyOf`). The object is the done marker: when the directory
exists and the object is there, it is used. Nothing checks the object against the source beside it.
That is a live risk for any number this document quotes, because a measurement taken on a warm cache
can be a measurement of an object whose source is not the tree that was checked out.

**The lever: `HOME` pointed at an empty directory.** `homedir()` is what `rtCacheDir` joins, so a
fresh `HOME` gives a fresh, empty runtime cache and forces the runtime to be compiled for that build:

    mkdir -p /tmp/h1
    HOME=/tmp/h1 node tests/<the test>.test.js

The cheap form for a single branch, in a worktree that already has main merged into it:

    git -C /tmp/wf2 worktree add --detach /tmp/mg/<name> refs/remotes/o/<branch>
    cd /tmp/mg/<name> && git merge --no-edit <main-sha>
    HOME=/tmp/h1 RUU_ZIG=<zig> node tests/<the test>.test.js   # read # pass / # fail / # skipped

It changes the result of nothing in this document - it changes only whether the result counts. A
number taken warm is not evidence; a number taken cold is. Every measurement quoted from now on names
its cache state the way it names its sha.

## The eleven real fixes: group readiness at main `fc85a6b8`

| branch | merge of main | cold-cache verdict | note |
| --- | --- | --- | --- |
| `fix/literal-adopts-branch-type` | clean | 17 pass, 0 fail, 0 skip | ready |
| `draw/downscale-area` | clean | 1 pass, 0 fail, 0 skip | ready |
| `fix/tuple-string-element-free-2` | clean | 4 pass, 0 fail, 0 skip | ready |
| `fix/png-ok-solid-frame` | clean | 5 pass, 0 fail, 0 skip | ready |
| `gfx/wasm-surface-table` | clean | 3 pass, 0 fail, 0 skip | ready |
| `pending/std-refusals-8e33d9ad` | clean | 1 pass, 0 fail, 0 skip | ready; the std-refusal pair, this branch merges and the other does not |
| `fix/enum-field-owner` | CONFLICT `compiler/backend/llvm.js` | not run | re-cut; it contains `fix/enum-payload-drop` |
| `leak/vec-slot-and-map-row` | CONFLICT `compiler/backend/llvm.js`, `tools/leak/shapes.mjs` | not run | re-cut; `overlap-check` is the same fix and also conflicts |
| `fix/surface-context-five` | CONFLICT `compiler/backend/llvm.js` | not run | re-cut |
| `fix/std-refusal-lie` | CONFLICT `compiler/backend/js.js` | not run | re-cut; `pending/std-refusals-8e33d9ad` is the same fix and merges |
| `pending/std-refusals-05fc3172` | CONFLICT `compiler/backend/js.js` | not run | re-cut |

Every conflict is drift, not a defect in the fix: the branches are 202 to 782 commits behind main and
main has moved in the same files. A branch that merges clean and passes cold is landable as it
stands; a branch that conflicts is a re-cut, and the re-cut is disclosed per branch rather than
folded into a group report.

Two corrections to this document's own record, both mine: the sweep's sixty instrument results were
all taken on a WARM shared cache, and my first report of this table called `fix/png-ok-solid-frame`
and `gfx/wasm-surface-table` cold-verified when they had been run warm. Both were re-run cold before
this table was written, which is why their numbers stand - but the sentence that said "cold" was
false when it was written, and a table that does not say so is the defect it is describing.

## The relay is the failure mode, not the patch

**The lanes that build patches have no git credentials.** Every patch they produce travels as a bundle
and reaches origin only if somebody else relays it. That relay is a step with no test, no owner and no
receipt, and it failed twice on 30 December:

- the js move-capture fix sat in a bundle for twelve days, because "push it when X settles" was an
  instruction to a lane that could not push;
- the mentionsName patch was recorded as relayed on 29 December and had never been sent; the record
  said "relay sent" and the file did not exist.

The branch pile this document is about was the visible half of that. The bundle pile is the invisible
half, and bundles rot silently: nothing goes red when a patch stops being relayed, and a bundle in a
downloads directory looks exactly like a landed fix to anyone who does not check.

What it costs to check, and what the check is: `git bundle list-heads` for the tip, `git cat-file -e`
for "is this commit on any origin ref", and `git cherry <origin-branch> <tip>` for "is this change on
that branch in any form". Patch-id equivalence is the honest test, because a fix that landed under a
different message or a different split is still on main.

Measured on 30 December: 1,080 bundles. 168 tips are already carried by an origin ref; 912 are not. Of
the newest 40, run against main with `git cherry`: 8 have every commit equivalent to something on main
and 31 carry at least one commit whose patch-id is nowhere on main. The 31 are bundles, not pieces of
work - kill-report appears three times, arabic-recut three, qaema three, generic-field-pair twice - so
the distinct count is lower and has to be derived by subject, not by filename.

One question the same instrument answers cleanly, and it is the one worth asking first: **are the
bundles for a branch that already exists on origin superseded by that branch?** The three
`ruu-arabic-recut` bundles (v2-2c9f1674, 9dde578c, 504669bf) carry 6, 4 and 3 commits respectively, and
every one of those commits is patch-id equivalent to a commit already on `arabic/recut` - `git cherry`
returns `-` for all thirteen. The branch is current and the bundles are dead weight. That is the shape
to check before treating any bundle as unplaced work.

## The bundle pass, as a recipe

Run this again in a month without reinventing it. It answers one question: **is there finished work
that nobody could have placed?**

    # 1. every bundle whose tip no origin ref carries
    for b in /downloads/*.bundle; do
      line=$(git bundle list-heads "$b" | head -1); sha=${line%% *}
      git cat-file -e "$sha^{commit}" 2>/dev/null || echo "NOT-CARRIED $b"
    done

    # 2. main's patch-id set, built once (3 seconds, 2,124 entries at 30 Dec 2026)
    git log -p --no-merges --format='commit %H' origin/main | git patch-id --stable > /tmp/main_pids.txt
    awk '{print $1}' /tmp/main_pids.txt | sort -u > /tmp/main_pid_set.txt

    # 3. per bundle: the patch-ids of its newest 40 commits, intersected with main's set
    git fetch -q "$b" "$refname:$ref"
    git log -p --no-merges -n 40 --format='commit %H' "$ref" | git patch-id --stable \
      | awk '{print $1}' | sort -u > /tmp/p.pids
    comm -23 /tmp/p.pids /tmp/main_pid_set.txt | wc -l   # commits whose patch is nowhere on main
    comm -12 /tmp/p.pids /tmp/main_pid_set.txt | wc -l   # commits already on main in some form

Patch-id, not ancestry: a fix that landed under a different message or a different split is still on
main, and `git cherry` alone is too slow here because an old bundle's history is the whole repository.

Measured on 30 December 2026: 1,080 bundles; 168 tips already carried by an origin ref; 912 not; 911
evaluated; 174 have every commit they carry already on main by patch-id; 621 carry at least one commit
whose patch is nowhere on main; **116 could not be fetched at all, because the base commit they need is
not in the repository** - work that is not merely unlanded but unpinnable. Grouped by subject, the 621
collapse to 538 distinct pieces, most of them app and kit work rather than fixes.

A patch-id absent from main says the change is not there. It does not say the change is right: several
of these were cut 200 to 1,000 commits behind main, so each needs the same treatment as the enum
re-cut - merge main in, resolve by keeping both sides where they are additive, and prove it cold.

## A scheduled run and the landing queue compete for the same four job slots, and the schedule has no idea

Measured 30 December 2026, 14:12. The certificate for main at `cd0ac1bf` (run 52741047235) had one job,
label `ubuntu-latest`, created and started 11:31:46Z, and no runner had picked it up forty minutes
later. Its concurrency group was free (`ci-push-refs/heads/main`, and the previous main push run had
completed at 10:15Z) and its label was served. What was ahead of it was run 52726242898, the CI
schedule run on main created at **09:59:27Z**: 32 jobs, 14 done, 2 running, **16 still queued** two and
a half hours later.

The effective concurrency is four jobs, not the twenty an account allowance suggests: the whole repo
had 2 runs `in_progress` holding 4 running jobs between them, with 11 runs' worth of jobs behind.

Three things that looked impossible become ordinary once the queue is counted in jobs rather than runs:

- a run created at 11:39 was dispatched and finished while a run created at 11:31 never started: the
  scheduler fills slots from the oldest run's job backlog, and a run starts only when its first job
  gets a slot;
- "a full run takes 37 minutes at two to three concurrent" was a run-level reading of a job-level
  system. A 32-job run at four concurrent jobs takes hours;
- a nightly that starts at 09:59 and is still holding the pool at 14:12 is not a nightly.

The rule this produces: **quote jobs and slots, not runs.** A run's duration is a function of its job
count and the slot width, and neither is visible from the runs list.

Do not cancel the schedule run to free the pool. Its fourteen completed jobs are a record, and a
cancelled run can never conclude - which is the defect the reporter fix exists for. It drains. The
thing to look at, once, when the queue is clear: whether the schedule can move outside the working
window or split into smaller runs. If the answer is a cron line, it is a cron line.
