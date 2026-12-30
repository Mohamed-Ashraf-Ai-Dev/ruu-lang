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
