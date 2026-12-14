; Compiled from Ruu by the ruu llvm backend.
declare ptr @ruu_rt_alloc(i64)
declare void @ruu_rt_closure_free(ptr)
declare void @ruu_rt_set_args(i32, ptr)
declare i32 @ruu_rt_main_on_big_stack(ptr, i32, ptr)
declare i64 @ruu_rt_c_strlen(ptr)
declare i1 @ruu_rt_c_bool(i64, ptr, i32, i32)
declare ptr @ruu_rt_c_str(ptr, ptr, i32, i32)
declare ptr @ruu_rt_c_strn(ptr, i64, ptr, i32, i32)
declare i1 @ruu_rt_c_bool_arg(i64, ptr, i32, i32)
declare i1 @ruu_rt_c_bool_field(i64, ptr, i32, i32)
declare i32 @ruu_rt_main_result(ptr)
declare ptr @ruu_std_core_err(ptr, ptr)
declare ptr @ruu_std_core_ok_i64(i64)
declare ptr @ruu_std_core_ok_f(double)
declare ptr @ruu_std_core_ok_f_i(i64)
declare ptr @ruu_std_core_ok_f_u(i64)
declare ptr @ruu_std_core_bad_arg(ptr)
declare ptr @ruu_std_core_to_int_u(i64)
declare ptr @ruu_std_core_to_int_f(double)
declare ptr @ruu_std_error_field(ptr, i64, i64)
declare ptr @ruu_rt_vec_clone(ptr, ptr)
declare void @ruu_rt_trap(ptr, i32, i32, ptr, ptr) noreturn
declare ptr @ruu_rt_spawn_int64(ptr, i64)
declare i64 @ruu_rt_join_int64(ptr, ptr, i32, i32)
declare i64 @ruu_rt_task_await(ptr, ptr, i32, i32)
declare ptr @ruu_rt_spawn_ptr(ptr, ptr, i32)
declare ptr @ruu_rt_chan_new(i64, ptr, i32, i32)
declare void @ruu_rt_chan_send(ptr, i64, ptr, i32, i32)
declare i64 @ruu_rt_chan_recv(ptr, ptr, i32, i32)
declare i32 @ruu_rt_chan_try_send(ptr, i64, ptr, i32, i32)
declare ptr @ruu_rt_chan_try_recv(ptr, ptr, i32, i32)
declare void @ruu_rt_chan_close(ptr, i32)
declare ptr @ruu_rt_chan_clone_sender(ptr, ptr, i32, i32)
declare ptr @ruu_rt_mchan_new(i64, ptr, i32, i32, i32)
declare void @ruu_rt_mchan_send(ptr, ptr, ptr, i32, i32, i32)
declare i32 @ruu_rt_mchan_try_send(ptr, ptr, ptr, i32, i32, i32)
declare ptr @ruu_rt_mchan_recv(ptr, ptr, i32, i32)
declare ptr @ruu_rt_mchan_try_recv(ptr, ptr, i32, i32)
declare ptr @ruu_rt_copy_str(ptr)
declare ptr @ruu_rt_copy_bytes(ptr)
declare ptr @ruu_rt_abool_new(i32)
declare i32 @ruu_rt_abool_load(ptr)
declare void @ruu_rt_abool_store(ptr, i32)
declare i32 @ruu_rt_abool_swap(ptr, i32)
declare i32 @ruu_rt_abool_cas(ptr, i32, i32)
declare ptr @ruu_rt_mutex_try_update(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_rt_cell_new(i64)
declare i64 @ruu_rt_atomic_load(ptr)
declare void @ruu_rt_atomic_store(ptr, i64)
declare i64 @ruu_rt_atomic_add(ptr, i64)
declare i64 @ruu_rt_mutex_update(ptr, ptr, ptr, i32, i32)
declare void @ruu_rt_wipe_secret(ptr)
declare void @ruu_rt_intop128(ptr, i32, i64, i64, i64, i64, ptr, ptr, i32, i32)
declare void @ruu_rt_neg128(ptr, i64, i64, ptr, ptr, i32, i32)
declare ptr @ruu_rt_to_string_i128(i64, i64, ptr)
declare void @ruu_rt_cast_to_128(ptr, i64, ptr, ptr, ptr, i32, i32)
declare void @ruu_rt_cast_from_128(ptr, i64, i64, ptr, ptr, ptr, i32, i32)
declare void @ruu_rt_f64_to_int128(ptr, double, ptr, ptr, i32, i32)
declare void @ruu_rt_print(ptr)
declare ptr @ruu_rt_i64_to_string(i64, ptr)
declare ptr @ruu_rt_bool_to_string(i32)
declare ptr @ruu_rt_concat(ptr, ptr)
declare void @ruu_rt_free(ptr)
declare ptr @ruu_rt_append_local(ptr, ptr, ptr)
declare ptr @ruu_rt_append_local_take(ptr, ptr, ptr)
declare void @ruu_rt_release_local(ptr)
declare void @ruu_rt_share_local(ptr)
declare void @ruu_rt_local_take(ptr, ptr)
declare i32 @ruu_rt_streq(ptr, ptr)
declare ptr @ruu_rt_str_dup(ptr)
declare void @ruu_rt_enum_free_payload(ptr, ptr, i64)
declare i64 @ruu_rt_len(ptr)
declare i64 @ruu_rt_check_index(i64, i64, ptr, i32, i32)
declare i64 @ruu_rt_intop(i32, i64, i64, ptr, ptr, i32, i32)
declare i64 @ruu_rt_neg(i64, ptr, ptr, i32, i32)
declare i64 @ruu_rt_cast(i64, ptr, ptr, ptr, i32, i32)
declare void @ruu_rt_enter_call(ptr, i32, i32)
declare void @ruu_rt_stack_trap(ptr, i32, i32) noreturn
@ruu_call_depth = external thread_local global i32
@ruu_stack_limit = external thread_local global ptr
declare ptr @llvm.frameaddress.p0(i32)
declare double @llvm.fabs.f64(double)
declare double @llvm.sqrt.f64(double)
declare void @ruu_rt_leave_call()
declare ptr @ruu_rt_dec_lit(i128, i64, i64)
declare ptr @ruu_rt_dec_lit_str(ptr, i64, i64)
declare ptr @ruu_rt_dec_op(i32, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_rt_dec_neg(ptr)
declare i32 @ruu_rt_dec_cmp(ptr, ptr)
declare ptr @ruu_rt_dec_to_string(ptr)
declare ptr @ruu_rt_dec_from_i64(i64, ptr, i64)
declare i64 @ruu_rt_dec_to_int(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_rt_dec_with_money(ptr, i64)
declare ptr @ruu_rt_div_round(ptr, ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_rt_f64_to_string(double)
declare i64 @ruu_rt_f64_to_int(double, ptr, ptr, i32, i32)
declare ptr @ruu_rt_vec_new()
declare void @ruu_rt_vec_free(ptr)
declare void @ruu_rt_vec_free_deep(ptr)
declare void @ruu_rt_vec_free_elems(ptr)
declare void @ruu_rt_vec_free_elems_fields(ptr, ptr, i64)
declare ptr @ruu_rt_vec_snapshot(ptr)
declare ptr @ruu_rt_arr_snapshot(ptr, i64)
declare ptr @ruu_rt_vec_from(ptr, i64)
declare ptr @ruu_rt_vec_push_slot(ptr)
declare ptr @ruu_rt_vec_get(ptr, i64)
declare ptr @ruu_rt_vec_pop(ptr)
declare ptr @ruu_rt_vec_set(ptr, i64, ptr, i32, i32)
declare ptr @ruu_rt_vec_insert_slot(ptr, i64, ptr, i32, i32)
declare ptr @ruu_rt_vec_remove(ptr, i64, ptr, i32, i32)
declare ptr @ruu_rt_vec_tos(ptr, ptr)
declare ptr @ruu_std_blk_tos(ptr, i64)
declare i32 @ruu_std_blk_eq(ptr, ptr, i64)
declare i32 @ruu_rt_vec_eq(ptr, ptr, ptr)
declare ptr @ruu_rt_opt_tos(ptr, ptr)
declare double @ruu_rt_dec_to_f64(ptr)
declare ptr @ruu_std_abs_int(i64)
declare i64 @ruu_std_sign_int(i64)
declare i64 @ruu_std_min_int(i64, i64)
declare i64 @ruu_std_max_int(i64, i64)
declare double @ruu_std_min_float(double, double)
declare double @ruu_std_max_float(double, double)
declare ptr @ruu_std_clamp_int(i64, i64, i64)
declare ptr @ruu_std_pow_int(i64, i64)
declare i32 @ruu_std_is_even(i64)
declare i32 @ruu_std_is_odd(i64)
declare ptr @ruu_std_gcd(i64, i64)
declare ptr @ruu_std_lcm(i64, i64)
declare ptr @ruu_std_div_floor(i64, i64)
declare ptr @ruu_std_div_ceil(i64, i64)
declare ptr @ruu_std_div_trunc(i64, i64)
declare ptr @ruu_std_div_euclid(i64, i64)
declare ptr @ruu_std_rem_trunc(i64, i64)
declare ptr @ruu_std_rem_euclid(i64, i64)
declare ptr @ruu_std_div_rem(i64, i64)
declare i64 @ruu_std_dec_sign(ptr)
declare i64 @ruu_std_dec_scale(ptr)
declare i32 @ruu_std_dec_is_zero(ptr)
declare i32 @ruu_std_dec_is_negative(ptr)
declare i64 @ruu_std_vec_len(ptr)
declare i32 @ruu_std_vec_is_empty(ptr)
declare i32 @ruu_std_vec_contains_int(ptr, i64)
declare i32 @ruu_std_vec_contains_string(ptr, ptr)
declare i64 @ruu_std_vec_count_int(ptr, i64)
declare ptr @ruu_std_vec_sum_int(ptr)
declare ptr @ruu_std_vec_sort_int(ptr)
declare ptr @ruu_std_vec_unique_int(ptr)
declare double @ruu_std_abs_float(double, ptr, i32, i32)
declare double @ruu_std_sqrt_float(double, ptr, i32, i32)
declare double @ruu_std_pow_float(double, double, ptr, i32, i32)
declare ptr @ruu_std_str_replace(ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_str_replace_all(ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_str_pad_left(ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_std_str_format_int(i64, i64, ptr, i32, i32)
declare ptr @ruu_std_str_pad_right(ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_std_fs_read_text(ptr, ptr, i32, i32)
declare ptr @ruu_std_fs_read_bytes(ptr)
declare ptr @ruu_std_fs_read_range(ptr, i64, i64)
declare ptr @ruu_std_fs_write_text(ptr, ptr)
declare ptr @ruu_std_fs_write_bytes(ptr, ptr)
declare ptr @ruu_std_fs_append_text(ptr, ptr)
declare i32 @ruu_std_fs_exists(ptr)
declare i32 @ruu_std_fs_is_file(ptr)
declare i32 @ruu_std_fs_is_dir(ptr)
declare ptr @ruu_std_fs_size(ptr)
declare ptr @ruu_std_fs_list_dir(ptr)
declare ptr @ruu_std_fs_entry_kind(ptr)
declare ptr @ruu_std_fs_read_link(ptr)
declare ptr @ruu_std_fs_temp_cleanup()
declare ptr @ruu_std_fs_temp_dir()
declare ptr @ruu_std_fs_temp_file(ptr)
declare ptr @ruu_std_fs_create_dir(ptr)
declare ptr @ruu_std_fs_create_dir_all(ptr)
declare ptr @ruu_std_fs_remove_file(ptr)
declare ptr @ruu_std_fs_remove_dir(ptr)
declare ptr @ruu_std_fs_rename(ptr, ptr)
declare ptr @ruu_std_fs_join(ptr, ptr)
declare ptr @ruu_std_fs_basename(ptr)
declare ptr @ruu_std_fs_dirname(ptr)
declare ptr @ruu_std_smap_new()
declare i64 @ruu_std_smap_len(ptr)
declare ptr @ruu_std_smap_set(ptr, ptr, ptr)
declare ptr @ruu_std_smap_get(ptr, ptr)
declare i32 @ruu_std_smap_has(ptr, ptr)
declare ptr @ruu_std_smap_remove(ptr, ptr)
declare ptr @ruu_std_smap_keys(ptr)
declare ptr @ruu_std_smap_values(ptr)
declare ptr @ruu_std_smap_pairs(ptr)
declare ptr @ruu_std_smap_merge(ptr, ptr)
declare ptr @ruu_std_map_new()
declare i64 @ruu_std_map_len(ptr)
declare ptr @ruu_std_map_set(ptr, ptr, i64)
declare ptr @ruu_std_map_get(ptr, ptr)
declare i32 @ruu_std_map_has(ptr, ptr)
declare ptr @ruu_std_map_remove(ptr, ptr)
declare ptr @ruu_std_map_keys(ptr)
declare ptr @ruu_std_map_values(ptr)
declare ptr @ruu_std_map_pairs(ptr)
declare ptr @ruu_std_map_merge(ptr, ptr)
declare ptr @ruu_std_set_new()
declare i64 @ruu_std_set_len(ptr)
declare ptr @ruu_std_set_add(ptr, ptr)
declare i32 @ruu_std_set_has(ptr, ptr)
declare ptr @ruu_std_set_remove(ptr, ptr)
declare ptr @ruu_std_set_items(ptr)
declare ptr @ruu_std_set_union(ptr, ptr)
declare ptr @ruu_std_set_intersect(ptr, ptr)
declare ptr @ruu_std_set_difference(ptr, ptr)
declare i32 @ruu_std_set_is_subset(ptr, ptr)
declare ptr @ruu_std_str_join(ptr, ptr)
declare ptr @ruu_std_str_repeat(ptr, i64, ptr, i32, i32)
declare ptr @ruu_std_str_reverse(ptr)
declare ptr @ruu_std_str_find(ptr, ptr)
declare ptr @ruu_std_str_rfind(ptr, ptr)
declare ptr @ruu_std_str_chars(ptr)
declare ptr @ruu_std_str_split(ptr, ptr)
declare ptr @ruu_std_str_lines(ptr)
declare ptr @ruu_std_str_slice(ptr, i64, i64)
declare ptr @ruu_std_str_parse_int(ptr)
declare ptr @ruu_std_str_parse_float(ptr)
declare i64 @ruu_std_str_compare(ptr, ptr)
declare ptr @ruu_std_vec_reverse(ptr)
declare ptr @ruu_std_vec_slice(ptr, i64, i64)
declare ptr @ruu_std_vec_concat(ptr, ptr)
declare ptr @ruu_std_json_parse(ptr)
declare ptr @ruu_std_json_null()
declare ptr @ruu_std_json_bool(i32)
declare ptr @ruu_std_json_int(i64)
declare ptr @ruu_std_json_decimal(ptr)
declare ptr @ruu_std_json_as_decimal(ptr, ptr, i32, i32)
declare ptr @ruu_std_json_float(double, ptr, i32, i32)
declare ptr @ruu_std_json_str(ptr)
declare ptr @ruu_std_json_arr(ptr)
declare ptr @ruu_std_json_obj(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_json_stringify(ptr)
declare ptr @ruu_std_json_stringify_pretty(ptr, i64)
declare ptr @ruu_std_json_kind(ptr)
declare i32 @ruu_std_json_is_null(ptr)
declare ptr @ruu_std_json_as_int(ptr)
declare ptr @ruu_std_json_as_float(ptr)
declare ptr @ruu_std_json_as_string(ptr)
declare ptr @ruu_std_json_as_bool(ptr)
declare ptr @ruu_std_json_array_len(ptr)
declare ptr @ruu_std_json_object_len(ptr)
declare ptr @ruu_std_json_object_keys(ptr)
declare ptr @ruu_std_json_get(ptr, ptr)
declare ptr @ruu_std_json_at(ptr, i64)
declare ptr @ruu_std_vec_get(ptr, i64)
declare ptr @ruu_std_vec_index_of_int(ptr, i64)
declare ptr @ruu_std_vec_index_of_string(ptr, ptr)
declare ptr @ruu_std_vec_min_int(ptr)
declare ptr @ruu_std_vec_max_int(ptr)
declare ptr @ruu_std_vec_sort_string(ptr)
declare ptr @ruu_std_vec_unique_string(ptr)
declare ptr @ruu_std_str_to_upper(ptr)
declare ptr @ruu_std_str_to_lower(ptr)
declare ptr @ruu_std_dec_abs(ptr)
declare ptr @ruu_std_dec_min(ptr, ptr)
declare ptr @ruu_std_dec_max(ptr, ptr)
declare i64 @ruu_std_dec_compare(ptr, ptr)
declare ptr @ruu_std_dec_mul(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_math_rounding_modes()
declare ptr @ruu_std_vec_sort_decimal(ptr)
declare ptr @ruu_std_dec_add(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_sub(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_abs_diff(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_round(ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_rescale(ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_trunc(ptr)
declare ptr @ruu_std_dec_div(ptr, ptr, i64, ptr, ptr, i32, i32)
declare ptr @ruu_std_dec_parse(ptr, ptr, i32, i32)
declare i32 @ruu_std_bytes_eq(ptr, ptr)
declare i64 @ruu_std_bin_len(ptr)
declare ptr @ruu_std_bin_get(ptr, i64)
declare ptr @ruu_std_bin_slice(ptr, i64, i64)
declare ptr @ruu_std_bin_concat(ptr, ptr)
declare ptr @ruu_std_bin_repeat(ptr, i64, ptr, i32, i32)
declare ptr @ruu_std_bin_zero(i64, ptr, i32, i32)
declare ptr @ruu_std_bin_concat0(ptr)
declare ptr @ruu_std_bin_from_utf8(ptr)
declare ptr @ruu_std_bin_to_utf8(ptr, ptr, i32, i32)
declare ptr @ruu_std_bin_hex_encode(ptr)
declare ptr @ruu_std_bin_hex_decode(ptr)
declare ptr @ruu_std_bin_b64_encode(ptr)
declare ptr @ruu_std_bin_b64_decode(ptr)
declare ptr @ruu_std_bin_xor(ptr, ptr)
declare i64 @ruu_std_bin_compare(ptr, ptr)
declare i32 @ruu_std_bin_equal_ct(ptr, ptr)
declare ptr @ruu_std_bin_u8(i64)
declare ptr @ruu_std_bin_u32_be(i64)
declare ptr @ruu_std_bin_u32_from_be(ptr)
declare ptr @ruu_std_bin_u64_be(i64)
declare ptr @ruu_std_bin_u64_from_be(ptr)
declare ptr @ruu_std_testing_eq_int(i64, i64, ptr)
declare ptr @ruu_std_testing_eq_string(ptr, ptr, ptr)
declare ptr @ruu_std_testing_eq_bool(i32, i32, ptr)
declare ptr @ruu_std_testing_eq_bytes(ptr, ptr, ptr)
declare ptr @ruu_std_testing_eq_decimal(ptr, ptr, ptr)
declare ptr @ruu_std_testing_ok()
declare ptr @ruu_std_testing_fail3(ptr, ptr, ptr)
declare ptr @ruu_std_testing_show_str(ptr)
declare ptr @ruu_std_testing_show_bytes(ptr)
declare ptr @ruu_std_testing_show_float(double)
declare ptr @ruu_std_testing_check(i32, ptr)
declare ptr @ruu_std_testing_fail(ptr)
declare ptr @ruu_std_testing_describe(ptr)
declare i32 @ruu_std_testing_passed(ptr)
declare void @ruu_std_testing_require(ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_from_hex(ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_to_hex(ptr)
declare ptr @ruu_std_crypto_utf8(ptr)
declare ptr @ruu_std_crypto_copy_block(ptr)
declare ptr @ruu_std_crypto_secret_copy(ptr)
declare ptr @ruu_std_crypto_reveal(ptr)
declare i64 @ruu_std_crypto_secret_len(ptr)
declare i32 @ruu_std_crypto_secret_eq(ptr, ptr)
declare ptr @ruu_std_crypto_sha256(ptr)
declare ptr @ruu_std_crypto_hkdf_sha256(ptr, ptr, ptr, i64, ptr, i32, i32)
declare ptr @ruu_std_crypto_ed25519_generate(ptr, i32, i32)
declare ptr @ruu_std_crypto_ed25519_public(ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_ed25519_sign(ptr, ptr, ptr, i32, i32)
declare i32 @ruu_std_crypto_ed25519_verify(ptr, ptr, ptr)
declare ptr @ruu_std_crypto_sha512(ptr)
declare ptr @ruu_std_crypto_hmac_sha256(ptr, ptr)
declare ptr @ruu_std_crypto_aead_seal(ptr, ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_aead_open(ptr, ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_aes_gcm_seal(ptr, ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_aes_gcm_open(ptr, ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_random_bytes(i64, ptr, i32, i32)
declare ptr @ruu_std_crypto_random_secret(i64, ptr, i32, i32)
declare ptr @ruu_std_net_http_get(ptr)
declare ptr @ruu_std_net_https_get(ptr)
declare ptr @ruu_std_net_http_post(ptr, ptr)
declare ptr @ruu_std_net_http_get_ms(ptr, i64)
declare ptr @ruu_std_net_https_get_ms(ptr, i64)
declare ptr @ruu_std_net_http_post_ms(ptr, ptr, i64)
declare ptr @ruu_std_net_fetch_raw(ptr, ptr, ptr, i64)
declare ptr @ruu_std_net_dns_resolve(ptr)
declare ptr @ruu_std_net_tcp_connect(ptr, i64)
declare ptr @ruu_std_net_tcp_send(i64, ptr)
declare ptr @ruu_std_net_tcp_recv(i64, i64)
declare i64 @ruu_std_net_tcp_close(i64)
declare ptr @ruu_std_net_ws_connect(ptr)
declare ptr @ruu_std_net_ws_send_text(i64, ptr)
declare ptr @ruu_std_net_ws_send(i64, ptr)
declare ptr @ruu_std_net_ws_recv(i64)
declare ptr @ruu_std_net_ws_recv_text(i64)
declare i64 @ruu_std_net_ws_close(i64)
declare i64 @ruu_std_img_decode(ptr)
declare i64 @ruu_std_text_font_load(ptr)
declare i64 @ruu_std_text_font_free(i64)
declare i64 @rt_font_glyphs(i64)
declare i64 @rt_font_ascent(i64, i64)
declare i64 @rt_font_descent(i64, i64)
declare i64 @rt_font_height(i64, i64)
declare i64 @ruu_std_text_shape(i64, i64, ptr)
declare i64 @ruu_std_text_run_free(i64)
declare i64 @rt_run_len(i64)
declare i64 @rt_run_width(i64)
declare i64 @rt_run_rtl(i64)
declare i64 @rt_run_gid(i64, i64)
declare i64 @rt_run_xadv(i64, i64)
declare i64 @rt_run_xoff(i64, i64)
declare i64 @rt_run_yoff(i64, i64)
declare i64 @rt_run_cluster(i64, i64)
declare i64 @ruu_std_text_glyph_render(i64, i64)
declare i64 @rt_bm_w(i64)
declare i64 @rt_bm_h(i64)
declare i64 @rt_bm_left(i64)
declare i64 @rt_bm_top(i64)
declare i64 @rt_bm_px(i64, i64, i64)
declare i64 @ruu_std_text_bm_free(i64)
declare i64 @ruu_std_img_width(i64)
declare i64 @ruu_std_img_height(i64)
declare i64 @ruu_std_img_px(i64, i64, i64)
declare i64 @ruu_std_img_free(i64)
declare i64 @ruu_std_img_blit(i64, i64, i64, i64, i64)
declare i64 @ruu_std_img_blit_rect(ptr, i64, i64, i64, i64, i64, i64, i64)
declare i64 @ruu_std_img_blit_rect_scaled(ptr, i64, i64, i64, i64, i64, i64, i64, i64, i64, i64)
declare ptr @ruu_std_sql_open(ptr)
declare i64 @ruu_std_sql_close(i64)
declare ptr @ruu_std_sql_exec(i64, ptr)
declare ptr @ruu_std_sql_prepare(i64, ptr)
declare i64 @ruu_std_sql_bind_text(i64, i64, ptr)
declare i64 @ruu_std_sql_bind_int(i64, i64, i64)
declare i64 @ruu_std_sql_bind_float(i64, i64, double)
declare i64 @ruu_std_sql_bind_null(i64, i64)
declare i64 @ruu_std_sql_bind_bytes(i64, i64, ptr)
declare i64 @ruu_std_sql_step(i64)
declare i64 @ruu_std_sql_reset(i64)
declare i64 @ruu_std_sql_clear_bindings(i64)
declare i64 @ruu_std_sql_column_count(i64)
declare ptr @ruu_std_sql_column_name(i64, i64)
declare i64 @ruu_std_sql_column_type(i64, i64)
declare i64 @ruu_std_sql_column_int(i64, i64)
declare double @ruu_std_sql_column_float(i64, i64)
declare ptr @ruu_std_sql_column_text(i64, i64)
declare ptr @ruu_std_sql_column_bytes(i64, i64)
declare i64 @ruu_std_sql_finalize(i64)
declare ptr @ruu_std_sql_errmsg(i64)
declare ptr @ruu_std_sql_changes(i64)
declare ptr @ruu_std_sql_last_insert_id(i64)
declare ptr @ruu_std_sql_libversion()
declare ptr @ruu_std_zip_gzip(ptr, i64)
declare ptr @ruu_std_zip_gunzip(ptr)
declare ptr @ruu_std_zip_zlib(ptr, i64)
declare ptr @ruu_std_zip_deflate(ptr, i64)
declare ptr @ruu_std_zip_inflate(ptr)
declare ptr @ruu_std_zip_open(ptr)
declare i64 @ruu_std_zip_count(i64)
declare ptr @ruu_std_zip_name(i64, i64)
declare i64 @ruu_std_zip_size(i64, i64)
declare i64 @ruu_std_zip_find(i64, ptr)
declare ptr @ruu_std_zip_read(i64, i64)
declare i64 @ruu_std_zip_close(i64)
declare ptr @ruu_std_zip_create()
declare ptr @ruu_std_zip_add(i64, ptr, ptr)
declare ptr @ruu_std_zip_finish(i64)
declare i64 @ruu_std_zip_abort(i64)
declare ptr @ruu_std_rx_compile(ptr, i64)
declare ptr @ruu_std_rx_match(i64, ptr, i64)
declare i64 @ruu_std_rx_groups(i64)
declare i64 @ruu_std_rx_start(i64, i64)
declare i64 @ruu_std_rx_end(i64, i64)
declare i64 @ruu_std_rx_name_index(i64, ptr)
declare i64 @ruu_std_rx_free(i64)
declare i64 @ruu_std_sdl_init()
declare i64 @ruu_std_sdl_quit()
declare i64 @ruu_std_sdl_driver_count()
declare ptr @ruu_std_sdl_driver_name(i64)
declare ptr @ruu_std_sdl_current()
declare ptr @ruu_std_sdl_version()
declare ptr @ruu_std_sdl_error()
declare ptr @ruu_std_crypto_prove(ptr, ptr, ptr, ptr, i32, i32)
declare ptr @ruu_std_crypto_verify_proof(ptr, ptr, ptr)
declare ptr @ruu_std_crypto_verified_payload(ptr)
declare ptr @ruu_std_crypto_proof_to_bytes(ptr)
declare ptr @ruu_std_crypto_proof_from_bytes(ptr)
declare ptr @ruu_std_crypto_secure_id()
declare ptr @ruu_std_crypto_secure_id_parse(ptr)
declare ptr @ruu_std_crypto_sha3_256(ptr)
declare ptr @ruu_std_crypto_blake2b(ptr)
declare ptr @ruu_std_crypto_argon2id(ptr, ptr, i64, i64, i64, i64, ptr, i32, i32)
declare i32 @ruu_std_str_is_alphabetic(ptr)
declare i32 @ruu_std_str_is_digit(ptr)
declare i32 @ruu_std_str_is_ascii(ptr)
declare i32 @ruu_std_str_is_ident(ptr)
declare i32 @ruu_std_str_is_numtext(ptr)
declare i32 @ruu_std_str_has_ctl(ptr)
declare i32 @ruu_std_str_max_len_ok(ptr, i64, ptr, i32, i32)
declare i32 @ruu_std_str_is_alphanumeric(ptr)
declare i32 @ruu_std_str_is_whitespace(ptr)
declare i32 @ruu_std_str_is_uppercase(ptr)
declare i32 @ruu_std_str_is_lowercase(ptr)
declare i32 @ruu_std_str_is_punctuation(ptr)
declare void @ruu_std_wasm_fb_init(i64, i64, ptr, i32, i32)
declare i64 @ruu_std_wasm_fb_width()
declare i64 @ruu_std_wasm_fb_height()
declare i64 @ruu_std_wasm_fb_ptr()
declare void @ruu_std_wasm_fb_set(i64, i64, i64, ptr, i32, i32)
declare i64 @ruu_std_wasm_fb_get(i64, i64, ptr, i32, i32)
declare void @ruu_std_wasm_fb_fill(i64, ptr, i32, i32)
declare void @ruu_std_wasm_fb_rect(i64, i64, i64, i64, i64, ptr, i32, i32)
declare void @ruu_std_wasm_fb_blend(i64, i64, i64, ptr, i32, i32)
declare i64 @ruu_std_wasm_fb_hash(ptr, i32, i32)
declare i64 @ruu_std_wasm_state_i(i64, ptr, i32, i32)
declare void @ruu_std_wasm_state_set_i(i64, i64, ptr, i32, i32)
declare double @ruu_std_wasm_state_f(i64, ptr, i32, i32)
declare void @ruu_std_wasm_state_set_f(i64, double, ptr, i32, i32)
declare i64 @ruu_std_wasm_arr_new(i64, ptr, i32, i32)
declare i64 @ruu_std_wasm_arr_len(i64, ptr, i32, i32)
declare i64 @ruu_std_wasm_arr_get(i64, i64, ptr, i32, i32)
declare void @ruu_std_wasm_arr_set(i64, i64, i64, ptr, i32, i32)
declare ptr @ruu_std_os_args(ptr, i32, i32)
declare ptr @ruu_std_os_env(ptr, ptr, i32, i32)
declare void @ruu_std_os_exit(i64)
declare void @ruu_std_os_sleep(i64)
declare ptr @ruu_std_os_platform()
declare ptr @ruu_std_os_cwd()
declare ptr @ruu_std_os_home_dir()
declare i64 @ruu_std_os_cpu_count()
declare i64 @ruu_std_os_monotonic_ms()
declare ptr @ruu_std_process_run(ptr, ptr, i32, i32)
declare ptr @ruu_std_process_spawn(ptr, ptr, i32, i32)
declare ptr @ruu_std_ffi_open(ptr)
declare ptr @ruu_std_ffi_sym(i64, ptr)
declare ptr @ruu_std_ffi_close(i64)
declare ptr @ruu_std_ffi_call_i64(i64, ptr)
declare ptr @ruu_std_ffi_call_f64(i64, ptr)
declare void @ruu_std_io_print(ptr)
declare void @ruu_std_io_print_line(ptr)
declare void @ruu_std_io_flush()
declare void @ruu_std_io_eprint(ptr)
declare void @ruu_std_io_eprint_line(ptr)
declare ptr @ruu_std_io_read_line(ptr, i32, i32)
declare ptr @ruu_std_io_read_all(ptr, i32, i32)
declare i64 @ruu_std_time_now_millis()
declare i64 @ruu_std_time_now_unix()
declare ptr @ruu_std_time_format_iso(i64, ptr, i32, i32)
declare ptr @ruu_std_time_parse_iso(ptr)
declare ptr @ruu_std_time_format_date(i64, ptr, i32, i32)
declare ptr @ruu_std_time_format_time(i64, ptr, i32, i32)
declare ptr @ruu_std_time_format_month_name(i64, ptr, i32, i32)
declare ptr @ruu_std_time_weekday(i64, ptr, i32, i32)
declare i64 @ruu_std_time_diff_millis(i64, i64, ptr, i32, i32)
declare ptr @ruu_std_time_add_millis(i64, i64)
declare i64 @ruu_std_time_days_between(i64, i64, ptr, i32, i32)
declare i32 @ruu_std_time_is_leap_year(i64, ptr, i32, i32)
declare ptr @ruu_std_time_days_in_month(i64, i64)
declare i32 @ruu_std_str_contains(ptr, ptr)
declare i32 @ruu_std_str_starts_with(ptr, ptr)
declare i32 @ruu_std_str_ends_with(ptr, ptr)
declare i32 @ruu_std_str_is_empty(ptr)
declare i64 @ruu_std_str_hash(ptr, i64)
declare i64 @ruu_std_str_byte_len(ptr)
declare i64 @ruu_std_str_count(ptr, ptr)
declare ptr @ruu_std_str_trim(ptr)
declare ptr @ruu_std_str_trim_matches(ptr, ptr)
declare ptr @ruu_std_str_insert(ptr, i64, ptr)
declare ptr @ruu_std_str_remove(ptr, i64, i64)
declare ptr @ruu_std_str_split_whitespace(ptr)
declare ptr @ruu_std_str_trim_start(ptr)
declare ptr @ruu_std_str_trim_end(ptr)
declare double @ruu_std_float_pi()
declare double @ruu_std_float_e()
declare double @ruu_std_float_epsilon()
declare double @ruu_std_float_max_value()
declare double @ruu_std_float_min_positive()
declare double @ruu_std_float_infinity()
declare double @ruu_std_float_nan()
declare i32 @ruu_std_float_is_nan(double)
declare i32 @ruu_std_float_is_finite(double)
declare i32 @ruu_std_float_is_infinite(double)
declare double @ruu_std_float_sign(double)
declare double @ruu_std_float_abs(double)
declare double @ruu_std_float_floor(double)
declare double @ruu_std_float_ceil(double)
declare double @ruu_std_float_trunc(double)
declare double @ruu_std_float_round(double)
declare double @ruu_std_float_round_half_even(double)
declare double @ruu_std_float_fract(double)
declare double @ruu_std_float_sqrt(double)
declare double @ruu_std_float_lerp(double, double, double)
declare double @ruu_std_float_clamp(double, double, double)
declare ptr @ruu_std_path_separator()
declare i32 @ruu_std_path_is_absolute(ptr)
declare ptr @ruu_std_path_normalize(ptr)
declare ptr @ruu_std_path_file_name(ptr)
declare ptr @ruu_std_path_extension(ptr)
declare ptr @ruu_std_path_stem(ptr)
declare ptr @ruu_std_path_parent(ptr)
declare ptr @ruu_std_path_with_extension(ptr, ptr)
declare ptr @ruu_std_path_components(ptr)
declare void @ruu_std_rand_seed(i64)
declare ptr @ruu_std_rand_int_in(i64, i64)
declare ptr @ruu_std_rand_pick(i64)
declare double @ruu_std_rand_float01()
declare i32 @ruu_std_rand_bool()
declare ptr @ruu_std_rand_shuffle_int(ptr)

@ruu_globals_initialized = internal thread_local global i1 false
@.str.0 = private unnamed_addr constant [22 x i8] c"bound_twice_alias.ruu\00"
@.str.1 = private unnamed_addr constant [6 x i8] c"int32\00"
@.str.2 = private unnamed_addr constant [2 x i8] c" \00"
@.str.3 = private unnamed_addr constant [6 x i8] c"int64\00"
define ptr @ruuh_dclone_struct$3aProxy(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 40)
  %t57 = getelementptr i8, ptr %v, i64 0
  %t58 = load double, ptr %t57
  %t59 = getelementptr i8, ptr %out, i64 0
  store double %t58, ptr %t59
  %t60 = getelementptr i8, ptr %v, i64 8
  %t61 = load double, ptr %t60
  %t62 = getelementptr i8, ptr %out, i64 8
  store double %t61, ptr %t62
  %t63 = getelementptr i8, ptr %v, i64 16
  %t64 = load double, ptr %t63
  %t65 = getelementptr i8, ptr %out, i64 16
  store double %t64, ptr %t65
  %t66 = getelementptr i8, ptr %v, i64 24
  %t67 = load double, ptr %t66
  %t68 = getelementptr i8, ptr %out, i64 24
  store double %t67, ptr %t68
  %t69 = getelementptr i8, ptr %v, i64 32
  %t70 = load i64, ptr %t69
  %t71 = getelementptr i8, ptr %out, i64 32
  store i64 %t70, ptr %t71
  ret ptr %out
}
define ptr @ruuh_clone_struct$3aProxy(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 40)
  %t75 = getelementptr i8, ptr %v, i64 0
  %t76 = load double, ptr %t75
  %t77 = getelementptr i8, ptr %out, i64 0
  store double %t76, ptr %t77
  %t78 = getelementptr i8, ptr %v, i64 8
  %t79 = load double, ptr %t78
  %t80 = getelementptr i8, ptr %out, i64 8
  store double %t79, ptr %t80
  %t81 = getelementptr i8, ptr %v, i64 16
  %t82 = load double, ptr %t81
  %t83 = getelementptr i8, ptr %out, i64 16
  store double %t82, ptr %t83
  %t84 = getelementptr i8, ptr %v, i64 24
  %t85 = load double, ptr %t84
  %t86 = getelementptr i8, ptr %out, i64 24
  store double %t85, ptr %t86
  %t87 = getelementptr i8, ptr %v, i64 32
  %t88 = load i64, ptr %t87
  %t89 = getelementptr i8, ptr %out, i64 32
  store i64 %t88, ptr %t89
  ret ptr %out
}
define void @ruu_init_globals() {
entry:
  %t1 = load i1, ptr @ruu_globals_initialized
  br i1 %t1, label %undefined1, label %undefined2
undefined1:
  ret void
undefined2:
  store i1 true, ptr @ruu_globals_initialized
  ret void
}
define i1 @ruuf_less(ptr %p_a, ptr %p_b) {
entry:
  %t11 = alloca ptr
  %t12 = alloca ptr
  %t2 = load i32, ptr @ruu_call_depth
  %t4 = icmp sge i32 %t2, 10000
  %t5 = call ptr @llvm.frameaddress.p0(i32 0)
  %t6 = load ptr, ptr @ruu_stack_limit
  %t7 = icmp ne ptr %t6, null
  %t8 = icmp ult ptr %t5, %t6
  %t9 = and i1 %t7, %t8
  %t10 = or i1 %t4, %t9
  br i1 %t10, label %stk.trap3, label %stk.ok4
stk.trap3:
  call void @ruu_rt_stack_trap(ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 8, i32 1)
  unreachable
stk.ok4:
  %t3 = add i32 %t2, 1
  store i32 %t3, ptr @ruu_call_depth
  store ptr %p_a, ptr %t11
  store ptr %p_b, ptr %t12
  %t13 = load ptr, ptr %t11
  %t14 = getelementptr i8, ptr %t13, i64 0
  %t15 = load double, ptr %t14
  %t16 = load ptr, ptr %t12
  %t17 = getelementptr i8, ptr %t16, i64 0
  %t18 = load double, ptr %t17
  %t19 = fcmp olt double %t15, %t18
  %t20 = load ptr, ptr %t12
  call void @ruu_rt_free(ptr %t20)
  %t21 = load ptr, ptr %t11
  call void @ruu_rt_free(ptr %t21)
  %t22 = load i32, ptr @ruu_call_depth
  %t23 = sub i32 %t22, 1
  store i32 %t23, ptr @ruu_call_depth
  ret i1 %t19
}
define void @ruuf_main() {
entry:
  %t34 = alloca ptr
  %t43 = alloca i64
  %t44 = alloca i64
  %t72 = alloca ptr
  %t24 = load i32, ptr @ruu_call_depth
  %t26 = icmp sge i32 %t24, 10000
  %t27 = call ptr @llvm.frameaddress.p0(i32 0)
  %t28 = load ptr, ptr @ruu_stack_limit
  %t29 = icmp ne ptr %t28, null
  %t30 = icmp ult ptr %t27, %t28
  %t31 = and i1 %t29, %t30
  %t32 = or i1 %t26, %t31
  br i1 %t32, label %stk.trap5, label %stk.ok6
stk.trap5:
  call void @ruu_rt_stack_trap(ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 9, i32 1)
  unreachable
stk.ok6:
  %t25 = add i32 %t24, 1
  store i32 %t25, ptr @ruu_call_depth
  %t33 = call ptr @ruu_rt_vec_new()
  store ptr %t33, ptr %t34
  %t35 = load ptr, ptr %t34
  %t36 = call ptr @ruu_rt_alloc(i64 40)
  %t37 = getelementptr i8, ptr %t36, i64 0
  store double bitcast (i64 4607182418800017408 to double), ptr %t37
  %t38 = getelementptr i8, ptr %t36, i64 8
  store double bitcast (i64 4611686018427387904 to double), ptr %t38
  %t39 = getelementptr i8, ptr %t36, i64 16
  store double bitcast (i64 4607182418800017408 to double), ptr %t39
  %t40 = getelementptr i8, ptr %t36, i64 24
  store double bitcast (i64 4611686018427387904 to double), ptr %t40
  %t41 = getelementptr i8, ptr %t36, i64 32
  store i64 3, ptr %t41
  %t42 = call ptr @ruu_rt_vec_push_slot(ptr %t35)
  store ptr %t36, ptr %t42
  store i64 0, ptr %t43
  store i64 0, ptr %t44
  br label %while.cond7
while.cond7:
  %t45 = load i64, ptr %t43
  %t46 = icmp slt i64 %t45, 2000
  br i1 %t46, label %while.body8, label %while.end9
while.body8:
  %t47 = load ptr, ptr %t34
  %t48 = getelementptr i8, ptr %t47, i64 0
  %t49 = load i64, ptr %t48
  %t50 = icmp ult i64 0, %t49
  br i1 %t50, label %idx.ok11, label %idx.trap10
idx.trap10:
  call i64 @ruu_rt_check_index(i64 0, i64 %t49, ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 15, i32 15)
  br label %idx.ok11
idx.ok11:
  %t51 = getelementptr i8, ptr %t47, i64 16
  %t52 = load ptr, ptr %t51
  %t53 = mul i64 0, 8
  %t54 = getelementptr i8, ptr %t52, i64 %t53
  %t55 = load ptr, ptr %t54
  %t56 = call ptr @ruuh_dclone_struct$3aProxy(ptr %t55)
  store ptr %t56, ptr %t72
  %t73 = load ptr, ptr %t72
  %t74 = call ptr @ruuh_clone_struct$3aProxy(ptr %t73)
  %t90 = load ptr, ptr %t72
  %t91 = call ptr @ruuh_clone_struct$3aProxy(ptr %t90)
  %t92 = call i1 @ruuf_less(ptr %t74, ptr %t91)
  br i1 %t92, label %if.then12, label %if.else14
if.then12:
  %t93 = load i64, ptr %t44
  %t94 = sext i64 %t93 to i128
  %t95 = sext i64 1 to i128
  %t96 = add i128 %t94, %t95
  %t97 = icmp slt i128 %t96, -2147483648
  %t98 = icmp sgt i128 %t96, 2147483647
  %t99 = or i1 %t97, %t98
  br i1 %t99, label %int.slow15, label %int.fast16
int.slow15:
  %t100 = call i64 @ruu_rt_intop(i32 0, i64 %t93, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 16, i32 33)
  br label %int.end17
int.fast16:
  %t101 = trunc i128 %t96 to i64
  br label %int.end17
int.end17:
  %t102 = phi i64 [ %t100, %int.slow15 ], [ %t101, %int.fast16 ]
  store i64 %t102, ptr %t44
  br label %if.end13
if.else14:
  %t103 = load i64, ptr %t44
  %t104 = sext i64 %t103 to i128
  %t105 = sext i64 2 to i128
  %t106 = add i128 %t104, %t105
  %t107 = icmp slt i128 %t106, -2147483648
  %t108 = icmp sgt i128 %t106, 2147483647
  %t109 = or i1 %t107, %t108
  br i1 %t109, label %int.slow18, label %int.fast19
int.slow18:
  %t110 = call i64 @ruu_rt_intop(i32 0, i64 %t103, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 16, i32 57)
  br label %int.end20
int.fast19:
  %t111 = trunc i128 %t106 to i64
  br label %int.end20
int.end20:
  %t112 = phi i64 [ %t110, %int.slow18 ], [ %t111, %int.fast19 ]
  store i64 %t112, ptr %t44
  br label %if.end13
if.end13:
  %t113 = load i64, ptr %t43
  %t114 = sext i64 %t113 to i128
  %t115 = sext i64 1 to i128
  %t116 = add i128 %t114, %t115
  %t117 = icmp slt i128 %t116, -2147483648
  %t118 = icmp sgt i128 %t116, 2147483647
  %t119 = or i1 %t117, %t118
  br i1 %t119, label %int.slow21, label %int.fast22
int.slow21:
  %t120 = call i64 @ruu_rt_intop(i32 0, i64 %t113, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 17, i32 11)
  br label %int.end23
int.fast22:
  %t121 = trunc i128 %t116 to i64
  br label %int.end23
int.end23:
  %t122 = phi i64 [ %t120, %int.slow21 ], [ %t121, %int.fast22 ]
  store i64 %t122, ptr %t43
  %t123 = load ptr, ptr %t72
  call void @ruu_rt_free(ptr %t123)
  br label %while.cond7
while.end9:
  %t124 = load i64, ptr %t44
  %t125 = call ptr @ruu_rt_i64_to_string(i64 %t124, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0))
  %t126 = call ptr @ruu_rt_concat(ptr %t125, ptr getelementptr ([2 x i8], ptr @.str.2, i64 0, i64 0))
  call void @ruu_rt_free(ptr %t125)
  %t127 = load ptr, ptr %t34
  %t128 = getelementptr i8, ptr %t127, i64 0
  %t129 = load i64, ptr %t128
  %t130 = icmp ult i64 0, %t129
  br i1 %t130, label %idx.ok25, label %idx.trap24
idx.trap24:
  call i64 @ruu_rt_check_index(i64 0, i64 %t129, ptr getelementptr ([22 x i8], ptr @.str.0, i64 0, i64 0), i32 19, i32 18)
  br label %idx.ok25
idx.ok25:
  %t131 = getelementptr i8, ptr %t127, i64 16
  %t132 = load ptr, ptr %t131
  %t133 = mul i64 0, 8
  %t134 = getelementptr i8, ptr %t132, i64 %t133
  %t135 = load ptr, ptr %t134
  %t136 = getelementptr i8, ptr %t135, i64 32
  %t137 = load i64, ptr %t136
  %t138 = call ptr @ruu_rt_i64_to_string(i64 %t137, ptr getelementptr ([6 x i8], ptr @.str.3, i64 0, i64 0))
  %t139 = call ptr @ruu_rt_concat(ptr %t126, ptr %t138)
  call void @ruu_rt_free(ptr %t126)
  call void @ruu_rt_free(ptr %t138)
  call void @ruu_rt_print(ptr %t139)
  call void @ruu_rt_free(ptr %t139)
  %t140 = load ptr, ptr %t34
  call void @ruu_rt_vec_free_elems(ptr %t140)
  %t141 = load i32, ptr @ruu_call_depth
  %t142 = sub i32 %t141, 1
  store i32 %t142, ptr @ruu_call_depth
  ret void
}
@__main_argc_argv = hidden alias i32 (i32, ptr), ptr @main
define i32 @ruu_prog_main(i32 %argc, ptr %argv) {
entry:
  call void @ruu_rt_set_args(i32 %argc, ptr %argv)
  call void @ruu_init_globals()
  call void @ruuf_main()
  ret i32 0
}
define i32 @main(i32 %argc, ptr %argv) {
entry:
  %rc = call i32 @ruu_rt_main_on_big_stack(ptr @ruu_prog_main, i32 %argc, ptr %argv)
  ret i32 %rc
}
