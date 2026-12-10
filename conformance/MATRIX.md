# Cross-backend conformance matrix

Reference: `interpreted` (`ruu run`). Programs: 231 (the 18 in `examples/` and the 213 in
`conformance/programs/` when this run was recorded). Backends compared: js, llvm, wasm.

This file is the record of one run and it predates the current program set: the tree now holds 242
programs (18 examples and 224 conformance programs), so the 11 conformance programs added since
this run are not measured here. `node conformance/run.js` regenerates this file over the whole
set; the counts below are what that run measured, not a claim about the programs it did not run.

## Summary

**693 cells: 693 PASS, 0 NONDETERMINISTIC, 0 REFUSED, 0 MISMATCH, 0 SKIP**

| backend | PASS | NONDETERMINISTIC | REFUSED | MISMATCH | SKIP |
|---|---|---|---|---|---|
| js | 231 | 0 | 0 | 0 | 0 |
| llvm | 231 | 0 | 0 | 0 | 0 |
| wasm | 231 | 0 | 0 | 0 | 0 |

**REFUSED split** (by the first refusal the backend reports; it stops there, so a program counted under std/native may also hit a language feature later):

- js: 0 first refused on a missing std/native call, 0 on a missing language feature
- llvm: 0 first refused on a missing std/native call, 0 on a missing language feature
- wasm: 0 first refused on a missing std/native call, 0 on a missing language feature

**Nondeterministic programs: 0**

PASS = stdout bytes, exit code, trap message and trap line:col all identical to the reference. REFUSED = located E-BACKEND rejection before running (a smaller subset; not a pass). MISMATCH = ran or failed unlocated and differs (always a bug). SKIP = backend unavailable here.

## Matrix

