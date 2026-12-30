# Programs results.json does not cover

`conformance/results.json` is a snapshot, not a live index: nothing in CI regenerates it, so it covers
the programs that existed when it was last written. As committed it records 231 programs and
`conformance/programs/` holds 291, so the numbers in it say nothing about the 78 listed below.

If you are reading a green matrix line and want to know what it covers: it covers the 231, not the
directory. `node conformance/run.js` with no arguments runs every program and rewrites the file; until
someone commits that output, the two disagree. All 78 have been run on the js column since this file
was written and all 78 passed, which is why the list is a record of what the index misses rather than a
list of known failures.

| program |
| --- |
| `conformance/programs/130_binary_ops.ruu` |
| `conformance/programs/131_json_ops.ruu` |
| `conformance/programs/132_core_helpers.ruu` |
| `conformance/programs/133_testing_api.ruu` |
| `conformance/programs/134_reflect_introspect.ruu` |
| `conformance/programs/135_collections_ops.ruu` |
| `conformance/programs/136_math_decimal.ruu` |
| `conformance/programs/137_string_predicates.ruu` |
| `conformance/programs/138_time_calendar.ruu` |
| `conformance/programs/139_map_pairs_and_json_obj.ruu` |
| `conformance/programs/140_crypto_ops.ruu` |
| `conformance/programs/141_by_value_param_returned_field.ruu` |
| `conformance/programs/200_vec.ruu` |
| `conformance/programs/201_refs.ruu` |
| `conformance/programs/202_closure.ruu` |
| `conformance/programs/203_optionals.ruu` |
| `conformance/programs/204_floats.ruu` |
| `conformance/programs/205_crypto.ruu` |
| `conformance/programs/206_impl.ruu` |
| `conformance/programs/207_dyn.ruu` |
| `conformance/programs/208_map.ruu` |
| `conformance/programs/209_json.ruu` |
| `conformance/programs/210_string_unicode.ruu` |
| `conformance/programs/211_astral_len_is_code_points.ruu` |
| `conformance/programs/212_astral_compare_has_no_utf16_ordering.ruu` |
| `conformance/programs/213_case_expansions_agree.ruu` |
| `conformance/programs/214_string_split_edges.ruu` |
| `conformance/programs/215_float_formatting_edges.ruu` |
| `conformance/programs/216_float32_rounds_and_prints.ruu` |
| `conformance/programs/217_float_to_int_specials_trap.ruu` |
| `conformance/programs/218_uint8_overflow_names_the_math_value.ruu` |
| `conformance/programs/219_int_division_signs.ruu` |
| `conformance/programs/220_trap_position_inside_closure.ruu` |
| `conformance/programs/221_vec_index_names_the_length.ruu` |
| `conformance/programs/222_fixed_array_bounds_trap.ruu` |
| `conformance/programs/223_struct_invariant_traps_on_write.ruu` |
| `conformance/programs/224_assert_traps_with_its_message.ruu` |
| `conformance/programs/225_verify_traps_like_assert.ruu` |
| `conformance/programs/226_requires_traps_before_the_body.ruu` |
| `conformance/programs/227_ensures_traps_after_the_body.ruu` |
| `conformance/programs/228_shift_past_the_width_traps.ruu` |
| `conformance/programs/229_call_depth_limit_traps.ruu` |
| `conformance/programs/230_trap_position_in_generic_body.ruu` |
| `conformance/programs/231_arrays_print_and_nest.ruu` |
| `conformance/programs/232_tuple_print_and_field.ruu` |
| `conformance/programs/233_struct_and_enum_print_shapes.ruu` |
| `conformance/programs/234_enum_guards_and_or_patterns.ruu` |
| `conformance/programs/235_vec_insert_remove_pop_order.ruu` |
| `conformance/programs/236_vec_of_vec_clone_is_deep.ruu` |
| `conformance/programs/237_by_value_param_copies.ruu` |
| `conformance/programs/238_mut_ref_param_writes_through.ruu` |
| `conformance/programs/239_closure_capture_sees_later_write.ruu` |
| `conformance/programs/240_small_int_local_does_not_wrap.ruu` |
| `conformance/programs/241_vec_u8_from_bytes_sums.ruu` |
| `conformance/programs/242_vec_of_bytes_lengths.ruu` |
| `conformance/programs/243_map_set_returns_a_new_map.ruu` |
| `conformance/programs/244_smap_clone_is_independent.ruu` |
| `conformance/programs/245_map_pairs_after_remove.ruu` |
| `conformance/programs/246_set_ops_do_not_alias.ruu` |
| `conformance/programs/247_json_clone_and_stringify_is_stable.ruu` |
| `conformance/programs/248_json_numbers_keep_their_shape.ruu` |
| `conformance/programs/249_json_missing_key_and_wrong_type.ruu` |
| `conformance/programs/250_binary_from_utf8_length_get_slice.ruu` |
| `conformance/programs/251_binary_base64_and_hex_roundtrip.ruu` |
| `conformance/programs/252_binary_concat_and_copy_overlap.ruu` |
| `conformance/programs/253_binary_u32_u64_be_roundtrip.ruu` |
| `conformance/programs/254_fs_temp_roundtrip.ruu` |
| `conformance/programs/255_fs_list_dir_is_sorted.ruu` |
| `conformance/programs/256_fs_kind_and_join.ruu` |
| `conformance/programs/257_io_read_line_at_eof.ruu` |
| `conformance/programs/258_time_format_edges.ruu` |
| `conformance/programs/259_time_parse_and_calendar.ruu` |
| `conformance/programs/260_sort_int_with_negatives.ruu` |
| `conformance/programs/261_string_format_and_pad.ruu` |
| `conformance/programs/262_aes_gcm_roundtrip_and_tamper.ruu` |
| `conformance/programs/263_aead_roundtrip_is_identity.ruu` |
| `conformance/programs/264_ed25519_verifies_only_the_right_pair.ruu` |
| `conformance/programs/265_hmac_and_sha256_are_input_sensitive.ruu` |