| program | reference | js | llvm | wasm |
|---|---|---|---|---|
| conformance/programs/01_integers.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/02_decimals.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/03_strings.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/04_interpolation.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/05_arrays.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/06_maps.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/07_control.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/08_functions.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/09_closures.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/100_guard_enum_payload.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/100_opt_assign_int.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/101_guard_tuple_fallthrough.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/101_opt_param.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/102_guard_effects_in_loop.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/102_opt_struct_field_assign.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/103_guard_value_and_trap.ruu | trap 22:12 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/103_opt_float64.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/104_tuple_field_assign.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/105_tuple_optional_fields.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/106_array_optional_elements.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/107_mut_self_optional_call.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/108_optional_chain.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/109_time_out_of_range_trap.ruu | trap 5:9 [std] time::format_date: instant is outside the representable range (time::out_of_range) | PASS | PASS | PASS |
| conformance/programs/10_structs.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/110_string_bad_arg_trap.ruu | trap 4:9 [std] string::pad_right: fill must be exactly one code point (std::bad_arg) | PASS | PASS | PASS |
| conformance/programs/111_iter_extras.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/112_for_live_global_vec.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/113_for_live_global_array.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/114_text_vecs.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/115_try_for_header.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/116_fmath_colls.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/117_is_none_of_reference.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/118_dirname_basename_edges.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/119_cons_list_linear.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/11_enums_match.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/120_nullish_plan.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/121_or_pattern_bindings.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/122_cons_list_shapes.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/123_macros.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/124_module_vars.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/125_destructure.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/126_div_round_modes.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/127_string_case_unicode.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/128_verify_and_rule.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/129_trap_verify.ruu | trap 5:3 [contract] verify failed: condition is false | PASS | PASS | PASS |
| conformance/programs/12_try_result.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/13_trap_div.ruu | trap 3:12 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/14_trap_bounds.ruu | trap 7:20 [bounds] index 5 out of bounds for length 1 | PASS | PASS | PASS |
| conformance/programs/15_trap_assert.ruu | trap 3:3 [contract] assert failed: condition is false | PASS | PASS | PASS |
| conformance/programs/16_trap_overflow.ruu | trap 5:7 [overflow] integer overflow: 256 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/17_value_copy.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/18_trap_vec_set.ruu | trap 7:8 [bounds] index 3 out of bounds for length 1 | PASS | PASS | PASS |
| conformance/programs/19_unsafe_block.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/20_atomic_commit.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/21_atomic_rollback.ruu | trap 11:23 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/22_contracts.ruu | trap 4:18 [contract] precondition failed in 'withdraw' | PASS | PASS | PASS |
| conformance/programs/23_contract_ensure.ruu | trap 5:14 [contract] postcondition failed in 'bump' | PASS | PASS | PASS |
| conformance/programs/24_invariant.ruu | trap 10:8 [contract] invariant of 'Range' violated | PASS | PASS | PASS |
| conformance/programs/25_shield_secret.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/26_generic_bound.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/27_trait_objects.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/28_methods_mut_self.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/29_string_ops.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/30_int_edges.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/31_trap_cast.ruu | trap 5:23 [overflow] integer overflow: 300 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/32_trap_neg_min.ruu | trap 5:19 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/33_trap_shift.ruu | trap 6:23 [overflow] shift by 32 is out of range for uint32 | PASS | PASS | PASS |
| conformance/programs/34_trap_min_div_neg1.ruu | trap 5:21 [overflow] integer overflow: 9223372036854775808 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/35_floats.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/36_tuples_patterns.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/37_negative_ranges.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/38_collections.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/39_map_set.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/40_string_more.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/41_math_std.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/42_option_chain.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/43_closures_vec.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/44_recursion.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/45_int128.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/46_trap_unwrap_stack.ruu | trap 3:53 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/47_trap_decimal.ruu | trap 5:28 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/48_trap_array_static.ruu | trap 6:22 [bounds] index 3 out of bounds for length 3 | PASS | PASS | PASS |
| conformance/programs/49_stdin_eof.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/50_big_output.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/51_bit_ops.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/52_div_signs.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/53_trap_neg_to_unsigned.ruu | trap 6:21 [overflow] integer overflow: -5 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/54_unicode_len.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/55_scopes.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/56_vec_value_semantics.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/57_string_order_astral.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/58_fs_roundtrip.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/59_fs_outside_root.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/60_time_format.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/61_time_clock_sane.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/62_io_print_forms.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/63_trait_objects_by_value.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/64_trait_object_trap.ruu | trap 10:5 [contract] assert failed: n must be positive | PASS | PASS | PASS |
| conformance/programs/65_fs_edges.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/65_match_guard_binding.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/66_fs_roots.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/67_fs_bytes.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/68_trap_in_closure.ruu | trap 8:24 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/69_trap_multiline.ruu | trap 7:5 [overflow] integer overflow: 2147484000 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/70_trap_unsigned_sub.ruu | trap 2:58 [overflow] integer overflow: -1 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/71_trap_float_cast.ruu | trap 9:21 [overflow] integer overflow: 10000000000 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/72_trap_in_match_arm.ruu | trap 6:18 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/73_trap_ensure_result.ruu | trap 3:17 [contract] postcondition failed in 'clamp_pos' | PASS | PASS | PASS |
| conformance/programs/74_trap_compound_field.ruu | trap 12:10 [overflow] integer overflow: 256 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/75_argon2id_vectors.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/76_try_headers.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/77_match_guards.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/78_atomic_early_return.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/79_atomic_trap_in_loop.ruu | trap 18:25 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/81_trait_object_outlives.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/83_trait_object_in_struct.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/84_guard_min.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/85_single_arm_match.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/86_optional_call.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/87_collections_map_filter.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/88_float32_literals.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/89_trap_underflow_uint8.ruu | trap 2:48 [overflow] integer overflow: -7 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/90_trap_underflow_uint16.ruu | trap 2:51 [overflow] integer overflow: -700 does not fit in uint16 | PASS | PASS | PASS |
| conformance/programs/91_trap_underflow_uint32.ruu | trap 2:51 [overflow] integer overflow: -3999930000 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/92_trap_underflow_uint64.ruu | trap 2:51 [overflow] integer overflow: -18446744073709551610 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/93_trap_int64_min_div.ruu | trap 7:21 [overflow] integer overflow: 9223372036854775808 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/94_trap_int32_min_div.ruu | trap 6:21 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/95_trap_unsigned_compound.ruu | trap 10:7 [overflow] integer overflow: -1 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/96_float32_roundtrip.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/97_opt_string_assign.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/98_opt_in_tuple.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/99_vec_of_optionals.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b01_parse_int.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b02_parse_float.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b03_decimals.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b04_dec_div_zero.ruu | trap 2:38 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/adv2_b05_compound_assign.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_int16.ruu | trap 2:37 [overflow] integer overflow: 32768 does not fit in int16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_int32.ruu | trap 2:42 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_int64.ruu | trap 2:51 [overflow] integer overflow: 9223372036854775808 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_int8.ruu | trap 2:34 [overflow] integer overflow: 128 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_uint16.ruu | trap 2:38 [overflow] integer overflow: 65536 does not fit in uint16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_uint32.ruu | trap 2:43 [overflow] integer overflow: 4294967296 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_uint64.ruu | trap 2:53 [overflow] integer overflow: 18446744073709551616 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_add_uint8.ruu | trap 2:35 [overflow] integer overflow: 256 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_int16.ruu | trap 2:37 [overflow] integer overflow: 1073676289 does not fit in int16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_int32.ruu | trap 2:42 [overflow] integer overflow: 4611686014132420609 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_int64.ruu | trap 2:51 [overflow] integer overflow: 85070591730234615847396907784232501249 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_int8.ruu | trap 2:34 [overflow] integer overflow: 16129 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_uint16.ruu | trap 2:38 [overflow] integer overflow: 4294836225 does not fit in uint16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_uint32.ruu | trap 2:43 [overflow] integer overflow: 18446744065119617025 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_uint64.ruu | trap 2:53 [overflow] integer overflow: 340282366920938463426481119284349108225 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_mul_uint8.ruu | trap 2:35 [overflow] integer overflow: 65025 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_neg_int16.ruu | trap 2:52 [overflow] integer overflow: 32768 does not fit in int16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_neg_int32.ruu | trap 2:57 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_neg_int64.ruu | trap 2:66 [overflow] integer overflow: 9223372036854775808 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_neg_int8.ruu | trap 2:49 [overflow] integer overflow: 128 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_int16.ruu | trap 2:38 [overflow] integer overflow: -32769 does not fit in int16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_int32.ruu | trap 2:43 [overflow] integer overflow: -2147483649 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_int64.ruu | trap 2:52 [overflow] integer overflow: -9223372036854775809 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_int8.ruu | trap 2:35 [overflow] integer overflow: -129 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_uint16.ruu | trap 2:34 [overflow] integer overflow: -1 does not fit in uint16 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_uint32.ruu | trap 2:34 [overflow] integer overflow: -1 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_uint64.ruu | trap 2:34 [overflow] integer overflow: -1 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/adv2_b06_ovf_sub_uint8.ruu | trap 2:33 [overflow] integer overflow: -1 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/adv2_b07_recursion_depth.ruu | trap 2:1 [stack] call depth limit exceeded | PASS | PASS | PASS |
| conformance/programs/adv2_b09_tuples.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b10_interp_nested.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b11_match_adv.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv2_b12_result_try.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a01_int128_ops.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a02_int128_trap_mul.ruu | trap 4:21 [overflow] integer overflow: 340282366920938463463374607431768211454 does not fit in int128 | PASS | PASS | PASS |
| conformance/programs/adv_a03_int128_trap_neg.ruu | trap 4:19 [overflow] integer overflow: 170141183460469231731687303715884105728 does not fit in int128 | PASS | PASS | PASS |
| conformance/programs/adv_a04_int128_trap_div.ruu | trap 5:21 [overflow] integer overflow: 170141183460469231731687303715884105728 does not fit in int128 | PASS | PASS | PASS |
| conformance/programs/adv_a05_int128_trap_shl.ruu | trap 5:21 [overflow] shift by 128 is out of range for int128 | PASS | PASS | PASS |
| conformance/programs/adv_a06_casts.ruu | trap 11:21 [overflow] integer overflow: 255 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_int16.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in int16 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_int32.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_int64.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_int8.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in int8 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_uint16.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in uint16 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_uint32.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in uint32 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_uint64.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/adv_a07_cast_trap_uint8.ruu | trap 4:23 [overflow] integer overflow: 18446744073709551616 does not fit in uint8 | PASS | PASS | PASS |
| conformance/programs/adv_a08_float_fmt.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a09_float_casts.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a10_float_cast_trap_nan.ruu | trap 5:21 [cast] cannot convert NaN to int32 | PASS | PASS | PASS |
| conformance/programs/adv_a11_float_cast_trap_big.ruu | trap 4:21 [overflow] integer overflow: 3000000000 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/adv_a12_unicode_strings.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a13_string_edge.ruu | trap 8:9 [std] string::replace_all: replace_all needs a non-empty pattern (std::bad_arg) | PASS | PASS | PASS |
| conformance/programs/adv_a14_vec_semantics.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a15_vec_trap_insert.ruu | trap 4:11 [bounds] index 3 out of bounds for length 2 | PASS | PASS | PASS |
| conformance/programs/adv_a16_vec_trap_remove.ruu | trap 4:11 [bounds] index 0 out of bounds for length 0 | PASS | PASS | PASS |
| conformance/programs/adv_a17_closures.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a18_struct_enum.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a19_options.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a20_loops_labels.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a21_int_div_signs.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a22_shift_widths_signed.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/adv_a23_maps_adv.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/dec_bigjson.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/dec_biglit.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/dec_bigprec.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/index_num_ok.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/index_num_trap_get.ruu | trap 6:20 [bounds] index 4294967295 out of bounds for length 1 | PASS | PASS | PASS |
| conformance/programs/index_num_trap_set.ruu | trap 6:4 [bounds] index 65535 out of bounds for length 1 | PASS | PASS | PASS |
| conformance/programs/int_ops_widths.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/shift_widths.ruu | exit 0 | PASS | PASS | PASS |
| conformance/programs/trap_int32_div_min.ruu | trap 2:46 [overflow] integer overflow: 2147483648 does not fit in int32 | PASS | PASS | PASS |
| conformance/programs/trap_int64_add.ruu | trap 2:46 [overflow] integer overflow: 9223372036854775808 does not fit in int64 | PASS | PASS | PASS |
| conformance/programs/trap_uint64_divzero.ruu | trap 2:49 [divzero] division by zero | PASS | PASS | PASS |
| conformance/programs/trap_uint64_mul.ruu | trap 2:49 [overflow] integer overflow: 36893488147419103230 does not fit in uint64 | PASS | PASS | PASS |
| conformance/programs/trap_uint64_sub.ruu | trap 2:49 [overflow] integer overflow: -1 does not fit in uint64 | PASS | PASS | PASS |
| examples/bank.ruu | trap 13:16 [contract] invariant of 'Account' violated | PASS | PASS | PASS |
| examples/csv_report.ruu | exit 0 | PASS | PASS | PASS |
| examples/expenses.ruu | exit 0 | PASS | PASS | PASS |
| examples/fib.ruu | exit 0 | PASS | PASS | PASS |
| examples/filestats.ruu | exit 0 | PASS | PASS | PASS |
| examples/generics.ruu | exit 0 | PASS | PASS | PASS |
| examples/hash_tool.ruu | exit 0 | PASS | PASS | PASS |
| examples/interest.ruu | exit 0 | PASS | PASS | PASS |
| examples/inventory.ruu | exit 0 | PASS | PASS | PASS |
| examples/kvstore.ruu | exit 0 | PASS | PASS | PASS |
| examples/ledger.ruu | exit 0 | PASS | PASS | PASS |
| examples/shapes.ruu | exit 0 | PASS | PASS | PASS |
| examples/shapes2.ruu | trap 13:44 [contract] invariant of 'Rect' violated | PASS | PASS | PASS |
| examples/structures.ruu | exit 0 | PASS | PASS | PASS |
| examples/textstats.ruu | exit 0 | PASS | PASS | PASS |
| examples/vault.ruu | exit 0 | PASS | PASS | PASS |
| examples/vec.ruu | exit 0 | PASS | PASS | PASS |
| examples/wordstats.ruu | exit 0 | PASS | PASS | PASS |

## Known divergences

The same source, different behaviour. A program that depends on one of these prints different output
on different backends, so it cannot be a cell above: recorded here instead, with the test that holds
each side.

| what | owns its pixels | aliases one framebuffer | held by |
|---|---|---|---|
| two live canvases | each canvas owns its `px` vector, so two canvases are two buffers | one framebuffer per process: a second `new_canvas` at the same size returns the same buffer, a different size frees the first canvas's pixels | `tests/gfx_fbseam.test.js` |

This section is not part of the recorded run above: it is a property of the backends, written by hand
where `node conformance/run.js` will keep it. The interpreted and js backends run `examples/gfx/gfx.ruu`,
whose `Canvas` owns its pixels; llvm and wasm run a framebuffer seam (`engine/gpu/gfx.llvm.ruu`,
`examples/gfx/gfx_fb.ruu`), whose `Canvas` is geometry over one buffer for the process.

## Notes on every non-PASS cell

