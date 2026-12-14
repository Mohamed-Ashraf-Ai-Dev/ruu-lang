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

@ruug_gfx_fb$3a$3ablend_tables_ready_ready = internal thread_local global i1 false
@ruug_gfx_fb$3a$3ablend_tables_ready = internal thread_local global i1 0
@ruug_gfx_fb$3a$3alin_of_ready = internal thread_local global i1 false
@ruug_gfx_fb$3a$3alin_of = internal thread_local global ptr null
@ruug_gfx_fb$3a$3aenc_of_ready = internal thread_local global i1 false
@ruug_gfx_fb$3a$3aenc_of = internal thread_local global ptr null
@ruu_globals_initialized = internal thread_local global i1 false
@.str.0 = private unnamed_addr constant [11 x i8] c"gfx_fb.ruu\00"
@.str.1 = private unnamed_addr constant [6 x i8] c"int32\00"
@.str.2 = private unnamed_addr constant [7 x i8] c"uint32\00"
@.str.3 = private unnamed_addr constant [5 x i8] c"init\00"
@.str.4 = private unnamed_addr constant [67 x i8] c"module var 'gfx_fb::blend_tables_ready' read before initialization\00"
@.str.5 = private unnamed_addr constant [55 x i8] c"module var 'gfx_fb::lin_of' read before initialization\00"
@.str.6 = private unnamed_addr constant [55 x i8] c"module var 'gfx_fb::enc_of' read before initialization\00"
@.str.7 = private unnamed_addr constant [9 x i8] c"contract\00"
@.str.8 = private unnamed_addr constant [34 x i8] c"assert failed: condition is false\00"
@.str.9 = private unnamed_addr constant [96 x i8] c" !\22#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\5C]^_`abcdefghijklmnopqrstuvwxyz{|}~\00"
@.str.10 = private unnamed_addr constant [7 x i8] c"uint64\00"
@.str.11 = private unnamed_addr constant [3 x i8] c"P3\00"
@.str.12 = private unnamed_addr constant [2 x i8] c" \00"
@.str.13 = private unnamed_addr constant [4 x i8] c"255\00"
@.str.14 = private unnamed_addr constant [2 x i8] c"\0A\00"
@.str.15 = private unnamed_addr constant [20 x i8] c"gfx_fb_selftest.ruu\00"
@.str.16 = private unnamed_addr constant [4 x i8] c"ok \00"
@.str.17 = private unnamed_addr constant [6 x i8] c"FAIL \00"
@.str.18 = private unnamed_addr constant [22 x i8] c"rgba packs 0xRRGGBBAA\00"
@.str.19 = private unnamed_addr constant [9 x i8] c"channels\00"
@.str.20 = private unnamed_addr constant [13 x i8] c"blend opaque\00"
@.str.21 = private unnamed_addr constant [11 x i8] c"blend half\00"
@.str.22 = private unnamed_addr constant [11 x i8] c"blend none\00"
@.str.23 = private unnamed_addr constant [27 x i8] c"new canvas is opaque black\00"
@.str.24 = private unnamed_addr constant [12 x i8] c"rect inside\00"
@.str.25 = private unnamed_addr constant [11 x i8] c"rect edges\00"
@.str.26 = private unnamed_addr constant [16 x i8] c"outside reads 0\00"
@.str.27 = private unnamed_addr constant [23 x i8] c"rect cut by the canvas\00"
@.str.28 = private unnamed_addr constant [18 x i8] c"clip keeps inside\00"
@.str.29 = private unnamed_addr constant [22 x i8] c"clip protects outside\00"
@.str.30 = private unnamed_addr constant [35 x i8] c"horizontal line includes both ends\00"
@.str.31 = private unnamed_addr constant [24 x i8] c"vertical line backwards\00"
@.str.32 = private unnamed_addr constant [9 x i8] c"diagonal\00"
@.str.33 = private unnamed_addr constant [14 x i8] c"circle centre\00"
@.str.34 = private unnamed_addr constant [15 x i8] c"circle outside\00"
@.str.35 = private unnamed_addr constant [28 x i8] c"circle edge is anti-aliased\00"
@.str.36 = private unnamed_addr constant [16 x i8] c"ring has a hole\00"
@.str.37 = private unnamed_addr constant [22 x i8] c"round rect corner cut\00"
@.str.38 = private unnamed_addr constant [27 x i8] c"round rect middle and edge\00"
@.str.39 = private unnamed_addr constant [22 x i8] c"round rect rim hollow\00"
@.str.40 = private unnamed_addr constant [11 x i8] c"text width\00"
@.str.41 = private unnamed_addr constant [4 x i8] c"abc\00"
@.str.42 = private unnamed_addr constant [1 x i8] c"\00"
@.str.43 = private unnamed_addr constant [20 x i8] c"space draws nothing\00"
@.str.44 = private unnamed_addr constant [2 x i8] c"I\00"
@.str.45 = private unnamed_addr constant [48 x i8] c"glyph I lights some pixels, inside its 5x7 cell\00"
@.str.46 = private unnamed_addr constant [26 x i8] c"scale 2 doubles the glyph\00"
@.str.47 = private unnamed_addr constant [3 x i8] c"\C3\A9\00"
@.str.48 = private unnamed_addr constant [30 x i8] c"unknown character draws a box\00"
@.str.49 = private unnamed_addr constant [2 x i8] c"A\00"
@.str.50 = private unnamed_addr constant [2 x i8] c"B\00"
@.str.51 = private unnamed_addr constant [11 x i8] c"button ids\00"
@.str.52 = private unnamed_addr constant [26 x i8] c"hit testing, topmost wins\00"
@.str.53 = private unnamed_addr constant [17 x i8] c"press shows down\00"
@.str.54 = private unnamed_addr constant [46 x i8] c"press and release over the same button clicks\00"
@.str.55 = private unnamed_addr constant [23 x i8] c"sliding off un-presses\00"
@.str.56 = private unnamed_addr constant [27 x i8] c"sliding back presses again\00"
@.str.57 = private unnamed_addr constant [41 x i8] c"release away from the button is no click\00"
@.str.58 = private unnamed_addr constant [17 x i8] c"press on nothing\00"
@.str.59 = private unnamed_addr constant [2 x i8] c"x\00"
@.str.60 = private unnamed_addr constant [6 x i8] c"hello\00"
@.str.61 = private unnamed_addr constant [10 x i8] c"set_label\00"
@.str.62 = private unnamed_addr constant [8 x i8] c" failed\00"
@.elemfields.0 = private unnamed_addr constant [2 x i64] [i64 16, i64 0]
@.elemfields.1 = private unnamed_addr constant [2 x i64] [i64 32, i64 0]
define ptr @ruuh_ownclone_struct$3agfx_fb$3a$3aLabel(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 40)
  %t3021 = getelementptr i8, ptr %v, i64 0
  %t3022 = load i64, ptr %t3021
  %t3023 = getelementptr i8, ptr %out, i64 0
  store i64 %t3022, ptr %t3023
  %t3024 = getelementptr i8, ptr %v, i64 8
  %t3025 = load i64, ptr %t3024
  %t3026 = getelementptr i8, ptr %out, i64 8
  store i64 %t3025, ptr %t3026
  %t3027 = getelementptr i8, ptr %v, i64 16
  %t3028 = load ptr, ptr %t3027
  %t3029 = call ptr @ruu_rt_str_dup(ptr %t3028)
  %t3030 = getelementptr i8, ptr %out, i64 16
  store ptr %t3029, ptr %t3030
  %t3031 = getelementptr i8, ptr %v, i64 24
  %t3032 = load i64, ptr %t3031
  %t3033 = getelementptr i8, ptr %out, i64 24
  store i64 %t3032, ptr %t3033
  %t3034 = getelementptr i8, ptr %v, i64 32
  %t3035 = load i64, ptr %t3034
  %t3036 = getelementptr i8, ptr %out, i64 32
  store i64 %t3035, ptr %t3036
  ret ptr %out
}
define ptr @ruuh_ownclone_struct$3agfx_fb$3a$3aButton(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 56)
  %t3093 = getelementptr i8, ptr %v, i64 0
  %t3094 = load i64, ptr %t3093
  %t3095 = getelementptr i8, ptr %out, i64 0
  store i64 %t3094, ptr %t3095
  %t3096 = getelementptr i8, ptr %v, i64 8
  %t3097 = load i64, ptr %t3096
  %t3098 = getelementptr i8, ptr %out, i64 8
  store i64 %t3097, ptr %t3098
  %t3099 = getelementptr i8, ptr %v, i64 16
  %t3100 = load i64, ptr %t3099
  %t3101 = getelementptr i8, ptr %out, i64 16
  store i64 %t3100, ptr %t3101
  %t3102 = getelementptr i8, ptr %v, i64 24
  %t3103 = load i64, ptr %t3102
  %t3104 = getelementptr i8, ptr %out, i64 24
  store i64 %t3103, ptr %t3104
  %t3105 = getelementptr i8, ptr %v, i64 32
  %t3106 = load ptr, ptr %t3105
  %t3107 = call ptr @ruu_rt_str_dup(ptr %t3106)
  %t3108 = getelementptr i8, ptr %out, i64 32
  store ptr %t3107, ptr %t3108
  %t3109 = getelementptr i8, ptr %v, i64 40
  %t3110 = load i64, ptr %t3109
  %t3111 = getelementptr i8, ptr %out, i64 40
  store i64 %t3110, ptr %t3111
  %t3112 = getelementptr i8, ptr %v, i64 48
  %t3113 = load i1, ptr %t3112
  %t3114 = getelementptr i8, ptr %out, i64 48
  store i1 %t3113, ptr %t3114
  ret ptr %out
}
define ptr @ruuh_dclone_struct$3agfx_fb$3a$3aLabel(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 40)
  %t3162 = getelementptr i8, ptr %v, i64 0
  %t3163 = load i64, ptr %t3162
  %t3164 = getelementptr i8, ptr %out, i64 0
  store i64 %t3163, ptr %t3164
  %t3165 = getelementptr i8, ptr %v, i64 8
  %t3166 = load i64, ptr %t3165
  %t3167 = getelementptr i8, ptr %out, i64 8
  store i64 %t3166, ptr %t3167
  %t3168 = getelementptr i8, ptr %v, i64 16
  %t3169 = load ptr, ptr %t3168
  %t3170 = getelementptr i8, ptr %out, i64 16
  store ptr %t3169, ptr %t3170
  %t3171 = getelementptr i8, ptr %v, i64 24
  %t3172 = load i64, ptr %t3171
  %t3173 = getelementptr i8, ptr %out, i64 24
  store i64 %t3172, ptr %t3173
  %t3174 = getelementptr i8, ptr %v, i64 32
  %t3175 = load i64, ptr %t3174
  %t3176 = getelementptr i8, ptr %out, i64 32
  store i64 %t3175, ptr %t3176
  ret ptr %out
}
define ptr @ruuh_dclone_struct$3agfx_fb$3a$3aButton(ptr %v) {
entry:
  %out = call ptr @ruu_rt_alloc(i64 56)
  %t3356 = getelementptr i8, ptr %v, i64 0
  %t3357 = load i64, ptr %t3356
  %t3358 = getelementptr i8, ptr %out, i64 0
  store i64 %t3357, ptr %t3358
  %t3359 = getelementptr i8, ptr %v, i64 8
  %t3360 = load i64, ptr %t3359
  %t3361 = getelementptr i8, ptr %out, i64 8
  store i64 %t3360, ptr %t3361
  %t3362 = getelementptr i8, ptr %v, i64 16
  %t3363 = load i64, ptr %t3362
  %t3364 = getelementptr i8, ptr %out, i64 16
  store i64 %t3363, ptr %t3364
  %t3365 = getelementptr i8, ptr %v, i64 24
  %t3366 = load i64, ptr %t3365
  %t3367 = getelementptr i8, ptr %out, i64 24
  store i64 %t3366, ptr %t3367
  %t3368 = getelementptr i8, ptr %v, i64 32
  %t3369 = load ptr, ptr %t3368
  %t3370 = getelementptr i8, ptr %out, i64 32
  store ptr %t3369, ptr %t3370
  %t3371 = getelementptr i8, ptr %v, i64 40
  %t3372 = load i64, ptr %t3371
  %t3373 = getelementptr i8, ptr %out, i64 40
  store i64 %t3372, ptr %t3373
  %t3374 = getelementptr i8, ptr %v, i64 48
  %t3375 = load i1, ptr %t3374
  %t3376 = getelementptr i8, ptr %out, i64 48
  store i1 %t3375, ptr %t3376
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
  store i1 0, ptr @ruug_gfx_fb$3a$3ablend_tables_ready
  store i1 true, ptr @ruug_gfx_fb$3a$3ablend_tables_ready_ready
  %t2 = call ptr @ruu_rt_vec_new()
  store ptr %t2, ptr @ruug_gfx_fb$3a$3alin_of
  store i1 true, ptr @ruug_gfx_fb$3a$3alin_of_ready
  %t3 = call ptr @ruu_rt_vec_new()
  store ptr %t3, ptr @ruug_gfx_fb$3a$3aenc_of
  store i1 true, ptr @ruug_gfx_fb$3a$3aenc_of_ready
  ret void
}
define i64 @ruuf_gfx_fb$3a$3aimin(i64 %p_a, i64 %p_b) {
entry:
  %t13 = alloca i64
  %t14 = alloca i64
  %t4 = load i32, ptr @ruu_call_depth
  %t6 = icmp sge i32 %t4, 10000
  %t7 = call ptr @llvm.frameaddress.p0(i32 0)
  %t8 = load ptr, ptr @ruu_stack_limit
  %t9 = icmp ne ptr %t8, null
  %t10 = icmp ult ptr %t7, %t8
  %t11 = and i1 %t9, %t10
  %t12 = or i1 %t6, %t11
  br i1 %t12, label %stk.trap3, label %stk.ok4
stk.trap3:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 38, i32 1)
  unreachable
stk.ok4:
  %t5 = add i32 %t4, 1
  store i32 %t5, ptr @ruu_call_depth
  store i64 %p_a, ptr %t13
  store i64 %p_b, ptr %t14
  %t15 = load i64, ptr %t13
  %t16 = load i64, ptr %t14
  %t17 = icmp slt i64 %t15, %t16
  br i1 %t17, label %if.then5, label %if.end6
if.then5:
  %t18 = load i64, ptr %t13
  %t19 = load i32, ptr @ruu_call_depth
  %t20 = sub i32 %t19, 1
  store i32 %t20, ptr @ruu_call_depth
  ret i64 %t18
if.end6:
  %t21 = load i64, ptr %t14
  %t22 = load i32, ptr @ruu_call_depth
  %t23 = sub i32 %t22, 1
  store i32 %t23, ptr @ruu_call_depth
  ret i64 %t21
}
define i64 @ruuf_gfx_fb$3a$3aimax(i64 %p_a, i64 %p_b) {
entry:
  %t33 = alloca i64
  %t34 = alloca i64
  %t24 = load i32, ptr @ruu_call_depth
  %t26 = icmp sge i32 %t24, 10000
  %t27 = call ptr @llvm.frameaddress.p0(i32 0)
  %t28 = load ptr, ptr @ruu_stack_limit
  %t29 = icmp ne ptr %t28, null
  %t30 = icmp ult ptr %t27, %t28
  %t31 = and i1 %t29, %t30
  %t32 = or i1 %t26, %t31
  br i1 %t32, label %stk.trap7, label %stk.ok8
stk.trap7:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 43, i32 1)
  unreachable
stk.ok8:
  %t25 = add i32 %t24, 1
  store i32 %t25, ptr @ruu_call_depth
  store i64 %p_a, ptr %t33
  store i64 %p_b, ptr %t34
  %t35 = load i64, ptr %t33
  %t36 = load i64, ptr %t34
  %t37 = icmp sgt i64 %t35, %t36
  br i1 %t37, label %if.then9, label %if.end10
if.then9:
  %t38 = load i64, ptr %t33
  %t39 = load i32, ptr @ruu_call_depth
  %t40 = sub i32 %t39, 1
  store i32 %t40, ptr @ruu_call_depth
  ret i64 %t38
if.end10:
  %t41 = load i64, ptr %t34
  %t42 = load i32, ptr @ruu_call_depth
  %t43 = sub i32 %t42, 1
  store i32 %t43, ptr @ruu_call_depth
  ret i64 %t41
}
define i64 @ruuf_gfx_fb$3a$3aiabs(i64 %p_a) {
entry:
  %t53 = alloca i64
  %t44 = load i32, ptr @ruu_call_depth
  %t46 = icmp sge i32 %t44, 10000
  %t47 = call ptr @llvm.frameaddress.p0(i32 0)
  %t48 = load ptr, ptr @ruu_stack_limit
  %t49 = icmp ne ptr %t48, null
  %t50 = icmp ult ptr %t47, %t48
  %t51 = and i1 %t49, %t50
  %t52 = or i1 %t46, %t51
  br i1 %t52, label %stk.trap11, label %stk.ok12
stk.trap11:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 48, i32 1)
  unreachable
stk.ok12:
  %t45 = add i32 %t44, 1
  store i32 %t45, ptr @ruu_call_depth
  store i64 %p_a, ptr %t53
  %t54 = load i64, ptr %t53
  %t55 = icmp slt i64 %t54, 0
  br i1 %t55, label %if.then13, label %if.end14
if.then13:
  %t56 = load i64, ptr %t53
  %t57 = call i64 @ruu_rt_neg(i64 %t56, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 49, i32 21)
  %t58 = load i32, ptr @ruu_call_depth
  %t59 = sub i32 %t58, 1
  store i32 %t59, ptr @ruu_call_depth
  ret i64 %t57
if.end14:
  %t60 = load i64, ptr %t53
  %t61 = load i32, ptr @ruu_call_depth
  %t62 = sub i32 %t61, 1
  store i32 %t62, ptr @ruu_call_depth
  ret i64 %t60
}
define i64 @ruuf_gfx_fb$3a$3argba(i64 %p_r, i64 %p_g, i64 %p_b, i64 %p_a) {
entry:
  %t72 = alloca i64
  %t73 = alloca i64
  %t74 = alloca i64
  %t75 = alloca i64
  %t63 = load i32, ptr @ruu_call_depth
  %t65 = icmp sge i32 %t63, 10000
  %t66 = call ptr @llvm.frameaddress.p0(i32 0)
  %t67 = load ptr, ptr @ruu_stack_limit
  %t68 = icmp ne ptr %t67, null
  %t69 = icmp ult ptr %t66, %t67
  %t70 = and i1 %t68, %t69
  %t71 = or i1 %t65, %t70
  br i1 %t71, label %stk.trap15, label %stk.ok16
stk.trap15:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 55, i32 1)
  unreachable
stk.ok16:
  %t64 = add i32 %t63, 1
  store i32 %t64, ptr @ruu_call_depth
  store i64 %p_r, ptr %t72
  store i64 %p_g, ptr %t73
  store i64 %p_b, ptr %t74
  store i64 %p_a, ptr %t75
  %t76 = load i64, ptr %t72
  %t77 = and i64 %t76, 255
  %t78 = icmp uge i64 24, 32
  br i1 %t78, label %sh.slow17, label %sh.fast18
sh.slow17:
  %t79 = call i64 @ruu_rt_intop(i32 8, i64 %t77, i64 24, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 56, i32 21)
  br label %sh.end19
sh.fast18:
  %t80 = shl i64 %t77, 24
  %t81 = and i64 %t80, 4294967295
  br label %sh.end19
sh.end19:
  %t82 = phi i64 [ %t79, %sh.slow17 ], [ %t81, %sh.fast18 ]
  %t83 = load i64, ptr %t73
  %t84 = and i64 %t83, 255
  %t85 = icmp uge i64 16, 32
  br i1 %t85, label %sh.slow20, label %sh.fast21
sh.slow20:
  %t86 = call i64 @ruu_rt_intop(i32 8, i64 %t84, i64 16, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 56, i32 41)
  br label %sh.end22
sh.fast21:
  %t87 = shl i64 %t84, 16
  %t88 = and i64 %t87, 4294967295
  br label %sh.end22
sh.end22:
  %t89 = phi i64 [ %t86, %sh.slow20 ], [ %t88, %sh.fast21 ]
  %t90 = or i64 %t82, %t89
  %t91 = load i64, ptr %t74
  %t92 = and i64 %t91, 255
  %t93 = icmp uge i64 8, 32
  br i1 %t93, label %sh.slow23, label %sh.fast24
sh.slow23:
  %t94 = call i64 @ruu_rt_intop(i32 8, i64 %t92, i64 8, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 56, i32 61)
  br label %sh.end25
sh.fast24:
  %t95 = shl i64 %t92, 8
  %t96 = and i64 %t95, 4294967295
  br label %sh.end25
sh.end25:
  %t97 = phi i64 [ %t94, %sh.slow23 ], [ %t96, %sh.fast24 ]
  %t98 = or i64 %t90, %t97
  %t99 = load i64, ptr %t75
  %t100 = and i64 %t99, 255
  %t101 = or i64 %t98, %t100
  %t102 = load i32, ptr @ruu_call_depth
  %t103 = sub i32 %t102, 1
  store i32 %t103, ptr @ruu_call_depth
  ret i64 %t101
}
define i64 @ruuf_gfx_fb$3a$3argb(i64 %p_r, i64 %p_g, i64 %p_b) {
entry:
  %t113 = alloca i64
  %t114 = alloca i64
  %t115 = alloca i64
  %t104 = load i32, ptr @ruu_call_depth
  %t106 = icmp sge i32 %t104, 10000
  %t107 = call ptr @llvm.frameaddress.p0(i32 0)
  %t108 = load ptr, ptr @ruu_stack_limit
  %t109 = icmp ne ptr %t108, null
  %t110 = icmp ult ptr %t107, %t108
  %t111 = and i1 %t109, %t110
  %t112 = or i1 %t106, %t111
  br i1 %t112, label %stk.trap26, label %stk.ok27
stk.trap26:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 59, i32 1)
  unreachable
stk.ok27:
  %t105 = add i32 %t104, 1
  store i32 %t105, ptr @ruu_call_depth
  store i64 %p_r, ptr %t113
  store i64 %p_g, ptr %t114
  store i64 %p_b, ptr %t115
  %t116 = load i64, ptr %t113
  %t117 = load i64, ptr %t114
  %t118 = load i64, ptr %t115
  %t119 = call i64 @ruuf_gfx_fb$3a$3argba(i64 %t116, i64 %t117, i64 %t118, i64 255)
  %t120 = load i32, ptr @ruu_call_depth
  %t121 = sub i32 %t120, 1
  store i32 %t121, ptr @ruu_call_depth
  ret i64 %t119
}
define i64 @ruuf_gfx_fb$3a$3ared(i64 %p_c) {
entry:
  %t131 = alloca i64
  %t122 = load i32, ptr @ruu_call_depth
  %t124 = icmp sge i32 %t122, 10000
  %t125 = call ptr @llvm.frameaddress.p0(i32 0)
  %t126 = load ptr, ptr @ruu_stack_limit
  %t127 = icmp ne ptr %t126, null
  %t128 = icmp ult ptr %t125, %t126
  %t129 = and i1 %t127, %t128
  %t130 = or i1 %t124, %t129
  br i1 %t130, label %stk.trap28, label %stk.ok29
stk.trap28:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 63, i32 1)
  unreachable
stk.ok29:
  %t123 = add i32 %t122, 1
  store i32 %t123, ptr @ruu_call_depth
  store i64 %p_c, ptr %t131
  %t132 = load i64, ptr %t131
  %t133 = icmp uge i64 24, 32
  br i1 %t133, label %sh.slow30, label %sh.fast31
sh.slow30:
  %t134 = call i64 @ruu_rt_intop(i32 9, i64 %t132, i64 24, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 63, i32 45)
  br label %sh.end32
sh.fast31:
  %t135 = lshr i64 %t132, 24
  br label %sh.end32
sh.end32:
  %t136 = phi i64 [ %t134, %sh.slow30 ], [ %t135, %sh.fast31 ]
  %t137 = and i64 %t136, 255
  %t138 = load i32, ptr @ruu_call_depth
  %t139 = sub i32 %t138, 1
  store i32 %t139, ptr @ruu_call_depth
  ret i64 %t137
}
define i64 @ruuf_gfx_fb$3a$3agreen(i64 %p_c) {
entry:
  %t149 = alloca i64
  %t140 = load i32, ptr @ruu_call_depth
  %t142 = icmp sge i32 %t140, 10000
  %t143 = call ptr @llvm.frameaddress.p0(i32 0)
  %t144 = load ptr, ptr @ruu_stack_limit
  %t145 = icmp ne ptr %t144, null
  %t146 = icmp ult ptr %t143, %t144
  %t147 = and i1 %t145, %t146
  %t148 = or i1 %t142, %t147
  br i1 %t148, label %stk.trap33, label %stk.ok34
stk.trap33:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 64, i32 1)
  unreachable
stk.ok34:
  %t141 = add i32 %t140, 1
  store i32 %t141, ptr @ruu_call_depth
  store i64 %p_c, ptr %t149
  %t150 = load i64, ptr %t149
  %t151 = icmp uge i64 16, 32
  br i1 %t151, label %sh.slow35, label %sh.fast36
sh.slow35:
  %t152 = call i64 @ruu_rt_intop(i32 9, i64 %t150, i64 16, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 64, i32 47)
  br label %sh.end37
sh.fast36:
  %t153 = lshr i64 %t150, 16
  br label %sh.end37
sh.end37:
  %t154 = phi i64 [ %t152, %sh.slow35 ], [ %t153, %sh.fast36 ]
  %t155 = and i64 %t154, 255
  %t156 = load i32, ptr @ruu_call_depth
  %t157 = sub i32 %t156, 1
  store i32 %t157, ptr @ruu_call_depth
  ret i64 %t155
}
define i64 @ruuf_gfx_fb$3a$3ablue(i64 %p_c) {
entry:
  %t167 = alloca i64
  %t158 = load i32, ptr @ruu_call_depth
  %t160 = icmp sge i32 %t158, 10000
  %t161 = call ptr @llvm.frameaddress.p0(i32 0)
  %t162 = load ptr, ptr @ruu_stack_limit
  %t163 = icmp ne ptr %t162, null
  %t164 = icmp ult ptr %t161, %t162
  %t165 = and i1 %t163, %t164
  %t166 = or i1 %t160, %t165
  br i1 %t166, label %stk.trap38, label %stk.ok39
stk.trap38:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 65, i32 1)
  unreachable
stk.ok39:
  %t159 = add i32 %t158, 1
  store i32 %t159, ptr @ruu_call_depth
  store i64 %p_c, ptr %t167
  %t168 = load i64, ptr %t167
  %t169 = icmp uge i64 8, 32
  br i1 %t169, label %sh.slow40, label %sh.fast41
sh.slow40:
  %t170 = call i64 @ruu_rt_intop(i32 9, i64 %t168, i64 8, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 65, i32 46)
  br label %sh.end42
sh.fast41:
  %t171 = lshr i64 %t168, 8
  br label %sh.end42
sh.end42:
  %t172 = phi i64 [ %t170, %sh.slow40 ], [ %t171, %sh.fast41 ]
  %t173 = and i64 %t172, 255
  %t174 = load i32, ptr @ruu_call_depth
  %t175 = sub i32 %t174, 1
  store i32 %t175, ptr @ruu_call_depth
  ret i64 %t173
}
define i64 @ruuf_gfx_fb$3a$3aalpha(i64 %p_c) {
entry:
  %t185 = alloca i64
  %t176 = load i32, ptr @ruu_call_depth
  %t178 = icmp sge i32 %t176, 10000
  %t179 = call ptr @llvm.frameaddress.p0(i32 0)
  %t180 = load ptr, ptr @ruu_stack_limit
  %t181 = icmp ne ptr %t180, null
  %t182 = icmp ult ptr %t179, %t180
  %t183 = and i1 %t181, %t182
  %t184 = or i1 %t178, %t183
  br i1 %t184, label %stk.trap43, label %stk.ok44
stk.trap43:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 66, i32 1)
  unreachable
stk.ok44:
  %t177 = add i32 %t176, 1
  store i32 %t177, ptr @ruu_call_depth
  store i64 %p_c, ptr %t185
  %t186 = load i64, ptr %t185
  %t187 = and i64 %t186, 255
  %t188 = load i32, ptr @ruu_call_depth
  %t189 = sub i32 %t188, 1
  store i32 %t189, ptr @ruu_call_depth
  ret i64 %t187
}
define i64 @ruuf_gfx_fb$3a$3awith_alpha(i64 %p_c, i64 %p_a) {
entry:
  %t199 = alloca i64
  %t200 = alloca i64
  %t190 = load i32, ptr @ruu_call_depth
  %t192 = icmp sge i32 %t190, 10000
  %t193 = call ptr @llvm.frameaddress.p0(i32 0)
  %t194 = load ptr, ptr @ruu_stack_limit
  %t195 = icmp ne ptr %t194, null
  %t196 = icmp ult ptr %t193, %t194
  %t197 = and i1 %t195, %t196
  %t198 = or i1 %t192, %t197
  br i1 %t198, label %stk.trap45, label %stk.ok46
stk.trap45:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 69, i32 1)
  unreachable
stk.ok46:
  %t191 = add i32 %t190, 1
  store i32 %t191, ptr @ruu_call_depth
  store i64 %p_c, ptr %t199
  store i64 %p_a, ptr %t200
  %t201 = load i64, ptr %t199
  %t202 = and i64 %t201, 4294967040
  %t203 = load i64, ptr %t200
  %t204 = and i64 %t203, 255
  %t205 = or i64 %t202, %t204
  %t206 = load i32, ptr @ruu_call_depth
  %t207 = sub i32 %t206, 1
  store i32 %t207, ptr @ruu_call_depth
  ret i64 %t205
}
define void @ruuf_gfx_fb$3a$3abuild_blend_tables() {
entry:
  %t221 = alloca i64
  %t227 = alloca double
  %t230 = alloca double
  %t259 = alloca i64
  %t265 = alloca double
  %t268 = alloca double
  %t208 = load i32, ptr @ruu_call_depth
  %t210 = icmp sge i32 %t208, 10000
  %t211 = call ptr @llvm.frameaddress.p0(i32 0)
  %t212 = load ptr, ptr @ruu_stack_limit
  %t213 = icmp ne ptr %t212, null
  %t214 = icmp ult ptr %t211, %t212
  %t215 = and i1 %t213, %t214
  %t216 = or i1 %t210, %t215
  br i1 %t216, label %stk.trap47, label %stk.ok48
stk.trap47:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 82, i32 1)
  unreachable
stk.ok48:
  %t209 = add i32 %t208, 1
  store i32 %t209, ptr @ruu_call_depth
  %t217 = load i1, ptr @ruug_gfx_fb$3a$3ablend_tables_ready_ready
  br i1 %t217, label %undefined49, label %undefined50
undefined50:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 83, i32 6, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([67 x i8], ptr @.str.4, i64 0, i64 0))
  unreachable
undefined49:
  %t218 = load i1, ptr @ruug_gfx_fb$3a$3ablend_tables_ready
  br i1 %t218, label %if.then51, label %if.end52
if.then51:
  %t219 = load i32, ptr @ruu_call_depth
  %t220 = sub i32 %t219, 1
  store i32 %t220, ptr @ruu_call_depth
  ret void
if.end52:
  store i64 0, ptr %t221
  br label %while.cond53
while.cond53:
  %t222 = load i64, ptr %t221
  %t223 = icmp ult i64 %t222, 256
  br i1 %t223, label %while.body54, label %while.end55
while.body54:
  %t224 = load i64, ptr %t221
  %t225 = uitofp i64 %t224 to double
  %t226 = fdiv double %t225, bitcast (i64 4643176031446892544 to double)
  store double %t226, ptr %t227
  %t228 = load double, ptr %t227
  %t229 = fdiv double %t228, bitcast (i64 4623462931452961751 to double)
  store double %t229, ptr %t230
  %t231 = load double, ptr %t227
  %t232 = fcmp ogt double %t231, bitcast (i64 4585990280393462802 to double)
  br i1 %t232, label %if.then56, label %if.end57
if.then56:
  %t233 = load double, ptr %t227
  %t234 = fadd double %t233, bitcast (i64 4588087156379966505 to double)
  %t235 = fdiv double %t234, bitcast (i64 4607430116779522785 to double)
  %t236 = call double @ruu_std_pow_float(double %t235, double bitcast (i64 4612586738352862003 to double), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 88, i32 26)
  store double %t236, ptr %t230
  br label %if.end57
if.end57:
  %t237 = load i1, ptr @ruug_gfx_fb$3a$3alin_of_ready
  br i1 %t237, label %undefined58, label %undefined59
undefined59:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 89, i32 5, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([55 x i8], ptr @.str.5, i64 0, i64 0))
  unreachable
undefined58:
  %t238 = load ptr, ptr @ruug_gfx_fb$3a$3alin_of
  %t239 = load double, ptr %t230
  %t240 = fmul double %t239, bitcast (i64 4679239875398991872 to double)
  %t241 = fadd double %t240, bitcast (i64 4602678819172646912 to double)
  %t242 = fcmp oge double %t241, 0x0000000000000000
  %t243 = fcmp olt double %t241, 0x41F0000000000000
  %t244 = and i1 %t242, %t243
  br i1 %t244, label %f2i.fast61, label %f2i.slow60
f2i.slow60:
  %t245 = call i64 @ruu_rt_f64_to_int(double %t241, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 89, i32 37)
  br label %f2i.end62
f2i.fast61:
  %t246 = fptoui double %t241 to i64
  br label %f2i.end62
f2i.end62:
  %t247 = phi i64 [ %t245, %f2i.slow60 ], [ %t246, %f2i.fast61 ]
  %t248 = call ptr @ruu_rt_vec_push_slot(ptr %t238)
  store i64 %t247, ptr %t248
  %t249 = load i64, ptr %t221
  %t250 = zext i64 %t249 to i128
  %t251 = zext i64 1 to i128
  %t252 = add i128 %t250, %t251
  %t253 = icmp slt i128 %t252, 0
  %t254 = icmp sgt i128 %t252, 4294967295
  %t255 = or i1 %t253, %t254
  br i1 %t255, label %int.slow63, label %int.fast64
int.slow63:
  %t256 = call i64 @ruu_rt_intop(i32 0, i64 %t249, i64 1, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 90, i32 7)
  br label %int.end65
int.fast64:
  %t257 = trunc i128 %t252 to i64
  br label %int.end65
int.end65:
  %t258 = phi i64 [ %t256, %int.slow63 ], [ %t257, %int.fast64 ]
  store i64 %t258, ptr %t221
  br label %while.cond53
while.end55:
  store i64 0, ptr %t259
  br label %while.cond66
while.cond66:
  %t260 = load i64, ptr %t259
  %t261 = icmp ult i64 %t260, 4096
  br i1 %t261, label %while.body67, label %while.end68
while.body67:
  %t262 = load i64, ptr %t259
  %t263 = uitofp i64 %t262 to double
  %t264 = fdiv double %t263, bitcast (i64 4661223415305207808 to double)
  store double %t264, ptr %t265
  %t266 = load double, ptr %t265
  %t267 = fmul double %t266, bitcast (i64 4623462931452961751 to double)
  store double %t267, ptr %t268
  %t269 = load double, ptr %t265
  %t270 = fcmp ogt double %t269, bitcast (i64 4569365555819558681 to double)
  br i1 %t270, label %if.then69, label %if.end70
if.then69:
  %t271 = load double, ptr %t265
  %t272 = call double @ruu_std_pow_float(double %t271, double bitcast (i64 4601177619296856747 to double), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 96, i32 36)
  %t273 = fmul double bitcast (i64 4607430116779522785 to double), %t272
  %t274 = fsub double %t273, bitcast (i64 4588087156379966505 to double)
  store double %t274, ptr %t268
  br label %if.end70
if.end70:
  %t275 = load i1, ptr @ruug_gfx_fb$3a$3aenc_of_ready
  br i1 %t275, label %undefined71, label %undefined72
undefined72:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 97, i32 5, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([55 x i8], ptr @.str.6, i64 0, i64 0))
  unreachable
undefined71:
  %t276 = load ptr, ptr @ruug_gfx_fb$3a$3aenc_of
  %t277 = load double, ptr %t268
  %t278 = fmul double %t277, bitcast (i64 4643176031446892544 to double)
  %t279 = fadd double %t278, bitcast (i64 4602678819172646912 to double)
  %t280 = fcmp oge double %t279, 0x0000000000000000
  %t281 = fcmp olt double %t279, 0x41F0000000000000
  %t282 = and i1 %t280, %t281
  br i1 %t282, label %f2i.fast74, label %f2i.slow73
f2i.slow73:
  %t283 = call i64 @ruu_rt_f64_to_int(double %t279, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 97, i32 35)
  br label %f2i.end75
f2i.fast74:
  %t284 = fptoui double %t279 to i64
  br label %f2i.end75
f2i.end75:
  %t285 = phi i64 [ %t283, %f2i.slow73 ], [ %t284, %f2i.fast74 ]
  %t286 = call ptr @ruu_rt_vec_push_slot(ptr %t276)
  store i64 %t285, ptr %t286
  %t287 = load i64, ptr %t259
  %t288 = zext i64 %t287 to i128
  %t289 = zext i64 1 to i128
  %t290 = add i128 %t288, %t289
  %t291 = icmp slt i128 %t290, 0
  %t292 = icmp sgt i128 %t290, 4294967295
  %t293 = or i1 %t291, %t292
  br i1 %t293, label %int.slow76, label %int.fast77
int.slow76:
  %t294 = call i64 @ruu_rt_intop(i32 0, i64 %t287, i64 1, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 98, i32 7)
  br label %int.end78
int.fast77:
  %t295 = trunc i128 %t290 to i64
  br label %int.end78
int.end78:
  %t296 = phi i64 [ %t294, %int.slow76 ], [ %t295, %int.fast77 ]
  store i64 %t296, ptr %t259
  br label %while.cond66
while.end68:
  store i1 1, ptr @ruug_gfx_fb$3a$3ablend_tables_ready
  %t297 = load i32, ptr @ruu_call_depth
  %t298 = sub i32 %t297, 1
  store i32 %t298, ptr @ruu_call_depth
  ret void
}
define i64 @ruuf_gfx_fb$3a$3amix_channel(i64 %p_s, i64 %p_d, i64 %p_a) {
entry:
  %t308 = alloca i64
  %t309 = alloca i64
  %t310 = alloca i64
  %t385 = alloca i64
  %t299 = load i32, ptr @ruu_call_depth
  %t301 = icmp sge i32 %t299, 10000
  %t302 = call ptr @llvm.frameaddress.p0(i32 0)
  %t303 = load ptr, ptr @ruu_stack_limit
  %t304 = icmp ne ptr %t303, null
  %t305 = icmp ult ptr %t302, %t303
  %t306 = and i1 %t304, %t305
  %t307 = or i1 %t301, %t306
  br i1 %t307, label %stk.trap79, label %stk.ok80
stk.trap79:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 104, i32 1)
  unreachable
stk.ok80:
  %t300 = add i32 %t299, 1
  store i32 %t300, ptr @ruu_call_depth
  store i64 %p_s, ptr %t308
  store i64 %p_d, ptr %t309
  store i64 %p_a, ptr %t310
  %t311 = load i1, ptr @ruug_gfx_fb$3a$3alin_of_ready
  br i1 %t311, label %undefined81, label %undefined82
undefined82:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 12, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([55 x i8], ptr @.str.5, i64 0, i64 0))
  unreachable
undefined81:
  %t312 = load ptr, ptr @ruug_gfx_fb$3a$3alin_of
  %t313 = load i64, ptr %t308
  %t314 = getelementptr i8, ptr %t312, i64 0
  %t315 = load i64, ptr %t314
  %t316 = icmp ult i64 %t313, %t315
  br i1 %t316, label %idx.ok84, label %idx.trap83
idx.trap83:
  call i64 @ruu_rt_check_index(i64 %t313, i64 %t315, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 18)
  br label %idx.ok84
idx.ok84:
  %t317 = getelementptr i8, ptr %t312, i64 16
  %t318 = load ptr, ptr %t317
  %t319 = mul i64 %t313, 8
  %t320 = getelementptr i8, ptr %t318, i64 %t319
  %t321 = load i64, ptr %t320
  %t322 = load i64, ptr %t310
  %t323 = zext i64 %t321 to i128
  %t324 = zext i64 %t322 to i128
  %t325 = mul i128 %t323, %t324
  %t326 = icmp ult i128 %t325, 0
  %t327 = icmp ugt i128 %t325, 4294967295
  %t328 = or i1 %t326, %t327
  br i1 %t328, label %int.slow85, label %int.fast86
int.slow85:
  %t329 = call i64 @ruu_rt_intop(i32 2, i64 %t321, i64 %t322, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 22)
  br label %int.end87
int.fast86:
  %t330 = trunc i128 %t325 to i64
  br label %int.end87
int.end87:
  %t331 = phi i64 [ %t329, %int.slow85 ], [ %t330, %int.fast86 ]
  %t332 = load i1, ptr @ruug_gfx_fb$3a$3alin_of_ready
  br i1 %t332, label %undefined88, label %undefined89
undefined89:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 28, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([55 x i8], ptr @.str.5, i64 0, i64 0))
  unreachable
undefined88:
  %t333 = load ptr, ptr @ruug_gfx_fb$3a$3alin_of
  %t334 = load i64, ptr %t309
  %t335 = getelementptr i8, ptr %t333, i64 0
  %t336 = load i64, ptr %t335
  %t337 = icmp ult i64 %t334, %t336
  br i1 %t337, label %idx.ok91, label %idx.trap90
idx.trap90:
  call i64 @ruu_rt_check_index(i64 %t334, i64 %t336, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 34)
  br label %idx.ok91
idx.ok91:
  %t338 = getelementptr i8, ptr %t333, i64 16
  %t339 = load ptr, ptr %t338
  %t340 = mul i64 %t334, 8
  %t341 = getelementptr i8, ptr %t339, i64 %t340
  %t342 = load i64, ptr %t341
  %t343 = load i64, ptr %t310
  %t344 = zext i64 255 to i128
  %t345 = zext i64 %t343 to i128
  %t346 = sub i128 %t344, %t345
  %t347 = icmp slt i128 %t346, 0
  %t348 = icmp sgt i128 %t346, 4294967295
  %t349 = or i1 %t347, %t348
  br i1 %t349, label %int.slow92, label %int.fast93
int.slow92:
  %t350 = call i64 @ruu_rt_intop(i32 1, i64 255, i64 %t343, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 45)
  br label %int.end94
int.fast93:
  %t351 = trunc i128 %t346 to i64
  br label %int.end94
int.end94:
  %t352 = phi i64 [ %t350, %int.slow92 ], [ %t351, %int.fast93 ]
  %t353 = zext i64 %t342 to i128
  %t354 = zext i64 %t352 to i128
  %t355 = mul i128 %t353, %t354
  %t356 = icmp ult i128 %t355, 0
  %t357 = icmp ugt i128 %t355, 4294967295
  %t358 = or i1 %t356, %t357
  br i1 %t358, label %int.slow95, label %int.fast96
int.slow95:
  %t359 = call i64 @ruu_rt_intop(i32 2, i64 %t342, i64 %t352, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 38)
  br label %int.end97
int.fast96:
  %t360 = trunc i128 %t355 to i64
  br label %int.end97
int.end97:
  %t361 = phi i64 [ %t359, %int.slow95 ], [ %t360, %int.fast96 ]
  %t362 = zext i64 %t331 to i128
  %t363 = zext i64 %t361 to i128
  %t364 = add i128 %t362, %t363
  %t365 = icmp slt i128 %t364, 0
  %t366 = icmp sgt i128 %t364, 4294967295
  %t367 = or i1 %t365, %t366
  br i1 %t367, label %int.slow98, label %int.fast99
int.slow98:
  %t368 = call i64 @ruu_rt_intop(i32 0, i64 %t331, i64 %t361, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 26)
  br label %int.end100
int.fast99:
  %t369 = trunc i128 %t364 to i64
  br label %int.end100
int.end100:
  %t370 = phi i64 [ %t368, %int.slow98 ], [ %t369, %int.fast99 ]
  %t371 = zext i64 %t370 to i128
  %t372 = zext i64 127 to i128
  %t373 = add i128 %t371, %t372
  %t374 = icmp slt i128 %t373, 0
  %t375 = icmp sgt i128 %t373, 4294967295
  %t376 = or i1 %t374, %t375
  br i1 %t376, label %int.slow101, label %int.fast102
int.slow101:
  %t377 = call i64 @ruu_rt_intop(i32 0, i64 %t370, i64 127, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 50)
  br label %int.end103
int.fast102:
  %t378 = trunc i128 %t373 to i64
  br label %int.end103
int.end103:
  %t379 = phi i64 [ %t377, %int.slow101 ], [ %t378, %int.fast102 ]
  %t381 = icmp eq i64 255, 0
  %t380 = or i1 %t381, false
  br i1 %t380, label %div.slow104, label %div.fast105
div.slow104:
  %t382 = call i64 @ruu_rt_intop(i32 3, i64 %t379, i64 255, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 105, i32 57)
  br label %div.end106
div.fast105:
  %t383 = udiv i64 %t379, 255
  br label %div.end106
div.end106:
  %t384 = phi i64 [ %t382, %div.slow104 ], [ %t383, %div.fast105 ]
  store i64 %t384, ptr %t385
  %t386 = load i1, ptr @ruug_gfx_fb$3a$3aenc_of_ready
  br i1 %t386, label %undefined107, label %undefined108
undefined108:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 106, i32 10, ptr getelementptr ([5 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([55 x i8], ptr @.str.6, i64 0, i64 0))
  unreachable
undefined107:
  %t387 = load ptr, ptr @ruug_gfx_fb$3a$3aenc_of
  %t388 = load i64, ptr %t385
  %t389 = icmp uge i64 4, 32
  br i1 %t389, label %sh.slow109, label %sh.fast110
sh.slow109:
  %t390 = call i64 @ruu_rt_intop(i32 9, i64 %t388, i64 4, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 106, i32 19)
  br label %sh.end111
sh.fast110:
  %t391 = lshr i64 %t388, 4
  br label %sh.end111
sh.end111:
  %t392 = phi i64 [ %t390, %sh.slow109 ], [ %t391, %sh.fast110 ]
  %t393 = getelementptr i8, ptr %t387, i64 0
  %t394 = load i64, ptr %t393
  %t395 = icmp ult i64 %t392, %t394
  br i1 %t395, label %idx.ok113, label %idx.trap112
idx.trap112:
  call i64 @ruu_rt_check_index(i64 %t392, i64 %t394, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 106, i32 16)
  br label %idx.ok113
idx.ok113:
  %t396 = getelementptr i8, ptr %t387, i64 16
  %t397 = load ptr, ptr %t396
  %t398 = mul i64 %t392, 8
  %t399 = getelementptr i8, ptr %t397, i64 %t398
  %t400 = load i64, ptr %t399
  %t401 = load i32, ptr @ruu_call_depth
  %t402 = sub i32 %t401, 1
  store i32 %t402, ptr @ruu_call_depth
  ret i64 %t400
}
define i64 @ruuf_gfx_fb$3a$3ablend(i64 %p_dst, i64 %p_src, i64 %p_cover) {
entry:
  %t412 = alloca i64
  %t413 = alloca i64
  %t414 = alloca i64
  %t441 = alloca i64
  %t403 = load i32, ptr @ruu_call_depth
  %t405 = icmp sge i32 %t403, 10000
  %t406 = call ptr @llvm.frameaddress.p0(i32 0)
  %t407 = load ptr, ptr @ruu_stack_limit
  %t408 = icmp ne ptr %t407, null
  %t409 = icmp ult ptr %t406, %t407
  %t410 = and i1 %t408, %t409
  %t411 = or i1 %t405, %t410
  br i1 %t411, label %stk.trap114, label %stk.ok115
stk.trap114:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 111, i32 1)
  unreachable
stk.ok115:
  %t404 = add i32 %t403, 1
  store i32 %t404, ptr @ruu_call_depth
  store i64 %p_dst, ptr %t412
  store i64 %p_src, ptr %t413
  store i64 %p_cover, ptr %t414
  %t415 = load i64, ptr %t413
  %t416 = call i64 @ruuf_gfx_fb$3a$3aalpha(i64 %t415)
  %t417 = load i64, ptr %t414
  %t418 = zext i64 %t416 to i128
  %t419 = zext i64 %t417 to i128
  %t420 = mul i128 %t418, %t419
  %t421 = icmp ult i128 %t420, 0
  %t422 = icmp ugt i128 %t420, 4294967295
  %t423 = or i1 %t421, %t422
  br i1 %t423, label %int.slow116, label %int.fast117
int.slow116:
  %t424 = call i64 @ruu_rt_intop(i32 2, i64 %t416, i64 %t417, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 112, i32 23)
  br label %int.end118
int.fast117:
  %t425 = trunc i128 %t420 to i64
  br label %int.end118
int.end118:
  %t426 = phi i64 [ %t424, %int.slow116 ], [ %t425, %int.fast117 ]
  %t427 = zext i64 %t426 to i128
  %t428 = zext i64 127 to i128
  %t429 = add i128 %t427, %t428
  %t430 = icmp slt i128 %t429, 0
  %t431 = icmp sgt i128 %t429, 4294967295
  %t432 = or i1 %t430, %t431
  br i1 %t432, label %int.slow119, label %int.fast120
int.slow119:
  %t433 = call i64 @ruu_rt_intop(i32 0, i64 %t426, i64 127, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 112, i32 31)
  br label %int.end121
int.fast120:
  %t434 = trunc i128 %t429 to i64
  br label %int.end121
int.end121:
  %t435 = phi i64 [ %t433, %int.slow119 ], [ %t434, %int.fast120 ]
  %t437 = icmp eq i64 255, 0
  %t436 = or i1 %t437, false
  br i1 %t436, label %div.slow122, label %div.fast123
div.slow122:
  %t438 = call i64 @ruu_rt_intop(i32 3, i64 %t435, i64 255, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 112, i32 38)
  br label %div.end124
div.fast123:
  %t439 = udiv i64 %t435, 255
  br label %div.end124
div.end124:
  %t440 = phi i64 [ %t438, %div.slow122 ], [ %t439, %div.fast123 ]
  store i64 %t440, ptr %t441
  %t442 = load i64, ptr %t441
  %t443 = icmp uge i64 %t442, 255
  br i1 %t443, label %if.then125, label %if.end126
if.then125:
  %t444 = load i64, ptr %t413
  %t445 = or i64 %t444, 255
  %t446 = load i32, ptr @ruu_call_depth
  %t447 = sub i32 %t446, 1
  store i32 %t447, ptr @ruu_call_depth
  ret i64 %t445
if.end126:
  %t448 = load i64, ptr %t441
  %t449 = icmp eq i64 %t448, 0
  br i1 %t449, label %if.then127, label %if.end128
if.then127:
  %t450 = load i64, ptr %t412
  %t451 = load i32, ptr @ruu_call_depth
  %t452 = sub i32 %t451, 1
  store i32 %t452, ptr @ruu_call_depth
  ret i64 %t450
if.end128:
  call void @ruuf_gfx_fb$3a$3abuild_blend_tables()
  %t453 = load i64, ptr %t413
  %t454 = call i64 @ruuf_gfx_fb$3a$3ared(i64 %t453)
  %t455 = load i64, ptr %t412
  %t456 = call i64 @ruuf_gfx_fb$3a$3ared(i64 %t455)
  %t457 = load i64, ptr %t441
  %t458 = call i64 @ruuf_gfx_fb$3a$3amix_channel(i64 %t454, i64 %t456, i64 %t457)
  %t459 = load i64, ptr %t413
  %t460 = call i64 @ruuf_gfx_fb$3a$3agreen(i64 %t459)
  %t461 = load i64, ptr %t412
  %t462 = call i64 @ruuf_gfx_fb$3a$3agreen(i64 %t461)
  %t463 = load i64, ptr %t441
  %t464 = call i64 @ruuf_gfx_fb$3a$3amix_channel(i64 %t460, i64 %t462, i64 %t463)
  %t465 = load i64, ptr %t413
  %t466 = call i64 @ruuf_gfx_fb$3a$3ablue(i64 %t465)
  %t467 = load i64, ptr %t412
  %t468 = call i64 @ruuf_gfx_fb$3a$3ablue(i64 %t467)
  %t469 = load i64, ptr %t441
  %t470 = call i64 @ruuf_gfx_fb$3a$3amix_channel(i64 %t466, i64 %t468, i64 %t469)
  %t471 = call i64 @ruuf_gfx_fb$3a$3argb(i64 %t458, i64 %t464, i64 %t470)
  %t472 = load i32, ptr @ruu_call_depth
  %t473 = sub i32 %t472, 1
  store i32 %t473, ptr @ruu_call_depth
  ret i64 %t471
}
define ptr @ruuf_gfx_fb$3a$3anew_canvas(i64 %p_w, i64 %p_h) {
entry:
  %t483 = alloca i64
  %t484 = alloca i64
  %t474 = load i32, ptr @ruu_call_depth
  %t476 = icmp sge i32 %t474, 10000
  %t477 = call ptr @llvm.frameaddress.p0(i32 0)
  %t478 = load ptr, ptr @ruu_stack_limit
  %t479 = icmp ne ptr %t478, null
  %t480 = icmp ult ptr %t477, %t478
  %t481 = and i1 %t479, %t480
  %t482 = or i1 %t476, %t481
  br i1 %t482, label %stk.trap129, label %stk.ok130
stk.trap129:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 121, i32 1)
  unreachable
stk.ok130:
  %t475 = add i32 %t474, 1
  store i32 %t475, ptr @ruu_call_depth
  store i64 %p_w, ptr %t483
  store i64 %p_h, ptr %t484
  %t485 = load i64, ptr %t483
  %t486 = icmp sgt i64 %t485, 0
  br i1 %t486, label %logic.rhs131, label %logic.end132
logic.rhs131:
  %t487 = load i64, ptr %t484
  %t488 = icmp sgt i64 %t487, 0
  br label %logic.end132
logic.end132:
  %t489 = phi i1 [ 0, %stk.ok130 ], [ %t488, %logic.rhs131 ]
  br i1 %t489, label %logic.rhs133, label %logic.end134
logic.rhs133:
  %t490 = load i64, ptr %t483
  %t491 = icmp sle i64 %t490, 8192
  br label %logic.end134
logic.end134:
  %t492 = phi i1 [ 0, %logic.end132 ], [ %t491, %logic.rhs133 ]
  br i1 %t492, label %logic.rhs135, label %logic.end136
logic.rhs135:
  %t493 = load i64, ptr %t484
  %t494 = icmp sle i64 %t493, 8192
  br label %logic.end136
logic.end136:
  %t495 = phi i1 [ 0, %logic.end134 ], [ %t494, %logic.rhs135 ]
  br i1 %t495, label %assert.ok137, label %assert.bad138
assert.bad138:
  call void @ruu_rt_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 122, i32 3, ptr getelementptr ([9 x i8], ptr @.str.7, i64 0, i64 0), ptr getelementptr ([34 x i8], ptr @.str.8, i64 0, i64 0))
  unreachable
assert.ok137:
  %t496 = load i64, ptr %t483
  %t497 = load i64, ptr %t484
  call void @ruu_std_wasm_fb_init(i64 %t496, i64 %t497, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 123, i32 3)
  call void @ruu_std_wasm_fb_fill(i64 255, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 124, i32 3)
  %t498 = call ptr @ruu_rt_alloc(i64 48)
  %t499 = load i64, ptr %t483
  %t500 = getelementptr i8, ptr %t498, i64 0
  store i64 %t499, ptr %t500
  %t501 = load i64, ptr %t484
  %t502 = getelementptr i8, ptr %t498, i64 8
  store i64 %t501, ptr %t502
  %t503 = getelementptr i8, ptr %t498, i64 16
  store i64 0, ptr %t503
  %t504 = getelementptr i8, ptr %t498, i64 24
  store i64 0, ptr %t504
  %t505 = load i64, ptr %t483
  %t506 = getelementptr i8, ptr %t498, i64 32
  store i64 %t505, ptr %t506
  %t507 = load i64, ptr %t484
  %t508 = getelementptr i8, ptr %t498, i64 40
  store i64 %t507, ptr %t508
  %t509 = load i32, ptr @ruu_call_depth
  %t510 = sub i32 %t509, 1
  store i32 %t510, ptr @ruu_call_depth
  ret ptr %t498
}
define i64 @ruuf_gfx_fb$3a$3apx_get(ptr %p_c, i64 %p_x, i64 %p_y) {
entry:
  %t520 = alloca ptr
  %t521 = alloca i64
  %t522 = alloca i64
  %t511 = load i32, ptr @ruu_call_depth
  %t513 = icmp sge i32 %t511, 10000
  %t514 = call ptr @llvm.frameaddress.p0(i32 0)
  %t515 = load ptr, ptr @ruu_stack_limit
  %t516 = icmp ne ptr %t515, null
  %t517 = icmp ult ptr %t514, %t515
  %t518 = and i1 %t516, %t517
  %t519 = or i1 %t513, %t518
  br i1 %t519, label %stk.trap139, label %stk.ok140
stk.trap139:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 129, i32 1)
  unreachable
stk.ok140:
  %t512 = add i32 %t511, 1
  store i32 %t512, ptr @ruu_call_depth
  store ptr %p_c, ptr %t520
  store i64 %p_x, ptr %t521
  store i64 %p_y, ptr %t522
  %t523 = load i64, ptr %t521
  %t524 = icmp slt i64 %t523, 0
  br i1 %t524, label %logic.end142, label %logic.rhs141
logic.rhs141:
  %t525 = load i64, ptr %t522
  %t526 = icmp slt i64 %t525, 0
  br label %logic.end142
logic.end142:
  %t527 = phi i1 [ 1, %stk.ok140 ], [ %t526, %logic.rhs141 ]
  br i1 %t527, label %logic.end144, label %logic.rhs143
logic.rhs143:
  %t528 = load i64, ptr %t521
  %t529 = load ptr, ptr %t520
  %t530 = load ptr, ptr %t529
  %t531 = getelementptr i8, ptr %t530, i64 0
  %t532 = load i64, ptr %t531
  %t533 = icmp sge i64 %t528, %t532
  br label %logic.end144
logic.end144:
  %t534 = phi i1 [ 1, %logic.end142 ], [ %t533, %logic.rhs143 ]
  br i1 %t534, label %logic.end146, label %logic.rhs145
logic.rhs145:
  %t535 = load i64, ptr %t522
  %t536 = load ptr, ptr %t520
  %t537 = load ptr, ptr %t536
  %t538 = getelementptr i8, ptr %t537, i64 8
  %t539 = load i64, ptr %t538
  %t540 = icmp sge i64 %t535, %t539
  br label %logic.end146
logic.end146:
  %t541 = phi i1 [ 1, %logic.end144 ], [ %t540, %logic.rhs145 ]
  br i1 %t541, label %if.then147, label %if.end148
if.then147:
  %t542 = load i32, ptr @ruu_call_depth
  %t543 = sub i32 %t542, 1
  store i32 %t543, ptr @ruu_call_depth
  ret i64 0
if.end148:
  %t544 = load i64, ptr %t521
  %t545 = load i64, ptr %t522
  %t546 = call i64 @ruu_std_wasm_fb_get(i64 %t544, i64 %t545, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 131, i32 10)
  %t547 = load i32, ptr @ruu_call_depth
  %t548 = sub i32 %t547, 1
  store i32 %t548, ptr @ruu_call_depth
  ret i64 %t546
}
define void @ruuf_gfx_fb$3a$3apx_set(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_v) {
entry:
  %t558 = alloca ptr
  %t559 = alloca i64
  %t560 = alloca i64
  %t561 = alloca i64
  %t549 = load i32, ptr @ruu_call_depth
  %t551 = icmp sge i32 %t549, 10000
  %t552 = call ptr @llvm.frameaddress.p0(i32 0)
  %t553 = load ptr, ptr @ruu_stack_limit
  %t554 = icmp ne ptr %t553, null
  %t555 = icmp ult ptr %t552, %t553
  %t556 = and i1 %t554, %t555
  %t557 = or i1 %t551, %t556
  br i1 %t557, label %stk.trap149, label %stk.ok150
stk.trap149:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 135, i32 1)
  unreachable
stk.ok150:
  %t550 = add i32 %t549, 1
  store i32 %t550, ptr @ruu_call_depth
  store ptr %p_c, ptr %t558
  store i64 %p_x, ptr %t559
  store i64 %p_y, ptr %t560
  store i64 %p_v, ptr %t561
  %t562 = load i64, ptr %t559
  %t563 = load ptr, ptr %t558
  %t564 = load ptr, ptr %t563
  %t565 = getelementptr i8, ptr %t564, i64 16
  %t566 = load i64, ptr %t565
  %t567 = icmp slt i64 %t562, %t566
  br i1 %t567, label %logic.end152, label %logic.rhs151
logic.rhs151:
  %t568 = load i64, ptr %t560
  %t569 = load ptr, ptr %t558
  %t570 = load ptr, ptr %t569
  %t571 = getelementptr i8, ptr %t570, i64 24
  %t572 = load i64, ptr %t571
  %t573 = icmp slt i64 %t568, %t572
  br label %logic.end152
logic.end152:
  %t574 = phi i1 [ 1, %stk.ok150 ], [ %t573, %logic.rhs151 ]
  br i1 %t574, label %logic.end154, label %logic.rhs153
logic.rhs153:
  %t575 = load i64, ptr %t559
  %t576 = load ptr, ptr %t558
  %t577 = load ptr, ptr %t576
  %t578 = getelementptr i8, ptr %t577, i64 32
  %t579 = load i64, ptr %t578
  %t580 = icmp sge i64 %t575, %t579
  br label %logic.end154
logic.end154:
  %t581 = phi i1 [ 1, %logic.end152 ], [ %t580, %logic.rhs153 ]
  br i1 %t581, label %logic.end156, label %logic.rhs155
logic.rhs155:
  %t582 = load i64, ptr %t560
  %t583 = load ptr, ptr %t558
  %t584 = load ptr, ptr %t583
  %t585 = getelementptr i8, ptr %t584, i64 40
  %t586 = load i64, ptr %t585
  %t587 = icmp sge i64 %t582, %t586
  br label %logic.end156
logic.end156:
  %t588 = phi i1 [ 1, %logic.end154 ], [ %t587, %logic.rhs155 ]
  br i1 %t588, label %if.then157, label %if.end158
if.then157:
  %t589 = load i32, ptr @ruu_call_depth
  %t590 = sub i32 %t589, 1
  store i32 %t590, ptr @ruu_call_depth
  ret void
if.end158:
  %t591 = load i64, ptr %t559
  %t592 = load i64, ptr %t560
  %t593 = load i64, ptr %t561
  call void @ruu_std_wasm_fb_set(i64 %t591, i64 %t592, i64 %t593, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 137, i32 3)
  %t594 = load i32, ptr @ruu_call_depth
  %t595 = sub i32 %t594, 1
  store i32 %t595, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3apx_fill_rect(ptr %p_c, i64 %p_x0, i64 %p_y0, i64 %p_x1, i64 %p_y1, i64 %p_v) {
entry:
  %t605 = alloca ptr
  %t606 = alloca i64
  %t607 = alloca i64
  %t608 = alloca i64
  %t609 = alloca i64
  %t610 = alloca i64
  %t617 = alloca i64
  %t624 = alloca i64
  %t631 = alloca i64
  %t638 = alloca i64
  %t596 = load i32, ptr @ruu_call_depth
  %t598 = icmp sge i32 %t596, 10000
  %t599 = call ptr @llvm.frameaddress.p0(i32 0)
  %t600 = load ptr, ptr @ruu_stack_limit
  %t601 = icmp ne ptr %t600, null
  %t602 = icmp ult ptr %t599, %t600
  %t603 = and i1 %t601, %t602
  %t604 = or i1 %t598, %t603
  br i1 %t604, label %stk.trap159, label %stk.ok160
stk.trap159:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 141, i32 1)
  unreachable
stk.ok160:
  %t597 = add i32 %t596, 1
  store i32 %t597, ptr @ruu_call_depth
  store ptr %p_c, ptr %t605
  store i64 %p_x0, ptr %t606
  store i64 %p_y0, ptr %t607
  store i64 %p_x1, ptr %t608
  store i64 %p_y1, ptr %t609
  store i64 %p_v, ptr %t610
  %t611 = load i64, ptr %t606
  %t612 = load ptr, ptr %t605
  %t613 = load ptr, ptr %t612
  %t614 = getelementptr i8, ptr %t613, i64 16
  %t615 = load i64, ptr %t614
  %t616 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t611, i64 %t615)
  store i64 %t616, ptr %t617
  %t618 = load i64, ptr %t607
  %t619 = load ptr, ptr %t605
  %t620 = load ptr, ptr %t619
  %t621 = getelementptr i8, ptr %t620, i64 24
  %t622 = load i64, ptr %t621
  %t623 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t618, i64 %t622)
  store i64 %t623, ptr %t624
  %t625 = load i64, ptr %t608
  %t626 = load ptr, ptr %t605
  %t627 = load ptr, ptr %t626
  %t628 = getelementptr i8, ptr %t627, i64 32
  %t629 = load i64, ptr %t628
  %t630 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t625, i64 %t629)
  store i64 %t630, ptr %t631
  %t632 = load i64, ptr %t609
  %t633 = load ptr, ptr %t605
  %t634 = load ptr, ptr %t633
  %t635 = getelementptr i8, ptr %t634, i64 40
  %t636 = load i64, ptr %t635
  %t637 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t632, i64 %t636)
  store i64 %t637, ptr %t638
  %t639 = load i64, ptr %t631
  %t640 = load i64, ptr %t617
  %t641 = icmp sgt i64 %t639, %t640
  br i1 %t641, label %logic.rhs161, label %logic.end162
logic.rhs161:
  %t642 = load i64, ptr %t638
  %t643 = load i64, ptr %t624
  %t644 = icmp sgt i64 %t642, %t643
  br label %logic.end162
logic.end162:
  %t645 = phi i1 [ 0, %stk.ok160 ], [ %t644, %logic.rhs161 ]
  br i1 %t645, label %if.then163, label %if.end164
if.then163:
  %t646 = load i64, ptr %t617
  %t647 = load i64, ptr %t624
  %t648 = load i64, ptr %t631
  %t649 = load i64, ptr %t617
  %t650 = sext i64 %t648 to i128
  %t651 = sext i64 %t649 to i128
  %t652 = sub i128 %t650, %t651
  %t653 = icmp slt i128 %t652, -2147483648
  %t654 = icmp sgt i128 %t652, 2147483647
  %t655 = or i1 %t653, %t654
  br i1 %t655, label %int.slow165, label %int.fast166
int.slow165:
  %t656 = call i64 @ruu_rt_intop(i32 1, i64 %t648, i64 %t649, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 146, i32 45)
  br label %int.end167
int.fast166:
  %t657 = trunc i128 %t652 to i64
  br label %int.end167
int.end167:
  %t658 = phi i64 [ %t656, %int.slow165 ], [ %t657, %int.fast166 ]
  %t659 = load i64, ptr %t638
  %t660 = load i64, ptr %t624
  %t661 = sext i64 %t659 to i128
  %t662 = sext i64 %t660 to i128
  %t663 = sub i128 %t661, %t662
  %t664 = icmp slt i128 %t663, -2147483648
  %t665 = icmp sgt i128 %t663, 2147483647
  %t666 = or i1 %t664, %t665
  br i1 %t666, label %int.slow168, label %int.fast169
int.slow168:
  %t667 = call i64 @ruu_rt_intop(i32 1, i64 %t659, i64 %t660, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 146, i32 52)
  br label %int.end170
int.fast169:
  %t668 = trunc i128 %t663 to i64
  br label %int.end170
int.end170:
  %t669 = phi i64 [ %t667, %int.slow168 ], [ %t668, %int.fast169 ]
  %t670 = load i64, ptr %t610
  call void @ruu_std_wasm_fb_rect(i64 %t646, i64 %t647, i64 %t658, i64 %t669, i64 %t670, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 146, i32 23)
  br label %if.end164
if.end164:
  %t671 = load i32, ptr @ruu_call_depth
  %t672 = sub i32 %t671, 1
  store i32 %t672, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aset_clip(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h) {
entry:
  %t682 = alloca ptr
  %t683 = alloca i64
  %t684 = alloca i64
  %t685 = alloca i64
  %t686 = alloca i64
  %t673 = load i32, ptr @ruu_call_depth
  %t675 = icmp sge i32 %t673, 10000
  %t676 = call ptr @llvm.frameaddress.p0(i32 0)
  %t677 = load ptr, ptr @ruu_stack_limit
  %t678 = icmp ne ptr %t677, null
  %t679 = icmp ult ptr %t676, %t677
  %t680 = and i1 %t678, %t679
  %t681 = or i1 %t675, %t680
  br i1 %t681, label %stk.trap171, label %stk.ok172
stk.trap171:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 152, i32 1)
  unreachable
stk.ok172:
  %t674 = add i32 %t673, 1
  store i32 %t674, ptr @ruu_call_depth
  store ptr %p_c, ptr %t682
  store i64 %p_x, ptr %t683
  store i64 %p_y, ptr %t684
  store i64 %p_w, ptr %t685
  store i64 %p_h, ptr %t686
  %t687 = load i64, ptr %t683
  %t688 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t687, i64 0)
  %t689 = load ptr, ptr %t682
  %t690 = load ptr, ptr %t689
  %t691 = getelementptr i8, ptr %t690, i64 16
  store i64 %t688, ptr %t691
  %t692 = load i64, ptr %t684
  %t693 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t692, i64 0)
  %t694 = load ptr, ptr %t682
  %t695 = load ptr, ptr %t694
  %t696 = getelementptr i8, ptr %t695, i64 24
  store i64 %t693, ptr %t696
  %t697 = load i64, ptr %t683
  %t698 = load i64, ptr %t685
  %t699 = sext i64 %t697 to i128
  %t700 = sext i64 %t698 to i128
  %t701 = add i128 %t699, %t700
  %t702 = icmp slt i128 %t701, -2147483648
  %t703 = icmp sgt i128 %t701, 2147483647
  %t704 = or i1 %t702, %t703
  br i1 %t704, label %int.slow173, label %int.fast174
int.slow173:
  %t705 = call i64 @ruu_rt_intop(i32 0, i64 %t697, i64 %t698, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 155, i32 18)
  br label %int.end175
int.fast174:
  %t706 = trunc i128 %t701 to i64
  br label %int.end175
int.end175:
  %t707 = phi i64 [ %t705, %int.slow173 ], [ %t706, %int.fast174 ]
  %t708 = load ptr, ptr %t682
  %t709 = load ptr, ptr %t708
  %t710 = getelementptr i8, ptr %t709, i64 0
  %t711 = load i64, ptr %t710
  %t712 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t707, i64 %t711)
  %t713 = load ptr, ptr %t682
  %t714 = load ptr, ptr %t713
  %t715 = getelementptr i8, ptr %t714, i64 32
  store i64 %t712, ptr %t715
  %t716 = load i64, ptr %t684
  %t717 = load i64, ptr %t686
  %t718 = sext i64 %t716 to i128
  %t719 = sext i64 %t717 to i128
  %t720 = add i128 %t718, %t719
  %t721 = icmp slt i128 %t720, -2147483648
  %t722 = icmp sgt i128 %t720, 2147483647
  %t723 = or i1 %t721, %t722
  br i1 %t723, label %int.slow176, label %int.fast177
int.slow176:
  %t724 = call i64 @ruu_rt_intop(i32 0, i64 %t716, i64 %t717, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 156, i32 18)
  br label %int.end178
int.fast177:
  %t725 = trunc i128 %t720 to i64
  br label %int.end178
int.end178:
  %t726 = phi i64 [ %t724, %int.slow176 ], [ %t725, %int.fast177 ]
  %t727 = load ptr, ptr %t682
  %t728 = load ptr, ptr %t727
  %t729 = getelementptr i8, ptr %t728, i64 8
  %t730 = load i64, ptr %t729
  %t731 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t726, i64 %t730)
  %t732 = load ptr, ptr %t682
  %t733 = load ptr, ptr %t732
  %t734 = getelementptr i8, ptr %t733, i64 40
  store i64 %t731, ptr %t734
  %t735 = load i32, ptr @ruu_call_depth
  %t736 = sub i32 %t735, 1
  store i32 %t736, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aclear_clip(ptr %p_c) {
entry:
  %t746 = alloca ptr
  %t737 = load i32, ptr @ruu_call_depth
  %t739 = icmp sge i32 %t737, 10000
  %t740 = call ptr @llvm.frameaddress.p0(i32 0)
  %t741 = load ptr, ptr @ruu_stack_limit
  %t742 = icmp ne ptr %t741, null
  %t743 = icmp ult ptr %t740, %t741
  %t744 = and i1 %t742, %t743
  %t745 = or i1 %t739, %t744
  br i1 %t745, label %stk.trap179, label %stk.ok180
stk.trap179:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 159, i32 1)
  unreachable
stk.ok180:
  %t738 = add i32 %t737, 1
  store i32 %t738, ptr @ruu_call_depth
  store ptr %p_c, ptr %t746
  %t747 = load ptr, ptr %t746
  %t748 = load ptr, ptr %t747
  %t749 = getelementptr i8, ptr %t748, i64 16
  store i64 0, ptr %t749
  %t750 = load ptr, ptr %t746
  %t751 = load ptr, ptr %t750
  %t752 = getelementptr i8, ptr %t751, i64 24
  store i64 0, ptr %t752
  %t753 = load ptr, ptr %t746
  %t754 = load ptr, ptr %t753
  %t755 = getelementptr i8, ptr %t754, i64 0
  %t756 = load i64, ptr %t755
  %t757 = load ptr, ptr %t746
  %t758 = load ptr, ptr %t757
  %t759 = getelementptr i8, ptr %t758, i64 32
  store i64 %t756, ptr %t759
  %t760 = load ptr, ptr %t746
  %t761 = load ptr, ptr %t760
  %t762 = getelementptr i8, ptr %t761, i64 8
  %t763 = load i64, ptr %t762
  %t764 = load ptr, ptr %t746
  %t765 = load ptr, ptr %t764
  %t766 = getelementptr i8, ptr %t765, i64 40
  store i64 %t763, ptr %t766
  %t767 = load i32, ptr @ruu_call_depth
  %t768 = sub i32 %t767, 1
  store i32 %t768, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aplot(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_color, i64 %p_cover) {
entry:
  %t778 = alloca ptr
  %t779 = alloca i64
  %t780 = alloca i64
  %t781 = alloca i64
  %t782 = alloca i64
  %t769 = load i32, ptr @ruu_call_depth
  %t771 = icmp sge i32 %t769, 10000
  %t772 = call ptr @llvm.frameaddress.p0(i32 0)
  %t773 = load ptr, ptr @ruu_stack_limit
  %t774 = icmp ne ptr %t773, null
  %t775 = icmp ult ptr %t772, %t773
  %t776 = and i1 %t774, %t775
  %t777 = or i1 %t771, %t776
  br i1 %t777, label %stk.trap181, label %stk.ok182
stk.trap181:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 167, i32 1)
  unreachable
stk.ok182:
  %t770 = add i32 %t769, 1
  store i32 %t770, ptr @ruu_call_depth
  store ptr %p_c, ptr %t778
  store i64 %p_x, ptr %t779
  store i64 %p_y, ptr %t780
  store i64 %p_color, ptr %t781
  store i64 %p_cover, ptr %t782
  %t783 = load i64, ptr %t782
  %t784 = icmp eq i64 %t783, 0
  br i1 %t784, label %if.then183, label %if.end184
if.then183:
  %t785 = load i32, ptr @ruu_call_depth
  %t786 = sub i32 %t785, 1
  store i32 %t786, ptr @ruu_call_depth
  ret void
if.end184:
  %t787 = load i64, ptr %t779
  %t788 = load ptr, ptr %t778
  %t789 = load ptr, ptr %t788
  %t790 = getelementptr i8, ptr %t789, i64 16
  %t791 = load i64, ptr %t790
  %t792 = icmp slt i64 %t787, %t791
  br i1 %t792, label %logic.end186, label %logic.rhs185
logic.rhs185:
  %t793 = load i64, ptr %t780
  %t794 = load ptr, ptr %t778
  %t795 = load ptr, ptr %t794
  %t796 = getelementptr i8, ptr %t795, i64 24
  %t797 = load i64, ptr %t796
  %t798 = icmp slt i64 %t793, %t797
  br label %logic.end186
logic.end186:
  %t799 = phi i1 [ 1, %if.end184 ], [ %t798, %logic.rhs185 ]
  br i1 %t799, label %logic.end188, label %logic.rhs187
logic.rhs187:
  %t800 = load i64, ptr %t779
  %t801 = load ptr, ptr %t778
  %t802 = load ptr, ptr %t801
  %t803 = getelementptr i8, ptr %t802, i64 32
  %t804 = load i64, ptr %t803
  %t805 = icmp sge i64 %t800, %t804
  br label %logic.end188
logic.end188:
  %t806 = phi i1 [ 1, %logic.end186 ], [ %t805, %logic.rhs187 ]
  br i1 %t806, label %logic.end190, label %logic.rhs189
logic.rhs189:
  %t807 = load i64, ptr %t780
  %t808 = load ptr, ptr %t778
  %t809 = load ptr, ptr %t808
  %t810 = getelementptr i8, ptr %t809, i64 40
  %t811 = load i64, ptr %t810
  %t812 = icmp sge i64 %t807, %t811
  br label %logic.end190
logic.end190:
  %t813 = phi i1 [ 1, %logic.end188 ], [ %t812, %logic.rhs189 ]
  br i1 %t813, label %if.then191, label %if.end192
if.then191:
  %t814 = load i32, ptr @ruu_call_depth
  %t815 = sub i32 %t814, 1
  store i32 %t815, ptr @ruu_call_depth
  ret void
if.end192:
  %t816 = load i64, ptr %t779
  %t817 = load i64, ptr %t780
  %t818 = load i64, ptr %t779
  %t819 = load i64, ptr %t780
  %t820 = call i64 @ruu_std_wasm_fb_get(i64 %t818, i64 %t819, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 170, i32 28)
  %t821 = load i64, ptr %t781
  %t822 = load i64, ptr %t782
  %t823 = call i64 @ruuf_gfx_fb$3a$3ablend(i64 %t820, i64 %t821, i64 %t822)
  call void @ruu_std_wasm_fb_set(i64 %t816, i64 %t817, i64 %t823, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 170, i32 3)
  %t824 = load i32, ptr @ruu_call_depth
  %t825 = sub i32 %t824, 1
  store i32 %t825, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aclear(ptr %p_c, i64 %p_color) {
entry:
  %t835 = alloca ptr
  %t836 = alloca i64
  %t841 = alloca i64
  %t846 = alloca i64
  %t851 = alloca i64
  %t856 = alloca i64
  %t826 = load i32, ptr @ruu_call_depth
  %t828 = icmp sge i32 %t826, 10000
  %t829 = call ptr @llvm.frameaddress.p0(i32 0)
  %t830 = load ptr, ptr @ruu_stack_limit
  %t831 = icmp ne ptr %t830, null
  %t832 = icmp ult ptr %t829, %t830
  %t833 = and i1 %t831, %t832
  %t834 = or i1 %t828, %t833
  br i1 %t834, label %stk.trap193, label %stk.ok194
stk.trap193:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 173, i32 1)
  unreachable
stk.ok194:
  %t827 = add i32 %t826, 1
  store i32 %t827, ptr @ruu_call_depth
  store ptr %p_c, ptr %t835
  store i64 %p_color, ptr %t836
  %t837 = load ptr, ptr %t835
  %t838 = load ptr, ptr %t837
  %t839 = getelementptr i8, ptr %t838, i64 16
  %t840 = load i64, ptr %t839
  store i64 %t840, ptr %t841
  %t842 = load ptr, ptr %t835
  %t843 = load ptr, ptr %t842
  %t844 = getelementptr i8, ptr %t843, i64 24
  %t845 = load i64, ptr %t844
  store i64 %t845, ptr %t846
  %t847 = load ptr, ptr %t835
  %t848 = load ptr, ptr %t847
  %t849 = getelementptr i8, ptr %t848, i64 32
  %t850 = load i64, ptr %t849
  store i64 %t850, ptr %t851
  %t852 = load ptr, ptr %t835
  %t853 = load ptr, ptr %t852
  %t854 = getelementptr i8, ptr %t853, i64 40
  %t855 = load i64, ptr %t854
  store i64 %t855, ptr %t856
  %t857 = load ptr, ptr %t835
  call void @ruuf_gfx_fb$3a$3aclear_clip(ptr %t857)
  %t858 = load ptr, ptr %t835
  %t859 = load ptr, ptr %t835
  %t860 = load ptr, ptr %t859
  %t861 = getelementptr i8, ptr %t860, i64 0
  %t862 = load i64, ptr %t861
  %t863 = load ptr, ptr %t835
  %t864 = load ptr, ptr %t863
  %t865 = getelementptr i8, ptr %t864, i64 8
  %t866 = load i64, ptr %t865
  %t867 = load i64, ptr %t836
  %t868 = or i64 %t867, 255
  call void @ruuf_gfx_fb$3a$3apx_fill_rect(ptr %t858, i64 0, i64 0, i64 %t862, i64 %t866, i64 %t868)
  %t869 = load i64, ptr %t841
  %t870 = load ptr, ptr %t835
  %t871 = load ptr, ptr %t870
  %t872 = getelementptr i8, ptr %t871, i64 16
  store i64 %t869, ptr %t872
  %t873 = load i64, ptr %t846
  %t874 = load ptr, ptr %t835
  %t875 = load ptr, ptr %t874
  %t876 = getelementptr i8, ptr %t875, i64 24
  store i64 %t873, ptr %t876
  %t877 = load i64, ptr %t851
  %t878 = load ptr, ptr %t835
  %t879 = load ptr, ptr %t878
  %t880 = getelementptr i8, ptr %t879, i64 32
  store i64 %t877, ptr %t880
  %t881 = load i64, ptr %t856
  %t882 = load ptr, ptr %t835
  %t883 = load ptr, ptr %t882
  %t884 = getelementptr i8, ptr %t883, i64 40
  store i64 %t881, ptr %t884
  %t885 = load i32, ptr @ruu_call_depth
  %t886 = sub i32 %t885, 1
  store i32 %t886, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3afill_rect(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_color) {
entry:
  %t896 = alloca ptr
  %t897 = alloca i64
  %t898 = alloca i64
  %t899 = alloca i64
  %t900 = alloca i64
  %t901 = alloca i64
  %t941 = alloca i64
  %t956 = alloca i64
  %t887 = load i32, ptr @ruu_call_depth
  %t889 = icmp sge i32 %t887, 10000
  %t890 = call ptr @llvm.frameaddress.p0(i32 0)
  %t891 = load ptr, ptr @ruu_stack_limit
  %t892 = icmp ne ptr %t891, null
  %t893 = icmp ult ptr %t890, %t891
  %t894 = and i1 %t892, %t893
  %t895 = or i1 %t889, %t894
  br i1 %t895, label %stk.trap195, label %stk.ok196
stk.trap195:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 188, i32 1)
  unreachable
stk.ok196:
  %t888 = add i32 %t887, 1
  store i32 %t888, ptr @ruu_call_depth
  store ptr %p_c, ptr %t896
  store i64 %p_x, ptr %t897
  store i64 %p_y, ptr %t898
  store i64 %p_w, ptr %t899
  store i64 %p_h, ptr %t900
  store i64 %p_color, ptr %t901
  %t902 = load i64, ptr %t899
  %t903 = icmp sle i64 %t902, 0
  br i1 %t903, label %logic.end198, label %logic.rhs197
logic.rhs197:
  %t904 = load i64, ptr %t900
  %t905 = icmp sle i64 %t904, 0
  br label %logic.end198
logic.end198:
  %t906 = phi i1 [ 1, %stk.ok196 ], [ %t905, %logic.rhs197 ]
  br i1 %t906, label %if.then199, label %if.end200
if.then199:
  %t907 = load i32, ptr @ruu_call_depth
  %t908 = sub i32 %t907, 1
  store i32 %t908, ptr @ruu_call_depth
  ret void
if.end200:
  %t909 = load i64, ptr %t901
  %t910 = call i64 @ruuf_gfx_fb$3a$3aalpha(i64 %t909)
  %t911 = icmp eq i64 %t910, 255
  br i1 %t911, label %if.then201, label %if.end202
if.then201:
  %t912 = load ptr, ptr %t896
  %t913 = load i64, ptr %t897
  %t914 = load i64, ptr %t898
  %t915 = load i64, ptr %t897
  %t916 = load i64, ptr %t899
  %t917 = sext i64 %t915 to i128
  %t918 = sext i64 %t916 to i128
  %t919 = add i128 %t917, %t918
  %t920 = icmp slt i128 %t919, -2147483648
  %t921 = icmp sgt i128 %t919, 2147483647
  %t922 = or i1 %t920, %t921
  br i1 %t922, label %int.slow203, label %int.fast204
int.slow203:
  %t923 = call i64 @ruu_rt_intop(i32 0, i64 %t915, i64 %t916, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 191, i32 29)
  br label %int.end205
int.fast204:
  %t924 = trunc i128 %t919 to i64
  br label %int.end205
int.end205:
  %t925 = phi i64 [ %t923, %int.slow203 ], [ %t924, %int.fast204 ]
  %t926 = load i64, ptr %t898
  %t927 = load i64, ptr %t900
  %t928 = sext i64 %t926 to i128
  %t929 = sext i64 %t927 to i128
  %t930 = add i128 %t928, %t929
  %t931 = icmp slt i128 %t930, -2147483648
  %t932 = icmp sgt i128 %t930, 2147483647
  %t933 = or i1 %t931, %t932
  br i1 %t933, label %int.slow206, label %int.fast207
int.slow206:
  %t934 = call i64 @ruu_rt_intop(i32 0, i64 %t926, i64 %t927, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 191, i32 36)
  br label %int.end208
int.fast207:
  %t935 = trunc i128 %t930 to i64
  br label %int.end208
int.end208:
  %t936 = phi i64 [ %t934, %int.slow206 ], [ %t935, %int.fast207 ]
  %t937 = load i64, ptr %t901
  call void @ruuf_gfx_fb$3a$3apx_fill_rect(ptr %t912, i64 %t913, i64 %t914, i64 %t925, i64 %t936, i64 %t937)
  %t938 = load i32, ptr @ruu_call_depth
  %t939 = sub i32 %t938, 1
  store i32 %t939, ptr @ruu_call_depth
  ret void
if.end202:
  %t940 = load i64, ptr %t898
  store i64 %t940, ptr %t941
  br label %while.cond209
while.cond209:
  %t942 = load i64, ptr %t941
  %t943 = load i64, ptr %t898
  %t944 = load i64, ptr %t900
  %t945 = sext i64 %t943 to i128
  %t946 = sext i64 %t944 to i128
  %t947 = add i128 %t945, %t946
  %t948 = icmp slt i128 %t947, -2147483648
  %t949 = icmp sgt i128 %t947, 2147483647
  %t950 = or i1 %t948, %t949
  br i1 %t950, label %int.slow212, label %int.fast213
int.slow212:
  %t951 = call i64 @ruu_rt_intop(i32 0, i64 %t943, i64 %t944, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 195, i32 16)
  br label %int.end214
int.fast213:
  %t952 = trunc i128 %t947 to i64
  br label %int.end214
int.end214:
  %t953 = phi i64 [ %t951, %int.slow212 ], [ %t952, %int.fast213 ]
  %t954 = icmp slt i64 %t942, %t953
  br i1 %t954, label %while.body210, label %while.end211
while.body210:
  %t955 = load i64, ptr %t897
  store i64 %t955, ptr %t956
  br label %while.cond215
while.cond215:
  %t957 = load i64, ptr %t956
  %t958 = load i64, ptr %t897
  %t959 = load i64, ptr %t899
  %t960 = sext i64 %t958 to i128
  %t961 = sext i64 %t959 to i128
  %t962 = add i128 %t960, %t961
  %t963 = icmp slt i128 %t962, -2147483648
  %t964 = icmp sgt i128 %t962, 2147483647
  %t965 = or i1 %t963, %t964
  br i1 %t965, label %int.slow218, label %int.fast219
int.slow218:
  %t966 = call i64 @ruu_rt_intop(i32 0, i64 %t958, i64 %t959, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 197, i32 18)
  br label %int.end220
int.fast219:
  %t967 = trunc i128 %t962 to i64
  br label %int.end220
int.end220:
  %t968 = phi i64 [ %t966, %int.slow218 ], [ %t967, %int.fast219 ]
  %t969 = icmp slt i64 %t957, %t968
  br i1 %t969, label %while.body216, label %while.end217
while.body216:
  %t970 = load ptr, ptr %t896
  %t971 = load i64, ptr %t956
  %t972 = load i64, ptr %t941
  %t973 = load i64, ptr %t901
  call void @ruuf_gfx_fb$3a$3aplot(ptr %t970, i64 %t971, i64 %t972, i64 %t973, i64 255)
  %t974 = load i64, ptr %t956
  %t975 = sext i64 %t974 to i128
  %t976 = sext i64 1 to i128
  %t977 = add i128 %t975, %t976
  %t978 = icmp slt i128 %t977, -2147483648
  %t979 = icmp sgt i128 %t977, 2147483647
  %t980 = or i1 %t978, %t979
  br i1 %t980, label %int.slow221, label %int.fast222
int.slow221:
  %t981 = call i64 @ruu_rt_intop(i32 0, i64 %t974, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 199, i32 10)
  br label %int.end223
int.fast222:
  %t982 = trunc i128 %t977 to i64
  br label %int.end223
int.end223:
  %t983 = phi i64 [ %t981, %int.slow221 ], [ %t982, %int.fast222 ]
  store i64 %t983, ptr %t956
  br label %while.cond215
while.end217:
  %t984 = load i64, ptr %t941
  %t985 = sext i64 %t984 to i128
  %t986 = sext i64 1 to i128
  %t987 = add i128 %t985, %t986
  %t988 = icmp slt i128 %t987, -2147483648
  %t989 = icmp sgt i128 %t987, 2147483647
  %t990 = or i1 %t988, %t989
  br i1 %t990, label %int.slow224, label %int.fast225
int.slow224:
  %t991 = call i64 @ruu_rt_intop(i32 0, i64 %t984, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 201, i32 8)
  br label %int.end226
int.fast225:
  %t992 = trunc i128 %t987 to i64
  br label %int.end226
int.end226:
  %t993 = phi i64 [ %t991, %int.slow224 ], [ %t992, %int.fast225 ]
  store i64 %t993, ptr %t941
  br label %while.cond209
while.end211:
  %t994 = load i32, ptr @ruu_call_depth
  %t995 = sub i32 %t994, 1
  store i32 %t995, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3ahline(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_len, i64 %p_color) {
entry:
  %t1005 = alloca ptr
  %t1006 = alloca i64
  %t1007 = alloca i64
  %t1008 = alloca i64
  %t1009 = alloca i64
  %t996 = load i32, ptr @ruu_call_depth
  %t998 = icmp sge i32 %t996, 10000
  %t999 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1000 = load ptr, ptr @ruu_stack_limit
  %t1001 = icmp ne ptr %t1000, null
  %t1002 = icmp ult ptr %t999, %t1000
  %t1003 = and i1 %t1001, %t1002
  %t1004 = or i1 %t998, %t1003
  br i1 %t1004, label %stk.trap227, label %stk.ok228
stk.trap227:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 205, i32 1)
  unreachable
stk.ok228:
  %t997 = add i32 %t996, 1
  store i32 %t997, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1005
  store i64 %p_x, ptr %t1006
  store i64 %p_y, ptr %t1007
  store i64 %p_len, ptr %t1008
  store i64 %p_color, ptr %t1009
  %t1010 = load ptr, ptr %t1005
  %t1011 = load i64, ptr %t1006
  %t1012 = load i64, ptr %t1007
  %t1013 = load i64, ptr %t1008
  %t1014 = load i64, ptr %t1009
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1010, i64 %t1011, i64 %t1012, i64 %t1013, i64 1, i64 %t1014)
  %t1015 = load i32, ptr @ruu_call_depth
  %t1016 = sub i32 %t1015, 1
  store i32 %t1016, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3avline(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_len, i64 %p_color) {
entry:
  %t1026 = alloca ptr
  %t1027 = alloca i64
  %t1028 = alloca i64
  %t1029 = alloca i64
  %t1030 = alloca i64
  %t1017 = load i32, ptr @ruu_call_depth
  %t1019 = icmp sge i32 %t1017, 10000
  %t1020 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1021 = load ptr, ptr @ruu_stack_limit
  %t1022 = icmp ne ptr %t1021, null
  %t1023 = icmp ult ptr %t1020, %t1021
  %t1024 = and i1 %t1022, %t1023
  %t1025 = or i1 %t1019, %t1024
  br i1 %t1025, label %stk.trap229, label %stk.ok230
stk.trap229:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 209, i32 1)
  unreachable
stk.ok230:
  %t1018 = add i32 %t1017, 1
  store i32 %t1018, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1026
  store i64 %p_x, ptr %t1027
  store i64 %p_y, ptr %t1028
  store i64 %p_len, ptr %t1029
  store i64 %p_color, ptr %t1030
  %t1031 = load ptr, ptr %t1026
  %t1032 = load i64, ptr %t1027
  %t1033 = load i64, ptr %t1028
  %t1034 = load i64, ptr %t1029
  %t1035 = load i64, ptr %t1030
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1031, i64 %t1032, i64 %t1033, i64 1, i64 %t1034, i64 %t1035)
  %t1036 = load i32, ptr @ruu_call_depth
  %t1037 = sub i32 %t1036, 1
  store i32 %t1037, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3astroke_rect(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_t, i64 %p_color) {
entry:
  %t1047 = alloca ptr
  %t1048 = alloca i64
  %t1049 = alloca i64
  %t1050 = alloca i64
  %t1051 = alloca i64
  %t1052 = alloca i64
  %t1053 = alloca i64
  %t1084 = alloca i64
  %t1038 = load i32, ptr @ruu_call_depth
  %t1040 = icmp sge i32 %t1038, 10000
  %t1041 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1042 = load ptr, ptr @ruu_stack_limit
  %t1043 = icmp ne ptr %t1042, null
  %t1044 = icmp ult ptr %t1041, %t1042
  %t1045 = and i1 %t1043, %t1044
  %t1046 = or i1 %t1040, %t1045
  br i1 %t1046, label %stk.trap231, label %stk.ok232
stk.trap231:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 214, i32 1)
  unreachable
stk.ok232:
  %t1039 = add i32 %t1038, 1
  store i32 %t1039, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1047
  store i64 %p_x, ptr %t1048
  store i64 %p_y, ptr %t1049
  store i64 %p_w, ptr %t1050
  store i64 %p_h, ptr %t1051
  store i64 %p_t, ptr %t1052
  store i64 %p_color, ptr %t1053
  %t1054 = load i64, ptr %t1050
  %t1055 = icmp sle i64 %t1054, 0
  br i1 %t1055, label %logic.end234, label %logic.rhs233
logic.rhs233:
  %t1056 = load i64, ptr %t1051
  %t1057 = icmp sle i64 %t1056, 0
  br label %logic.end234
logic.end234:
  %t1058 = phi i1 [ 1, %stk.ok232 ], [ %t1057, %logic.rhs233 ]
  br i1 %t1058, label %logic.end236, label %logic.rhs235
logic.rhs235:
  %t1059 = load i64, ptr %t1052
  %t1060 = icmp sle i64 %t1059, 0
  br label %logic.end236
logic.end236:
  %t1061 = phi i1 [ 1, %logic.end234 ], [ %t1060, %logic.rhs235 ]
  br i1 %t1061, label %if.then237, label %if.end238
if.then237:
  %t1062 = load i32, ptr @ruu_call_depth
  %t1063 = sub i32 %t1062, 1
  store i32 %t1063, ptr @ruu_call_depth
  ret void
if.end238:
  %t1064 = load i64, ptr %t1052
  %t1065 = load i64, ptr %t1050
  %t1066 = load i64, ptr %t1051
  %t1067 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t1065, i64 %t1066)
  %t1069 = icmp eq i64 2, 0
  %t1070 = icmp eq i64 2, -1
  %t1068 = or i1 %t1069, %t1070
  br i1 %t1068, label %div.slow239, label %div.fast240
div.slow239:
  %t1071 = call i64 @ruu_rt_intop(i32 3, i64 %t1067, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 216, i32 31)
  br label %div.end241
div.fast240:
  %t1072 = sdiv i64 %t1067, 2
  br label %div.end241
div.end241:
  %t1073 = phi i64 [ %t1071, %div.slow239 ], [ %t1072, %div.fast240 ]
  %t1074 = sext i64 %t1073 to i128
  %t1075 = sext i64 1 to i128
  %t1076 = add i128 %t1074, %t1075
  %t1077 = icmp slt i128 %t1076, -2147483648
  %t1078 = icmp sgt i128 %t1076, 2147483647
  %t1079 = or i1 %t1077, %t1078
  br i1 %t1079, label %int.slow242, label %int.fast243
int.slow242:
  %t1080 = call i64 @ruu_rt_intop(i32 0, i64 %t1073, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 216, i32 35)
  br label %int.end244
int.fast243:
  %t1081 = trunc i128 %t1076 to i64
  br label %int.end244
int.end244:
  %t1082 = phi i64 [ %t1080, %int.slow242 ], [ %t1081, %int.fast243 ]
  %t1083 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t1064, i64 %t1082)
  store i64 %t1083, ptr %t1084
  %t1085 = load ptr, ptr %t1047
  %t1086 = load i64, ptr %t1048
  %t1087 = load i64, ptr %t1049
  %t1088 = load i64, ptr %t1050
  %t1089 = load i64, ptr %t1084
  %t1090 = load i64, ptr %t1053
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1085, i64 %t1086, i64 %t1087, i64 %t1088, i64 %t1089, i64 %t1090)
  %t1091 = load ptr, ptr %t1047
  %t1092 = load i64, ptr %t1048
  %t1093 = load i64, ptr %t1049
  %t1094 = load i64, ptr %t1051
  %t1095 = sext i64 %t1093 to i128
  %t1096 = sext i64 %t1094 to i128
  %t1097 = add i128 %t1095, %t1096
  %t1098 = icmp slt i128 %t1097, -2147483648
  %t1099 = icmp sgt i128 %t1097, 2147483647
  %t1100 = or i1 %t1098, %t1099
  br i1 %t1100, label %int.slow245, label %int.fast246
int.slow245:
  %t1101 = call i64 @ruu_rt_intop(i32 0, i64 %t1093, i64 %t1094, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 218, i32 21)
  br label %int.end247
int.fast246:
  %t1102 = trunc i128 %t1097 to i64
  br label %int.end247
int.end247:
  %t1103 = phi i64 [ %t1101, %int.slow245 ], [ %t1102, %int.fast246 ]
  %t1104 = load i64, ptr %t1084
  %t1105 = sext i64 %t1103 to i128
  %t1106 = sext i64 %t1104 to i128
  %t1107 = sub i128 %t1105, %t1106
  %t1108 = icmp slt i128 %t1107, -2147483648
  %t1109 = icmp sgt i128 %t1107, 2147483647
  %t1110 = or i1 %t1108, %t1109
  br i1 %t1110, label %int.slow248, label %int.fast249
int.slow248:
  %t1111 = call i64 @ruu_rt_intop(i32 1, i64 %t1103, i64 %t1104, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 218, i32 25)
  br label %int.end250
int.fast249:
  %t1112 = trunc i128 %t1107 to i64
  br label %int.end250
int.end250:
  %t1113 = phi i64 [ %t1111, %int.slow248 ], [ %t1112, %int.fast249 ]
  %t1114 = load i64, ptr %t1050
  %t1115 = load i64, ptr %t1084
  %t1116 = load i64, ptr %t1053
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1091, i64 %t1092, i64 %t1113, i64 %t1114, i64 %t1115, i64 %t1116)
  %t1117 = load ptr, ptr %t1047
  %t1118 = load i64, ptr %t1048
  %t1119 = load i64, ptr %t1049
  %t1120 = load i64, ptr %t1084
  %t1121 = sext i64 %t1119 to i128
  %t1122 = sext i64 %t1120 to i128
  %t1123 = add i128 %t1121, %t1122
  %t1124 = icmp slt i128 %t1123, -2147483648
  %t1125 = icmp sgt i128 %t1123, 2147483647
  %t1126 = or i1 %t1124, %t1125
  br i1 %t1126, label %int.slow251, label %int.fast252
int.slow251:
  %t1127 = call i64 @ruu_rt_intop(i32 0, i64 %t1119, i64 %t1120, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 219, i32 21)
  br label %int.end253
int.fast252:
  %t1128 = trunc i128 %t1123 to i64
  br label %int.end253
int.end253:
  %t1129 = phi i64 [ %t1127, %int.slow251 ], [ %t1128, %int.fast252 ]
  %t1130 = load i64, ptr %t1084
  %t1131 = load i64, ptr %t1051
  %t1132 = load i64, ptr %t1084
  %t1133 = sext i64 2 to i128
  %t1134 = sext i64 %t1132 to i128
  %t1135 = mul i128 %t1133, %t1134
  %t1136 = icmp slt i128 %t1135, -2147483648
  %t1137 = icmp sgt i128 %t1135, 2147483647
  %t1138 = or i1 %t1136, %t1137
  br i1 %t1138, label %int.slow254, label %int.fast255
int.slow254:
  %t1139 = call i64 @ruu_rt_intop(i32 2, i64 2, i64 %t1132, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 219, i32 37)
  br label %int.end256
int.fast255:
  %t1140 = trunc i128 %t1135 to i64
  br label %int.end256
int.end256:
  %t1141 = phi i64 [ %t1139, %int.slow254 ], [ %t1140, %int.fast255 ]
  %t1142 = sext i64 %t1131 to i128
  %t1143 = sext i64 %t1141 to i128
  %t1144 = sub i128 %t1142, %t1143
  %t1145 = icmp slt i128 %t1144, -2147483648
  %t1146 = icmp sgt i128 %t1144, 2147483647
  %t1147 = or i1 %t1145, %t1146
  br i1 %t1147, label %int.slow257, label %int.fast258
int.slow257:
  %t1148 = call i64 @ruu_rt_intop(i32 1, i64 %t1131, i64 %t1141, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 219, i32 33)
  br label %int.end259
int.fast258:
  %t1149 = trunc i128 %t1144 to i64
  br label %int.end259
int.end259:
  %t1150 = phi i64 [ %t1148, %int.slow257 ], [ %t1149, %int.fast258 ]
  %t1151 = load i64, ptr %t1053
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1117, i64 %t1118, i64 %t1129, i64 %t1130, i64 %t1150, i64 %t1151)
  %t1152 = load ptr, ptr %t1047
  %t1153 = load i64, ptr %t1048
  %t1154 = load i64, ptr %t1050
  %t1155 = sext i64 %t1153 to i128
  %t1156 = sext i64 %t1154 to i128
  %t1157 = add i128 %t1155, %t1156
  %t1158 = icmp slt i128 %t1157, -2147483648
  %t1159 = icmp sgt i128 %t1157, 2147483647
  %t1160 = or i1 %t1158, %t1159
  br i1 %t1160, label %int.slow260, label %int.fast261
int.slow260:
  %t1161 = call i64 @ruu_rt_intop(i32 0, i64 %t1153, i64 %t1154, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 220, i32 18)
  br label %int.end262
int.fast261:
  %t1162 = trunc i128 %t1157 to i64
  br label %int.end262
int.end262:
  %t1163 = phi i64 [ %t1161, %int.slow260 ], [ %t1162, %int.fast261 ]
  %t1164 = load i64, ptr %t1084
  %t1165 = sext i64 %t1163 to i128
  %t1166 = sext i64 %t1164 to i128
  %t1167 = sub i128 %t1165, %t1166
  %t1168 = icmp slt i128 %t1167, -2147483648
  %t1169 = icmp sgt i128 %t1167, 2147483647
  %t1170 = or i1 %t1168, %t1169
  br i1 %t1170, label %int.slow263, label %int.fast264
int.slow263:
  %t1171 = call i64 @ruu_rt_intop(i32 1, i64 %t1163, i64 %t1164, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 220, i32 22)
  br label %int.end265
int.fast264:
  %t1172 = trunc i128 %t1167 to i64
  br label %int.end265
int.end265:
  %t1173 = phi i64 [ %t1171, %int.slow263 ], [ %t1172, %int.fast264 ]
  %t1174 = load i64, ptr %t1049
  %t1175 = load i64, ptr %t1084
  %t1176 = sext i64 %t1174 to i128
  %t1177 = sext i64 %t1175 to i128
  %t1178 = add i128 %t1176, %t1177
  %t1179 = icmp slt i128 %t1178, -2147483648
  %t1180 = icmp sgt i128 %t1178, 2147483647
  %t1181 = or i1 %t1179, %t1180
  br i1 %t1181, label %int.slow266, label %int.fast267
int.slow266:
  %t1182 = call i64 @ruu_rt_intop(i32 0, i64 %t1174, i64 %t1175, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 220, i32 30)
  br label %int.end268
int.fast267:
  %t1183 = trunc i128 %t1178 to i64
  br label %int.end268
int.end268:
  %t1184 = phi i64 [ %t1182, %int.slow266 ], [ %t1183, %int.fast267 ]
  %t1185 = load i64, ptr %t1084
  %t1186 = load i64, ptr %t1051
  %t1187 = load i64, ptr %t1084
  %t1188 = sext i64 2 to i128
  %t1189 = sext i64 %t1187 to i128
  %t1190 = mul i128 %t1188, %t1189
  %t1191 = icmp slt i128 %t1190, -2147483648
  %t1192 = icmp sgt i128 %t1190, 2147483647
  %t1193 = or i1 %t1191, %t1192
  br i1 %t1193, label %int.slow269, label %int.fast270
int.slow269:
  %t1194 = call i64 @ruu_rt_intop(i32 2, i64 2, i64 %t1187, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 220, i32 46)
  br label %int.end271
int.fast270:
  %t1195 = trunc i128 %t1190 to i64
  br label %int.end271
int.end271:
  %t1196 = phi i64 [ %t1194, %int.slow269 ], [ %t1195, %int.fast270 ]
  %t1197 = sext i64 %t1186 to i128
  %t1198 = sext i64 %t1196 to i128
  %t1199 = sub i128 %t1197, %t1198
  %t1200 = icmp slt i128 %t1199, -2147483648
  %t1201 = icmp sgt i128 %t1199, 2147483647
  %t1202 = or i1 %t1200, %t1201
  br i1 %t1202, label %int.slow272, label %int.fast273
int.slow272:
  %t1203 = call i64 @ruu_rt_intop(i32 1, i64 %t1186, i64 %t1196, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 220, i32 42)
  br label %int.end274
int.fast273:
  %t1204 = trunc i128 %t1199 to i64
  br label %int.end274
int.end274:
  %t1205 = phi i64 [ %t1203, %int.slow272 ], [ %t1204, %int.fast273 ]
  %t1206 = load i64, ptr %t1053
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t1152, i64 %t1173, i64 %t1184, i64 %t1185, i64 %t1205, i64 %t1206)
  %t1207 = load i32, ptr @ruu_call_depth
  %t1208 = sub i32 %t1207, 1
  store i32 %t1208, ptr @ruu_call_depth
  ret void
}
define double @ruuf_gfx_fb$3a$3aseg_dist(double %p_px, double %p_py, double %p_x0, double %p_y0, double %p_x1, double %p_y1) {
entry:
  %t1218 = alloca double
  %t1219 = alloca double
  %t1220 = alloca double
  %t1221 = alloca double
  %t1222 = alloca double
  %t1223 = alloca double
  %t1227 = alloca double
  %t1231 = alloca double
  %t1239 = alloca double
  %t1240 = alloca double
  %t1267 = alloca double
  %t1275 = alloca double
  %t1209 = load i32, ptr @ruu_call_depth
  %t1211 = icmp sge i32 %t1209, 10000
  %t1212 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1213 = load ptr, ptr @ruu_stack_limit
  %t1214 = icmp ne ptr %t1213, null
  %t1215 = icmp ult ptr %t1212, %t1213
  %t1216 = and i1 %t1214, %t1215
  %t1217 = or i1 %t1211, %t1216
  br i1 %t1217, label %stk.trap275, label %stk.ok276
stk.trap275:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 224, i32 1)
  unreachable
stk.ok276:
  %t1210 = add i32 %t1209, 1
  store i32 %t1210, ptr @ruu_call_depth
  store double %p_px, ptr %t1218
  store double %p_py, ptr %t1219
  store double %p_x0, ptr %t1220
  store double %p_y0, ptr %t1221
  store double %p_x1, ptr %t1222
  store double %p_y1, ptr %t1223
  %t1224 = load double, ptr %t1222
  %t1225 = load double, ptr %t1220
  %t1226 = fsub double %t1224, %t1225
  store double %t1226, ptr %t1227
  %t1228 = load double, ptr %t1223
  %t1229 = load double, ptr %t1221
  %t1230 = fsub double %t1228, %t1229
  store double %t1230, ptr %t1231
  %t1232 = load double, ptr %t1227
  %t1233 = load double, ptr %t1227
  %t1234 = fmul double %t1232, %t1233
  %t1235 = load double, ptr %t1231
  %t1236 = load double, ptr %t1231
  %t1237 = fmul double %t1235, %t1236
  %t1238 = fadd double %t1234, %t1237
  store double %t1238, ptr %t1239
  store double bitcast (i64 0 to double), ptr %t1240
  %t1241 = load double, ptr %t1239
  %t1242 = fcmp ogt double %t1241, bitcast (i64 0 to double)
  br i1 %t1242, label %if.then277, label %if.end278
if.then277:
  %t1243 = load double, ptr %t1218
  %t1244 = load double, ptr %t1220
  %t1245 = fsub double %t1243, %t1244
  %t1246 = load double, ptr %t1227
  %t1247 = fmul double %t1245, %t1246
  %t1248 = load double, ptr %t1219
  %t1249 = load double, ptr %t1221
  %t1250 = fsub double %t1248, %t1249
  %t1251 = load double, ptr %t1231
  %t1252 = fmul double %t1250, %t1251
  %t1253 = fadd double %t1247, %t1252
  %t1254 = load double, ptr %t1239
  %t1255 = fdiv double %t1253, %t1254
  store double %t1255, ptr %t1240
  %t1256 = load double, ptr %t1240
  %t1257 = fcmp olt double %t1256, bitcast (i64 0 to double)
  br i1 %t1257, label %if.then279, label %if.end280
if.then279:
  store double bitcast (i64 0 to double), ptr %t1240
  br label %if.end280
if.end280:
  %t1258 = load double, ptr %t1240
  %t1259 = fcmp ogt double %t1258, bitcast (i64 4607182418800017408 to double)
  br i1 %t1259, label %if.then281, label %if.end282
if.then281:
  store double bitcast (i64 4607182418800017408 to double), ptr %t1240
  br label %if.end282
if.end282:
  br label %if.end278
if.end278:
  %t1260 = load double, ptr %t1218
  %t1261 = load double, ptr %t1220
  %t1262 = load double, ptr %t1240
  %t1263 = load double, ptr %t1227
  %t1264 = fmul double %t1262, %t1263
  %t1265 = fadd double %t1261, %t1264
  %t1266 = fsub double %t1260, %t1265
  store double %t1266, ptr %t1267
  %t1268 = load double, ptr %t1219
  %t1269 = load double, ptr %t1221
  %t1270 = load double, ptr %t1240
  %t1271 = load double, ptr %t1231
  %t1272 = fmul double %t1270, %t1271
  %t1273 = fadd double %t1269, %t1272
  %t1274 = fsub double %t1268, %t1273
  store double %t1274, ptr %t1275
  %t1276 = load double, ptr %t1267
  %t1277 = load double, ptr %t1267
  %t1278 = fmul double %t1276, %t1277
  %t1279 = load double, ptr %t1275
  %t1280 = load double, ptr %t1275
  %t1281 = fmul double %t1279, %t1280
  %t1282 = fadd double %t1278, %t1281
  %t1283 = fcmp uno double %t1282, %t1282
  %t1284 = call double @llvm.fabs.f64(double %t1282)
  %t1285 = fcmp oeq double %t1284, 0x7FF0000000000000
  %t1287 = fcmp olt double %t1282, 0.0
  %t1288 = or i1 %t1283, %t1285
  %t1286 = or i1 %t1288, %t1287
  br i1 %t1286, label %hotmath.slow283, label %hotmath.fast284
hotmath.slow283:
  %t1289 = call double @ruu_std_sqrt_float(double %t1282, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 236, i32 10)
  br label %hotmath.end285
hotmath.fast284:
  %t1290 = call double @llvm.sqrt.f64(double %t1282)
  br label %hotmath.end285
hotmath.end285:
  %t1291 = phi double [ %t1289, %hotmath.slow283 ], [ %t1290, %hotmath.fast284 ]
  %t1292 = load i32, ptr @ruu_call_depth
  %t1293 = sub i32 %t1292, 1
  store i32 %t1293, ptr @ruu_call_depth
  ret double %t1291
}
define void @ruuf_gfx_fb$3a$3aseg(ptr %p_c, i64 %p_x0, i64 %p_y0, i64 %p_x1, i64 %p_y1, i64 %p_t, i64 %p_color) {
entry:
  %t1303 = alloca ptr
  %t1304 = alloca i64
  %t1305 = alloca i64
  %t1306 = alloca i64
  %t1307 = alloca i64
  %t1308 = alloca i64
  %t1309 = alloca i64
  %t1317 = alloca double
  %t1320 = alloca double
  %t1323 = alloca double
  %t1326 = alloca double
  %t1329 = alloca double
  %t1346 = alloca i64
  %t1358 = alloca i64
  %t1370 = alloca i64
  %t1389 = alloca i64
  %t1403 = alloca i64
  %t1408 = alloca double
  %t1441 = alloca i64
  %t1459 = alloca i64
  %t1476 = alloca double
  %t1525 = alloca i64
  %t1539 = alloca i64
  %t1544 = alloca double
  %t1577 = alloca i64
  %t1595 = alloca i64
  %t1612 = alloca double
  %t1294 = load i32, ptr @ruu_call_depth
  %t1296 = icmp sge i32 %t1294, 10000
  %t1297 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1298 = load ptr, ptr @ruu_stack_limit
  %t1299 = icmp ne ptr %t1298, null
  %t1300 = icmp ult ptr %t1297, %t1298
  %t1301 = and i1 %t1299, %t1300
  %t1302 = or i1 %t1296, %t1301
  br i1 %t1302, label %stk.trap286, label %stk.ok287
stk.trap286:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 243, i32 1)
  unreachable
stk.ok287:
  %t1295 = add i32 %t1294, 1
  store i32 %t1295, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1303
  store i64 %p_x0, ptr %t1304
  store i64 %p_y0, ptr %t1305
  store i64 %p_x1, ptr %t1306
  store i64 %p_y1, ptr %t1307
  store i64 %p_t, ptr %t1308
  store i64 %p_color, ptr %t1309
  %t1310 = load i64, ptr %t1308
  %t1311 = icmp sle i64 %t1310, 0
  br i1 %t1311, label %if.then288, label %if.end289
if.then288:
  %t1312 = load i32, ptr @ruu_call_depth
  %t1313 = sub i32 %t1312, 1
  store i32 %t1313, ptr @ruu_call_depth
  ret void
if.end289:
  %t1314 = load i64, ptr %t1308
  %t1315 = sitofp i64 %t1314 to double
  %t1316 = fdiv double %t1315, bitcast (i64 4611686018427387904 to double)
  store double %t1316, ptr %t1317
  %t1318 = load i64, ptr %t1304
  %t1319 = sitofp i64 %t1318 to double
  store double %t1319, ptr %t1320
  %t1321 = load i64, ptr %t1305
  %t1322 = sitofp i64 %t1321 to double
  store double %t1322, ptr %t1323
  %t1324 = load i64, ptr %t1306
  %t1325 = sitofp i64 %t1324 to double
  store double %t1325, ptr %t1326
  %t1327 = load i64, ptr %t1307
  %t1328 = sitofp i64 %t1327 to double
  store double %t1328, ptr %t1329
  %t1330 = load i64, ptr %t1308
  %t1332 = icmp eq i64 2, 0
  %t1333 = icmp eq i64 2, -1
  %t1331 = or i1 %t1332, %t1333
  br i1 %t1331, label %div.slow290, label %div.fast291
div.slow290:
  %t1334 = call i64 @ruu_rt_intop(i32 3, i64 %t1330, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 250, i32 16)
  br label %div.end292
div.fast291:
  %t1335 = sdiv i64 %t1330, 2
  br label %div.end292
div.end292:
  %t1336 = phi i64 [ %t1334, %div.slow290 ], [ %t1335, %div.fast291 ]
  %t1337 = sext i64 %t1336 to i128
  %t1338 = sext i64 1 to i128
  %t1339 = add i128 %t1337, %t1338
  %t1340 = icmp slt i128 %t1339, -2147483648
  %t1341 = icmp sgt i128 %t1339, 2147483647
  %t1342 = or i1 %t1340, %t1341
  br i1 %t1342, label %int.slow293, label %int.fast294
int.slow293:
  %t1343 = call i64 @ruu_rt_intop(i32 0, i64 %t1336, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 250, i32 21)
  br label %int.end295
int.fast294:
  %t1344 = trunc i128 %t1339 to i64
  br label %int.end295
int.end295:
  %t1345 = phi i64 [ %t1343, %int.slow293 ], [ %t1344, %int.fast294 ]
  store i64 %t1345, ptr %t1346
  %t1347 = load i64, ptr %t1306
  %t1348 = load i64, ptr %t1304
  %t1349 = sext i64 %t1347 to i128
  %t1350 = sext i64 %t1348 to i128
  %t1351 = sub i128 %t1349, %t1350
  %t1352 = icmp slt i128 %t1351, -2147483648
  %t1353 = icmp sgt i128 %t1351, 2147483647
  %t1354 = or i1 %t1352, %t1353
  br i1 %t1354, label %int.slow296, label %int.fast297
int.slow296:
  %t1355 = call i64 @ruu_rt_intop(i32 1, i64 %t1347, i64 %t1348, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 251, i32 15)
  br label %int.end298
int.fast297:
  %t1356 = trunc i128 %t1351 to i64
  br label %int.end298
int.end298:
  %t1357 = phi i64 [ %t1355, %int.slow296 ], [ %t1356, %int.fast297 ]
  store i64 %t1357, ptr %t1358
  %t1359 = load i64, ptr %t1307
  %t1360 = load i64, ptr %t1305
  %t1361 = sext i64 %t1359 to i128
  %t1362 = sext i64 %t1360 to i128
  %t1363 = sub i128 %t1361, %t1362
  %t1364 = icmp slt i128 %t1363, -2147483648
  %t1365 = icmp sgt i128 %t1363, 2147483647
  %t1366 = or i1 %t1364, %t1365
  br i1 %t1366, label %int.slow299, label %int.fast300
int.slow299:
  %t1367 = call i64 @ruu_rt_intop(i32 1, i64 %t1359, i64 %t1360, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 252, i32 15)
  br label %int.end301
int.fast300:
  %t1368 = trunc i128 %t1363 to i64
  br label %int.end301
int.end301:
  %t1369 = phi i64 [ %t1367, %int.slow299 ], [ %t1368, %int.fast300 ]
  store i64 %t1369, ptr %t1370
  %t1371 = load i64, ptr %t1358
  %t1372 = call i64 @ruuf_gfx_fb$3a$3aiabs(i64 %t1371)
  %t1373 = load i64, ptr %t1370
  %t1374 = call i64 @ruuf_gfx_fb$3a$3aiabs(i64 %t1373)
  %t1375 = icmp sge i64 %t1372, %t1374
  br i1 %t1375, label %if.then302, label %if.else304
if.then302:
  %t1376 = load i64, ptr %t1304
  %t1377 = load i64, ptr %t1306
  %t1378 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t1376, i64 %t1377)
  %t1379 = load i64, ptr %t1346
  %t1380 = sext i64 %t1378 to i128
  %t1381 = sext i64 %t1379 to i128
  %t1382 = sub i128 %t1380, %t1381
  %t1383 = icmp slt i128 %t1382, -2147483648
  %t1384 = icmp sgt i128 %t1382, 2147483647
  %t1385 = or i1 %t1383, %t1384
  br i1 %t1385, label %int.slow305, label %int.fast306
int.slow305:
  %t1386 = call i64 @ruu_rt_intop(i32 1, i64 %t1378, i64 %t1379, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 254, i32 26)
  br label %int.end307
int.fast306:
  %t1387 = trunc i128 %t1382 to i64
  br label %int.end307
int.end307:
  %t1388 = phi i64 [ %t1386, %int.slow305 ], [ %t1387, %int.fast306 ]
  store i64 %t1388, ptr %t1389
  %t1390 = load i64, ptr %t1304
  %t1391 = load i64, ptr %t1306
  %t1392 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t1390, i64 %t1391)
  %t1393 = load i64, ptr %t1346
  %t1394 = sext i64 %t1392 to i128
  %t1395 = sext i64 %t1393 to i128
  %t1396 = add i128 %t1394, %t1395
  %t1397 = icmp slt i128 %t1396, -2147483648
  %t1398 = icmp sgt i128 %t1396, 2147483647
  %t1399 = or i1 %t1397, %t1398
  br i1 %t1399, label %int.slow308, label %int.fast309
int.slow308:
  %t1400 = call i64 @ruu_rt_intop(i32 0, i64 %t1392, i64 %t1393, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 255, i32 27)
  br label %int.end310
int.fast309:
  %t1401 = trunc i128 %t1396 to i64
  br label %int.end310
int.end310:
  %t1402 = phi i64 [ %t1400, %int.slow308 ], [ %t1401, %int.fast309 ]
  store i64 %t1402, ptr %t1403
  br label %while.cond311
while.cond311:
  %t1404 = load i64, ptr %t1389
  %t1405 = load i64, ptr %t1403
  %t1406 = icmp sle i64 %t1404, %t1405
  br i1 %t1406, label %while.body312, label %while.end313
while.body312:
  %t1407 = load double, ptr %t1323
  store double %t1407, ptr %t1408
  %t1409 = load i64, ptr %t1358
  %t1410 = icmp eq i64 %t1409, 0
  %t1411 = xor i1 %t1410, 1
  br i1 %t1411, label %if.then314, label %if.end315
if.then314:
  %t1412 = load double, ptr %t1323
  %t1413 = load i64, ptr %t1389
  %t1414 = sitofp i64 %t1413 to double
  %t1415 = load double, ptr %t1320
  %t1416 = fsub double %t1414, %t1415
  %t1417 = load i64, ptr %t1370
  %t1418 = sitofp i64 %t1417 to double
  %t1419 = fmul double %t1416, %t1418
  %t1420 = load i64, ptr %t1358
  %t1421 = sitofp i64 %t1420 to double
  %t1422 = fdiv double %t1419, %t1421
  %t1423 = fadd double %t1412, %t1422
  store double %t1423, ptr %t1408
  br label %if.end315
if.end315:
  %t1424 = load double, ptr %t1408
  %t1425 = fcmp oge double %t1424, 0xC1E0000000000000
  %t1426 = fcmp olt double %t1424, 0x41E0000000000000
  %t1427 = and i1 %t1425, %t1426
  br i1 %t1427, label %f2i.fast317, label %f2i.slow316
f2i.slow316:
  %t1428 = call i64 @ruu_rt_f64_to_int(double %t1424, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 259, i32 19)
  br label %f2i.end318
f2i.fast317:
  %t1429 = fptosi double %t1424 to i64
  br label %f2i.end318
f2i.end318:
  %t1430 = phi i64 [ %t1428, %f2i.slow316 ], [ %t1429, %f2i.fast317 ]
  %t1431 = load i64, ptr %t1346
  %t1432 = sext i64 %t1430 to i128
  %t1433 = sext i64 %t1431 to i128
  %t1434 = sub i128 %t1432, %t1433
  %t1435 = icmp slt i128 %t1434, -2147483648
  %t1436 = icmp sgt i128 %t1434, 2147483647
  %t1437 = or i1 %t1435, %t1436
  br i1 %t1437, label %int.slow319, label %int.fast320
int.slow319:
  %t1438 = call i64 @ruu_rt_intop(i32 1, i64 %t1430, i64 %t1431, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 259, i32 29)
  br label %int.end321
int.fast320:
  %t1439 = trunc i128 %t1434 to i64
  br label %int.end321
int.end321:
  %t1440 = phi i64 [ %t1438, %int.slow319 ], [ %t1439, %int.fast320 ]
  store i64 %t1440, ptr %t1441
  %t1442 = load double, ptr %t1408
  %t1443 = fcmp oge double %t1442, 0xC1E0000000000000
  %t1444 = fcmp olt double %t1442, 0x41E0000000000000
  %t1445 = and i1 %t1443, %t1444
  br i1 %t1445, label %f2i.fast323, label %f2i.slow322
f2i.slow322:
  %t1446 = call i64 @ruu_rt_f64_to_int(double %t1442, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 260, i32 20)
  br label %f2i.end324
f2i.fast323:
  %t1447 = fptosi double %t1442 to i64
  br label %f2i.end324
f2i.end324:
  %t1448 = phi i64 [ %t1446, %f2i.slow322 ], [ %t1447, %f2i.fast323 ]
  %t1449 = load i64, ptr %t1346
  %t1450 = sext i64 %t1448 to i128
  %t1451 = sext i64 %t1449 to i128
  %t1452 = add i128 %t1450, %t1451
  %t1453 = icmp slt i128 %t1452, -2147483648
  %t1454 = icmp sgt i128 %t1452, 2147483647
  %t1455 = or i1 %t1453, %t1454
  br i1 %t1455, label %int.slow325, label %int.fast326
int.slow325:
  %t1456 = call i64 @ruu_rt_intop(i32 0, i64 %t1448, i64 %t1449, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 260, i32 30)
  br label %int.end327
int.fast326:
  %t1457 = trunc i128 %t1452 to i64
  br label %int.end327
int.end327:
  %t1458 = phi i64 [ %t1456, %int.slow325 ], [ %t1457, %int.fast326 ]
  store i64 %t1458, ptr %t1459
  br label %while.cond328
while.cond328:
  %t1460 = load i64, ptr %t1441
  %t1461 = load i64, ptr %t1459
  %t1462 = icmp sle i64 %t1460, %t1461
  br i1 %t1462, label %while.body329, label %while.end330
while.body329:
  %t1463 = load double, ptr %t1317
  %t1464 = fadd double %t1463, bitcast (i64 4602678819172646912 to double)
  %t1465 = load i64, ptr %t1389
  %t1466 = sitofp i64 %t1465 to double
  %t1467 = load i64, ptr %t1441
  %t1468 = sitofp i64 %t1467 to double
  %t1469 = load double, ptr %t1320
  %t1470 = load double, ptr %t1323
  %t1471 = load double, ptr %t1326
  %t1472 = load double, ptr %t1329
  %t1473 = call double @ruuf_gfx_fb$3a$3aseg_dist(double %t1466, double %t1468, double %t1469, double %t1470, double %t1471, double %t1472)
  %t1474 = fsub double %t1464, %t1473
  %t1475 = call double @ruuf_gfx_fb$3a$3aunit(double %t1474)
  store double %t1475, ptr %t1476
  %t1477 = load double, ptr %t1476
  %t1478 = fcmp ogt double %t1477, bitcast (i64 0 to double)
  br i1 %t1478, label %if.then331, label %if.end332
if.then331:
  %t1479 = load ptr, ptr %t1303
  %t1480 = load i64, ptr %t1389
  %t1481 = load i64, ptr %t1441
  %t1482 = load i64, ptr %t1309
  %t1483 = load double, ptr %t1476
  %t1484 = fmul double %t1483, bitcast (i64 4643176031446892544 to double)
  %t1485 = fadd double %t1484, bitcast (i64 4602678819172646912 to double)
  %t1486 = fcmp oge double %t1485, 0x0000000000000000
  %t1487 = fcmp olt double %t1485, 0x41F0000000000000
  %t1488 = and i1 %t1486, %t1487
  br i1 %t1488, label %f2i.fast334, label %f2i.slow333
f2i.slow333:
  %t1489 = call i64 @ruu_rt_f64_to_int(double %t1485, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 263, i32 61)
  br label %f2i.end335
f2i.fast334:
  %t1490 = fptoui double %t1485 to i64
  br label %f2i.end335
f2i.end335:
  %t1491 = phi i64 [ %t1489, %f2i.slow333 ], [ %t1490, %f2i.fast334 ]
  call void @ruuf_gfx_fb$3a$3aplot(ptr %t1479, i64 %t1480, i64 %t1481, i64 %t1482, i64 %t1491)
  br label %if.end332
if.end332:
  %t1492 = load i64, ptr %t1441
  %t1493 = sext i64 %t1492 to i128
  %t1494 = sext i64 1 to i128
  %t1495 = add i128 %t1493, %t1494
  %t1496 = icmp slt i128 %t1495, -2147483648
  %t1497 = icmp sgt i128 %t1495, 2147483647
  %t1498 = or i1 %t1496, %t1497
  br i1 %t1498, label %int.slow336, label %int.fast337
int.slow336:
  %t1499 = call i64 @ruu_rt_intop(i32 0, i64 %t1492, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 264, i32 11)
  br label %int.end338
int.fast337:
  %t1500 = trunc i128 %t1495 to i64
  br label %int.end338
int.end338:
  %t1501 = phi i64 [ %t1499, %int.slow336 ], [ %t1500, %int.fast337 ]
  store i64 %t1501, ptr %t1441
  br label %while.cond328
while.end330:
  %t1502 = load i64, ptr %t1389
  %t1503 = sext i64 %t1502 to i128
  %t1504 = sext i64 1 to i128
  %t1505 = add i128 %t1503, %t1504
  %t1506 = icmp slt i128 %t1505, -2147483648
  %t1507 = icmp sgt i128 %t1505, 2147483647
  %t1508 = or i1 %t1506, %t1507
  br i1 %t1508, label %int.slow339, label %int.fast340
int.slow339:
  %t1509 = call i64 @ruu_rt_intop(i32 0, i64 %t1502, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 266, i32 9)
  br label %int.end341
int.fast340:
  %t1510 = trunc i128 %t1505 to i64
  br label %int.end341
int.end341:
  %t1511 = phi i64 [ %t1509, %int.slow339 ], [ %t1510, %int.fast340 ]
  store i64 %t1511, ptr %t1389
  br label %while.cond311
while.end313:
  br label %if.end303
if.else304:
  %t1512 = load i64, ptr %t1305
  %t1513 = load i64, ptr %t1307
  %t1514 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t1512, i64 %t1513)
  %t1515 = load i64, ptr %t1346
  %t1516 = sext i64 %t1514 to i128
  %t1517 = sext i64 %t1515 to i128
  %t1518 = sub i128 %t1516, %t1517
  %t1519 = icmp slt i128 %t1518, -2147483648
  %t1520 = icmp sgt i128 %t1518, 2147483647
  %t1521 = or i1 %t1519, %t1520
  br i1 %t1521, label %int.slow342, label %int.fast343
int.slow342:
  %t1522 = call i64 @ruu_rt_intop(i32 1, i64 %t1514, i64 %t1515, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 269, i32 26)
  br label %int.end344
int.fast343:
  %t1523 = trunc i128 %t1518 to i64
  br label %int.end344
int.end344:
  %t1524 = phi i64 [ %t1522, %int.slow342 ], [ %t1523, %int.fast343 ]
  store i64 %t1524, ptr %t1525
  %t1526 = load i64, ptr %t1305
  %t1527 = load i64, ptr %t1307
  %t1528 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t1526, i64 %t1527)
  %t1529 = load i64, ptr %t1346
  %t1530 = sext i64 %t1528 to i128
  %t1531 = sext i64 %t1529 to i128
  %t1532 = add i128 %t1530, %t1531
  %t1533 = icmp slt i128 %t1532, -2147483648
  %t1534 = icmp sgt i128 %t1532, 2147483647
  %t1535 = or i1 %t1533, %t1534
  br i1 %t1535, label %int.slow345, label %int.fast346
int.slow345:
  %t1536 = call i64 @ruu_rt_intop(i32 0, i64 %t1528, i64 %t1529, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 270, i32 27)
  br label %int.end347
int.fast346:
  %t1537 = trunc i128 %t1532 to i64
  br label %int.end347
int.end347:
  %t1538 = phi i64 [ %t1536, %int.slow345 ], [ %t1537, %int.fast346 ]
  store i64 %t1538, ptr %t1539
  br label %while.cond348
while.cond348:
  %t1540 = load i64, ptr %t1525
  %t1541 = load i64, ptr %t1539
  %t1542 = icmp sle i64 %t1540, %t1541
  br i1 %t1542, label %while.body349, label %while.end350
while.body349:
  %t1543 = load double, ptr %t1320
  store double %t1543, ptr %t1544
  %t1545 = load i64, ptr %t1370
  %t1546 = icmp eq i64 %t1545, 0
  %t1547 = xor i1 %t1546, 1
  br i1 %t1547, label %if.then351, label %if.end352
if.then351:
  %t1548 = load double, ptr %t1320
  %t1549 = load i64, ptr %t1525
  %t1550 = sitofp i64 %t1549 to double
  %t1551 = load double, ptr %t1323
  %t1552 = fsub double %t1550, %t1551
  %t1553 = load i64, ptr %t1358
  %t1554 = sitofp i64 %t1553 to double
  %t1555 = fmul double %t1552, %t1554
  %t1556 = load i64, ptr %t1370
  %t1557 = sitofp i64 %t1556 to double
  %t1558 = fdiv double %t1555, %t1557
  %t1559 = fadd double %t1548, %t1558
  store double %t1559, ptr %t1544
  br label %if.end352
if.end352:
  %t1560 = load double, ptr %t1544
  %t1561 = fcmp oge double %t1560, 0xC1E0000000000000
  %t1562 = fcmp olt double %t1560, 0x41E0000000000000
  %t1563 = and i1 %t1561, %t1562
  br i1 %t1563, label %f2i.fast354, label %f2i.slow353
f2i.slow353:
  %t1564 = call i64 @ruu_rt_f64_to_int(double %t1560, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 274, i32 19)
  br label %f2i.end355
f2i.fast354:
  %t1565 = fptosi double %t1560 to i64
  br label %f2i.end355
f2i.end355:
  %t1566 = phi i64 [ %t1564, %f2i.slow353 ], [ %t1565, %f2i.fast354 ]
  %t1567 = load i64, ptr %t1346
  %t1568 = sext i64 %t1566 to i128
  %t1569 = sext i64 %t1567 to i128
  %t1570 = sub i128 %t1568, %t1569
  %t1571 = icmp slt i128 %t1570, -2147483648
  %t1572 = icmp sgt i128 %t1570, 2147483647
  %t1573 = or i1 %t1571, %t1572
  br i1 %t1573, label %int.slow356, label %int.fast357
int.slow356:
  %t1574 = call i64 @ruu_rt_intop(i32 1, i64 %t1566, i64 %t1567, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 274, i32 29)
  br label %int.end358
int.fast357:
  %t1575 = trunc i128 %t1570 to i64
  br label %int.end358
int.end358:
  %t1576 = phi i64 [ %t1574, %int.slow356 ], [ %t1575, %int.fast357 ]
  store i64 %t1576, ptr %t1577
  %t1578 = load double, ptr %t1544
  %t1579 = fcmp oge double %t1578, 0xC1E0000000000000
  %t1580 = fcmp olt double %t1578, 0x41E0000000000000
  %t1581 = and i1 %t1579, %t1580
  br i1 %t1581, label %f2i.fast360, label %f2i.slow359
f2i.slow359:
  %t1582 = call i64 @ruu_rt_f64_to_int(double %t1578, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 275, i32 20)
  br label %f2i.end361
f2i.fast360:
  %t1583 = fptosi double %t1578 to i64
  br label %f2i.end361
f2i.end361:
  %t1584 = phi i64 [ %t1582, %f2i.slow359 ], [ %t1583, %f2i.fast360 ]
  %t1585 = load i64, ptr %t1346
  %t1586 = sext i64 %t1584 to i128
  %t1587 = sext i64 %t1585 to i128
  %t1588 = add i128 %t1586, %t1587
  %t1589 = icmp slt i128 %t1588, -2147483648
  %t1590 = icmp sgt i128 %t1588, 2147483647
  %t1591 = or i1 %t1589, %t1590
  br i1 %t1591, label %int.slow362, label %int.fast363
int.slow362:
  %t1592 = call i64 @ruu_rt_intop(i32 0, i64 %t1584, i64 %t1585, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 275, i32 30)
  br label %int.end364
int.fast363:
  %t1593 = trunc i128 %t1588 to i64
  br label %int.end364
int.end364:
  %t1594 = phi i64 [ %t1592, %int.slow362 ], [ %t1593, %int.fast363 ]
  store i64 %t1594, ptr %t1595
  br label %while.cond365
while.cond365:
  %t1596 = load i64, ptr %t1577
  %t1597 = load i64, ptr %t1595
  %t1598 = icmp sle i64 %t1596, %t1597
  br i1 %t1598, label %while.body366, label %while.end367
while.body366:
  %t1599 = load double, ptr %t1317
  %t1600 = fadd double %t1599, bitcast (i64 4602678819172646912 to double)
  %t1601 = load i64, ptr %t1577
  %t1602 = sitofp i64 %t1601 to double
  %t1603 = load i64, ptr %t1525
  %t1604 = sitofp i64 %t1603 to double
  %t1605 = load double, ptr %t1320
  %t1606 = load double, ptr %t1323
  %t1607 = load double, ptr %t1326
  %t1608 = load double, ptr %t1329
  %t1609 = call double @ruuf_gfx_fb$3a$3aseg_dist(double %t1602, double %t1604, double %t1605, double %t1606, double %t1607, double %t1608)
  %t1610 = fsub double %t1600, %t1609
  %t1611 = call double @ruuf_gfx_fb$3a$3aunit(double %t1610)
  store double %t1611, ptr %t1612
  %t1613 = load double, ptr %t1612
  %t1614 = fcmp ogt double %t1613, bitcast (i64 0 to double)
  br i1 %t1614, label %if.then368, label %if.end369
if.then368:
  %t1615 = load ptr, ptr %t1303
  %t1616 = load i64, ptr %t1577
  %t1617 = load i64, ptr %t1525
  %t1618 = load i64, ptr %t1309
  %t1619 = load double, ptr %t1612
  %t1620 = fmul double %t1619, bitcast (i64 4643176031446892544 to double)
  %t1621 = fadd double %t1620, bitcast (i64 4602678819172646912 to double)
  %t1622 = fcmp oge double %t1621, 0x0000000000000000
  %t1623 = fcmp olt double %t1621, 0x41F0000000000000
  %t1624 = and i1 %t1622, %t1623
  br i1 %t1624, label %f2i.fast371, label %f2i.slow370
f2i.slow370:
  %t1625 = call i64 @ruu_rt_f64_to_int(double %t1621, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 278, i32 61)
  br label %f2i.end372
f2i.fast371:
  %t1626 = fptoui double %t1621 to i64
  br label %f2i.end372
f2i.end372:
  %t1627 = phi i64 [ %t1625, %f2i.slow370 ], [ %t1626, %f2i.fast371 ]
  call void @ruuf_gfx_fb$3a$3aplot(ptr %t1615, i64 %t1616, i64 %t1617, i64 %t1618, i64 %t1627)
  br label %if.end369
if.end369:
  %t1628 = load i64, ptr %t1577
  %t1629 = sext i64 %t1628 to i128
  %t1630 = sext i64 1 to i128
  %t1631 = add i128 %t1629, %t1630
  %t1632 = icmp slt i128 %t1631, -2147483648
  %t1633 = icmp sgt i128 %t1631, 2147483647
  %t1634 = or i1 %t1632, %t1633
  br i1 %t1634, label %int.slow373, label %int.fast374
int.slow373:
  %t1635 = call i64 @ruu_rt_intop(i32 0, i64 %t1628, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 279, i32 11)
  br label %int.end375
int.fast374:
  %t1636 = trunc i128 %t1631 to i64
  br label %int.end375
int.end375:
  %t1637 = phi i64 [ %t1635, %int.slow373 ], [ %t1636, %int.fast374 ]
  store i64 %t1637, ptr %t1577
  br label %while.cond365
while.end367:
  %t1638 = load i64, ptr %t1525
  %t1639 = sext i64 %t1638 to i128
  %t1640 = sext i64 1 to i128
  %t1641 = add i128 %t1639, %t1640
  %t1642 = icmp slt i128 %t1641, -2147483648
  %t1643 = icmp sgt i128 %t1641, 2147483647
  %t1644 = or i1 %t1642, %t1643
  br i1 %t1644, label %int.slow376, label %int.fast377
int.slow376:
  %t1645 = call i64 @ruu_rt_intop(i32 0, i64 %t1638, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 281, i32 9)
  br label %int.end378
int.fast377:
  %t1646 = trunc i128 %t1641 to i64
  br label %int.end378
int.end378:
  %t1647 = phi i64 [ %t1645, %int.slow376 ], [ %t1646, %int.fast377 ]
  store i64 %t1647, ptr %t1525
  br label %while.cond348
while.end350:
  br label %if.end303
if.end303:
  %t1648 = load i32, ptr @ruu_call_depth
  %t1649 = sub i32 %t1648, 1
  store i32 %t1649, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aline(ptr %p_c, i64 %p_x0, i64 %p_y0, i64 %p_x1, i64 %p_y1, i64 %p_color) {
entry:
  %t1659 = alloca ptr
  %t1660 = alloca i64
  %t1661 = alloca i64
  %t1662 = alloca i64
  %t1663 = alloca i64
  %t1664 = alloca i64
  %t1650 = load i32, ptr @ruu_call_depth
  %t1652 = icmp sge i32 %t1650, 10000
  %t1653 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1654 = load ptr, ptr @ruu_stack_limit
  %t1655 = icmp ne ptr %t1654, null
  %t1656 = icmp ult ptr %t1653, %t1654
  %t1657 = and i1 %t1655, %t1656
  %t1658 = or i1 %t1652, %t1657
  br i1 %t1658, label %stk.trap379, label %stk.ok380
stk.trap379:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 287, i32 1)
  unreachable
stk.ok380:
  %t1651 = add i32 %t1650, 1
  store i32 %t1651, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1659
  store i64 %p_x0, ptr %t1660
  store i64 %p_y0, ptr %t1661
  store i64 %p_x1, ptr %t1662
  store i64 %p_y1, ptr %t1663
  store i64 %p_color, ptr %t1664
  %t1665 = load ptr, ptr %t1659
  %t1666 = load i64, ptr %t1660
  %t1667 = load i64, ptr %t1661
  %t1668 = load i64, ptr %t1662
  %t1669 = load i64, ptr %t1663
  %t1670 = load i64, ptr %t1664
  call void @ruuf_gfx_fb$3a$3aseg(ptr %t1665, i64 %t1666, i64 %t1667, i64 %t1668, i64 %t1669, i64 1, i64 %t1670)
  %t1671 = load i32, ptr @ruu_call_depth
  %t1672 = sub i32 %t1671, 1
  store i32 %t1672, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3astroke_line(ptr %p_c, i64 %p_x0, i64 %p_y0, i64 %p_x1, i64 %p_y1, i64 %p_t, i64 %p_color) {
entry:
  %t1682 = alloca ptr
  %t1683 = alloca i64
  %t1684 = alloca i64
  %t1685 = alloca i64
  %t1686 = alloca i64
  %t1687 = alloca i64
  %t1688 = alloca i64
  %t1673 = load i32, ptr @ruu_call_depth
  %t1675 = icmp sge i32 %t1673, 10000
  %t1676 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1677 = load ptr, ptr @ruu_stack_limit
  %t1678 = icmp ne ptr %t1677, null
  %t1679 = icmp ult ptr %t1676, %t1677
  %t1680 = and i1 %t1678, %t1679
  %t1681 = or i1 %t1675, %t1680
  br i1 %t1681, label %stk.trap381, label %stk.ok382
stk.trap381:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 292, i32 1)
  unreachable
stk.ok382:
  %t1674 = add i32 %t1673, 1
  store i32 %t1674, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1682
  store i64 %p_x0, ptr %t1683
  store i64 %p_y0, ptr %t1684
  store i64 %p_x1, ptr %t1685
  store i64 %p_y1, ptr %t1686
  store i64 %p_t, ptr %t1687
  store i64 %p_color, ptr %t1688
  %t1689 = load ptr, ptr %t1682
  %t1690 = load i64, ptr %t1683
  %t1691 = load i64, ptr %t1684
  %t1692 = load i64, ptr %t1685
  %t1693 = load i64, ptr %t1686
  %t1694 = load i64, ptr %t1687
  %t1695 = load i64, ptr %t1688
  call void @ruuf_gfx_fb$3a$3aseg(ptr %t1689, i64 %t1690, i64 %t1691, i64 %t1692, i64 %t1693, i64 %t1694, i64 %t1695)
  %t1696 = load i32, ptr @ruu_call_depth
  %t1697 = sub i32 %t1696, 1
  store i32 %t1697, ptr @ruu_call_depth
  ret void
}
define double @ruuf_gfx_fb$3a$3aunit(double %p_v) {
entry:
  %t1707 = alloca double
  %t1698 = load i32, ptr @ruu_call_depth
  %t1700 = icmp sge i32 %t1698, 10000
  %t1701 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1702 = load ptr, ptr @ruu_stack_limit
  %t1703 = icmp ne ptr %t1702, null
  %t1704 = icmp ult ptr %t1701, %t1702
  %t1705 = and i1 %t1703, %t1704
  %t1706 = or i1 %t1700, %t1705
  br i1 %t1706, label %stk.trap383, label %stk.ok384
stk.trap383:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 296, i32 1)
  unreachable
stk.ok384:
  %t1699 = add i32 %t1698, 1
  store i32 %t1699, ptr @ruu_call_depth
  store double %p_v, ptr %t1707
  %t1708 = load double, ptr %t1707
  %t1709 = fcmp olt double %t1708, bitcast (i64 0 to double)
  br i1 %t1709, label %if.then385, label %if.end386
if.then385:
  %t1710 = load i32, ptr @ruu_call_depth
  %t1711 = sub i32 %t1710, 1
  store i32 %t1711, ptr @ruu_call_depth
  ret double bitcast (i64 0 to double)
if.end386:
  %t1712 = load double, ptr %t1707
  %t1713 = fcmp ogt double %t1712, bitcast (i64 4607182418800017408 to double)
  br i1 %t1713, label %if.then387, label %if.end388
if.then387:
  %t1714 = load i32, ptr @ruu_call_depth
  %t1715 = sub i32 %t1714, 1
  store i32 %t1715, ptr @ruu_call_depth
  ret double bitcast (i64 4607182418800017408 to double)
if.end388:
  %t1716 = load double, ptr %t1707
  %t1717 = load i32, ptr @ruu_call_depth
  %t1718 = sub i32 %t1717, 1
  store i32 %t1718, ptr @ruu_call_depth
  ret double %t1716
}
define i64 @ruuf_gfx_fb$3a$3acover_of(double %p_v) {
entry:
  %t1728 = alloca double
  %t1719 = load i32, ptr @ruu_call_depth
  %t1721 = icmp sge i32 %t1719, 10000
  %t1722 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1723 = load ptr, ptr @ruu_stack_limit
  %t1724 = icmp ne ptr %t1723, null
  %t1725 = icmp ult ptr %t1722, %t1723
  %t1726 = and i1 %t1724, %t1725
  %t1727 = or i1 %t1721, %t1726
  br i1 %t1727, label %stk.trap389, label %stk.ok390
stk.trap389:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 302, i32 1)
  unreachable
stk.ok390:
  %t1720 = add i32 %t1719, 1
  store i32 %t1720, ptr @ruu_call_depth
  store double %p_v, ptr %t1728
  %t1729 = load double, ptr %t1728
  %t1730 = call double @ruuf_gfx_fb$3a$3aunit(double %t1729)
  %t1731 = fmul double %t1730, bitcast (i64 4643176031446892544 to double)
  %t1732 = fadd double %t1731, bitcast (i64 4602678819172646912 to double)
  %t1733 = fcmp oge double %t1732, 0x0000000000000000
  %t1734 = fcmp olt double %t1732, 0x41F0000000000000
  %t1735 = and i1 %t1733, %t1734
  br i1 %t1735, label %f2i.fast392, label %f2i.slow391
f2i.slow391:
  %t1736 = call i64 @ruu_rt_f64_to_int(double %t1732, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 303, i32 34)
  br label %f2i.end393
f2i.fast392:
  %t1737 = fptoui double %t1732 to i64
  br label %f2i.end393
f2i.end393:
  %t1738 = phi i64 [ %t1736, %f2i.slow391 ], [ %t1737, %f2i.fast392 ]
  %t1739 = load i32, ptr @ruu_call_depth
  %t1740 = sub i32 %t1739, 1
  store i32 %t1740, ptr @ruu_call_depth
  ret i64 %t1738
}
define void @ruuf_gfx_fb$3a$3afill_circle(ptr %p_c, i64 %p_cx, i64 %p_cy, i64 %p_r, i64 %p_color) {
entry:
  %t1750 = alloca ptr
  %t1751 = alloca i64
  %t1752 = alloca i64
  %t1753 = alloca i64
  %t1754 = alloca i64
  %t1741 = load i32, ptr @ruu_call_depth
  %t1743 = icmp sge i32 %t1741, 10000
  %t1744 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1745 = load ptr, ptr @ruu_stack_limit
  %t1746 = icmp ne ptr %t1745, null
  %t1747 = icmp ult ptr %t1744, %t1745
  %t1748 = and i1 %t1746, %t1747
  %t1749 = or i1 %t1743, %t1748
  br i1 %t1749, label %stk.trap394, label %stk.ok395
stk.trap394:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 307, i32 1)
  unreachable
stk.ok395:
  %t1742 = add i32 %t1741, 1
  store i32 %t1742, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1750
  store i64 %p_cx, ptr %t1751
  store i64 %p_cy, ptr %t1752
  store i64 %p_r, ptr %t1753
  store i64 %p_color, ptr %t1754
  %t1755 = load ptr, ptr %t1750
  %t1756 = load i64, ptr %t1751
  %t1757 = load i64, ptr %t1752
  %t1758 = load i64, ptr %t1753
  %t1759 = load i64, ptr %t1753
  %t1760 = load i64, ptr %t1754
  call void @ruuf_gfx_fb$3a$3aring(ptr %t1755, i64 %t1756, i64 %t1757, i64 %t1758, i64 %t1759, i64 %t1760)
  %t1761 = load i32, ptr @ruu_call_depth
  %t1762 = sub i32 %t1761, 1
  store i32 %t1762, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3aring(ptr %p_c, i64 %p_cx, i64 %p_cy, i64 %p_r, i64 %p_t, i64 %p_color) {
entry:
  %t1772 = alloca ptr
  %t1773 = alloca i64
  %t1774 = alloca i64
  %t1775 = alloca i64
  %t1776 = alloca i64
  %t1777 = alloca i64
  %t1787 = alloca double
  %t1800 = alloca double
  %t1821 = alloca i64
  %t1864 = alloca i64
  %t1899 = alloca double
  %t1912 = alloca double
  %t1929 = alloca double
  %t1935 = alloca double
  %t1954 = alloca i64
  %t1763 = load i32, ptr @ruu_call_depth
  %t1765 = icmp sge i32 %t1763, 10000
  %t1766 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1767 = load ptr, ptr @ruu_stack_limit
  %t1768 = icmp ne ptr %t1767, null
  %t1769 = icmp ult ptr %t1766, %t1767
  %t1770 = and i1 %t1768, %t1769
  %t1771 = or i1 %t1765, %t1770
  br i1 %t1771, label %stk.trap396, label %stk.ok397
stk.trap396:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 312, i32 1)
  unreachable
stk.ok397:
  %t1764 = add i32 %t1763, 1
  store i32 %t1764, ptr @ruu_call_depth
  store ptr %p_c, ptr %t1772
  store i64 %p_cx, ptr %t1773
  store i64 %p_cy, ptr %t1774
  store i64 %p_r, ptr %t1775
  store i64 %p_t, ptr %t1776
  store i64 %p_color, ptr %t1777
  %t1778 = load i64, ptr %t1775
  %t1779 = icmp sle i64 %t1778, 0
  br i1 %t1779, label %logic.end399, label %logic.rhs398
logic.rhs398:
  %t1780 = load i64, ptr %t1776
  %t1781 = icmp sle i64 %t1780, 0
  br label %logic.end399
logic.end399:
  %t1782 = phi i1 [ 1, %stk.ok397 ], [ %t1781, %logic.rhs398 ]
  br i1 %t1782, label %if.then400, label %if.end401
if.then400:
  %t1783 = load i32, ptr @ruu_call_depth
  %t1784 = sub i32 %t1783, 1
  store i32 %t1784, ptr @ruu_call_depth
  ret void
if.end401:
  %t1785 = load i64, ptr %t1775
  %t1786 = sitofp i64 %t1785 to double
  store double %t1786, ptr %t1787
  %t1788 = load i64, ptr %t1775
  %t1789 = load i64, ptr %t1776
  %t1790 = sext i64 %t1788 to i128
  %t1791 = sext i64 %t1789 to i128
  %t1792 = sub i128 %t1790, %t1791
  %t1793 = icmp slt i128 %t1792, -2147483648
  %t1794 = icmp sgt i128 %t1792, 2147483647
  %t1795 = or i1 %t1793, %t1794
  br i1 %t1795, label %int.slow402, label %int.fast403
int.slow402:
  %t1796 = call i64 @ruu_rt_intop(i32 1, i64 %t1788, i64 %t1789, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 315, i32 18)
  br label %int.end404
int.fast403:
  %t1797 = trunc i128 %t1792 to i64
  br label %int.end404
int.end404:
  %t1798 = phi i64 [ %t1796, %int.slow402 ], [ %t1797, %int.fast403 ]
  %t1799 = sitofp i64 %t1798 to double
  store double %t1799, ptr %t1800
  %t1801 = load i64, ptr %t1774
  %t1802 = load i64, ptr %t1775
  %t1803 = sext i64 %t1801 to i128
  %t1804 = sext i64 %t1802 to i128
  %t1805 = sub i128 %t1803, %t1804
  %t1806 = icmp slt i128 %t1805, -2147483648
  %t1807 = icmp sgt i128 %t1805, 2147483647
  %t1808 = or i1 %t1806, %t1807
  br i1 %t1808, label %int.slow405, label %int.fast406
int.slow405:
  %t1809 = call i64 @ruu_rt_intop(i32 1, i64 %t1801, i64 %t1802, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 316, i32 14)
  br label %int.end407
int.fast406:
  %t1810 = trunc i128 %t1805 to i64
  br label %int.end407
int.end407:
  %t1811 = phi i64 [ %t1809, %int.slow405 ], [ %t1810, %int.fast406 ]
  %t1812 = sext i64 %t1811 to i128
  %t1813 = sext i64 1 to i128
  %t1814 = sub i128 %t1812, %t1813
  %t1815 = icmp slt i128 %t1814, -2147483648
  %t1816 = icmp sgt i128 %t1814, 2147483647
  %t1817 = or i1 %t1815, %t1816
  br i1 %t1817, label %int.slow408, label %int.fast409
int.slow408:
  %t1818 = call i64 @ruu_rt_intop(i32 1, i64 %t1811, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 316, i32 18)
  br label %int.end410
int.fast409:
  %t1819 = trunc i128 %t1814 to i64
  br label %int.end410
int.end410:
  %t1820 = phi i64 [ %t1818, %int.slow408 ], [ %t1819, %int.fast409 ]
  store i64 %t1820, ptr %t1821
  br label %while.cond411
while.cond411:
  %t1822 = load i64, ptr %t1821
  %t1823 = load i64, ptr %t1774
  %t1824 = load i64, ptr %t1775
  %t1825 = sext i64 %t1823 to i128
  %t1826 = sext i64 %t1824 to i128
  %t1827 = add i128 %t1825, %t1826
  %t1828 = icmp slt i128 %t1827, -2147483648
  %t1829 = icmp sgt i128 %t1827, 2147483647
  %t1830 = or i1 %t1828, %t1829
  br i1 %t1830, label %int.slow414, label %int.fast415
int.slow414:
  %t1831 = call i64 @ruu_rt_intop(i32 0, i64 %t1823, i64 %t1824, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 317, i32 17)
  br label %int.end416
int.fast415:
  %t1832 = trunc i128 %t1827 to i64
  br label %int.end416
int.end416:
  %t1833 = phi i64 [ %t1831, %int.slow414 ], [ %t1832, %int.fast415 ]
  %t1834 = sext i64 %t1833 to i128
  %t1835 = sext i64 1 to i128
  %t1836 = add i128 %t1834, %t1835
  %t1837 = icmp slt i128 %t1836, -2147483648
  %t1838 = icmp sgt i128 %t1836, 2147483647
  %t1839 = or i1 %t1837, %t1838
  br i1 %t1839, label %int.slow417, label %int.fast418
int.slow417:
  %t1840 = call i64 @ruu_rt_intop(i32 0, i64 %t1833, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 317, i32 21)
  br label %int.end419
int.fast418:
  %t1841 = trunc i128 %t1836 to i64
  br label %int.end419
int.end419:
  %t1842 = phi i64 [ %t1840, %int.slow417 ], [ %t1841, %int.fast418 ]
  %t1843 = icmp sle i64 %t1822, %t1842
  br i1 %t1843, label %while.body412, label %while.end413
while.body412:
  %t1844 = load i64, ptr %t1773
  %t1845 = load i64, ptr %t1775
  %t1846 = sext i64 %t1844 to i128
  %t1847 = sext i64 %t1845 to i128
  %t1848 = sub i128 %t1846, %t1847
  %t1849 = icmp slt i128 %t1848, -2147483648
  %t1850 = icmp sgt i128 %t1848, 2147483647
  %t1851 = or i1 %t1849, %t1850
  br i1 %t1851, label %int.slow420, label %int.fast421
int.slow420:
  %t1852 = call i64 @ruu_rt_intop(i32 1, i64 %t1844, i64 %t1845, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 318, i32 16)
  br label %int.end422
int.fast421:
  %t1853 = trunc i128 %t1848 to i64
  br label %int.end422
int.end422:
  %t1854 = phi i64 [ %t1852, %int.slow420 ], [ %t1853, %int.fast421 ]
  %t1855 = sext i64 %t1854 to i128
  %t1856 = sext i64 1 to i128
  %t1857 = sub i128 %t1855, %t1856
  %t1858 = icmp slt i128 %t1857, -2147483648
  %t1859 = icmp sgt i128 %t1857, 2147483647
  %t1860 = or i1 %t1858, %t1859
  br i1 %t1860, label %int.slow423, label %int.fast424
int.slow423:
  %t1861 = call i64 @ruu_rt_intop(i32 1, i64 %t1854, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 318, i32 20)
  br label %int.end425
int.fast424:
  %t1862 = trunc i128 %t1857 to i64
  br label %int.end425
int.end425:
  %t1863 = phi i64 [ %t1861, %int.slow423 ], [ %t1862, %int.fast424 ]
  store i64 %t1863, ptr %t1864
  br label %while.cond426
while.cond426:
  %t1865 = load i64, ptr %t1864
  %t1866 = load i64, ptr %t1773
  %t1867 = load i64, ptr %t1775
  %t1868 = sext i64 %t1866 to i128
  %t1869 = sext i64 %t1867 to i128
  %t1870 = add i128 %t1868, %t1869
  %t1871 = icmp slt i128 %t1870, -2147483648
  %t1872 = icmp sgt i128 %t1870, 2147483647
  %t1873 = or i1 %t1871, %t1872
  br i1 %t1873, label %int.slow429, label %int.fast430
int.slow429:
  %t1874 = call i64 @ruu_rt_intop(i32 0, i64 %t1866, i64 %t1867, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 319, i32 19)
  br label %int.end431
int.fast430:
  %t1875 = trunc i128 %t1870 to i64
  br label %int.end431
int.end431:
  %t1876 = phi i64 [ %t1874, %int.slow429 ], [ %t1875, %int.fast430 ]
  %t1877 = sext i64 %t1876 to i128
  %t1878 = sext i64 1 to i128
  %t1879 = add i128 %t1877, %t1878
  %t1880 = icmp slt i128 %t1879, -2147483648
  %t1881 = icmp sgt i128 %t1879, 2147483647
  %t1882 = or i1 %t1880, %t1881
  br i1 %t1882, label %int.slow432, label %int.fast433
int.slow432:
  %t1883 = call i64 @ruu_rt_intop(i32 0, i64 %t1876, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 319, i32 23)
  br label %int.end434
int.fast433:
  %t1884 = trunc i128 %t1879 to i64
  br label %int.end434
int.end434:
  %t1885 = phi i64 [ %t1883, %int.slow432 ], [ %t1884, %int.fast433 ]
  %t1886 = icmp sle i64 %t1865, %t1885
  br i1 %t1886, label %while.body427, label %while.end428
while.body427:
  %t1887 = load i64, ptr %t1864
  %t1888 = load i64, ptr %t1773
  %t1889 = sext i64 %t1887 to i128
  %t1890 = sext i64 %t1888 to i128
  %t1891 = sub i128 %t1889, %t1890
  %t1892 = icmp slt i128 %t1891, -2147483648
  %t1893 = icmp sgt i128 %t1891, 2147483647
  %t1894 = or i1 %t1892, %t1893
  br i1 %t1894, label %int.slow435, label %int.fast436
int.slow435:
  %t1895 = call i64 @ruu_rt_intop(i32 1, i64 %t1887, i64 %t1888, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 320, i32 19)
  br label %int.end437
int.fast436:
  %t1896 = trunc i128 %t1891 to i64
  br label %int.end437
int.end437:
  %t1897 = phi i64 [ %t1895, %int.slow435 ], [ %t1896, %int.fast436 ]
  %t1898 = sitofp i64 %t1897 to double
  store double %t1898, ptr %t1899
  %t1900 = load i64, ptr %t1821
  %t1901 = load i64, ptr %t1774
  %t1902 = sext i64 %t1900 to i128
  %t1903 = sext i64 %t1901 to i128
  %t1904 = sub i128 %t1902, %t1903
  %t1905 = icmp slt i128 %t1904, -2147483648
  %t1906 = icmp sgt i128 %t1904, 2147483647
  %t1907 = or i1 %t1905, %t1906
  br i1 %t1907, label %int.slow438, label %int.fast439
int.slow438:
  %t1908 = call i64 @ruu_rt_intop(i32 1, i64 %t1900, i64 %t1901, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 321, i32 19)
  br label %int.end440
int.fast439:
  %t1909 = trunc i128 %t1904 to i64
  br label %int.end440
int.end440:
  %t1910 = phi i64 [ %t1908, %int.slow438 ], [ %t1909, %int.fast439 ]
  %t1911 = sitofp i64 %t1910 to double
  store double %t1911, ptr %t1912
  %t1913 = load double, ptr %t1899
  %t1914 = load double, ptr %t1899
  %t1915 = fmul double %t1913, %t1914
  %t1916 = load double, ptr %t1912
  %t1917 = load double, ptr %t1912
  %t1918 = fmul double %t1916, %t1917
  %t1919 = fadd double %t1915, %t1918
  %t1920 = fcmp uno double %t1919, %t1919
  %t1921 = call double @llvm.fabs.f64(double %t1919)
  %t1922 = fcmp oeq double %t1921, 0x7FF0000000000000
  %t1924 = fcmp olt double %t1919, 0.0
  %t1925 = or i1 %t1920, %t1922
  %t1923 = or i1 %t1925, %t1924
  br i1 %t1923, label %hotmath.slow441, label %hotmath.fast442
hotmath.slow441:
  %t1926 = call double @ruu_std_sqrt_float(double %t1919, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 322, i32 15)
  br label %hotmath.end443
hotmath.fast442:
  %t1927 = call double @llvm.sqrt.f64(double %t1919)
  br label %hotmath.end443
hotmath.end443:
  %t1928 = phi double [ %t1926, %hotmath.slow441 ], [ %t1927, %hotmath.fast442 ]
  store double %t1928, ptr %t1929
  %t1930 = load double, ptr %t1787
  %t1931 = load double, ptr %t1929
  %t1932 = fsub double %t1930, %t1931
  %t1933 = fadd double %t1932, bitcast (i64 4602678819172646912 to double)
  %t1934 = call double @ruuf_gfx_fb$3a$3aunit(double %t1933)
  store double %t1934, ptr %t1935
  %t1936 = load double, ptr %t1800
  %t1937 = fcmp ogt double %t1936, bitcast (i64 0 to double)
  br i1 %t1937, label %if.then444, label %if.end445
if.then444:
  %t1938 = load double, ptr %t1935
  %t1939 = load double, ptr %t1929
  %t1940 = load double, ptr %t1800
  %t1941 = fsub double %t1939, %t1940
  %t1942 = fadd double %t1941, bitcast (i64 4602678819172646912 to double)
  %t1943 = call double @ruuf_gfx_fb$3a$3aunit(double %t1942)
  %t1944 = fmul double %t1938, %t1943
  store double %t1944, ptr %t1935
  br label %if.end445
if.end445:
  %t1945 = load double, ptr %t1935
  %t1946 = fmul double %t1945, bitcast (i64 4643176031446892544 to double)
  %t1947 = fadd double %t1946, bitcast (i64 4602678819172646912 to double)
  %t1948 = fcmp oge double %t1947, 0x0000000000000000
  %t1949 = fcmp olt double %t1947, 0x41F0000000000000
  %t1950 = and i1 %t1948, %t1949
  br i1 %t1950, label %f2i.fast447, label %f2i.slow446
f2i.slow446:
  %t1951 = call i64 @ruu_rt_f64_to_int(double %t1947, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 325, i32 34)
  br label %f2i.end448
f2i.fast447:
  %t1952 = fptoui double %t1947 to i64
  br label %f2i.end448
f2i.end448:
  %t1953 = phi i64 [ %t1951, %f2i.slow446 ], [ %t1952, %f2i.fast447 ]
  store i64 %t1953, ptr %t1954
  %t1955 = load ptr, ptr %t1772
  %t1956 = load i64, ptr %t1864
  %t1957 = load i64, ptr %t1821
  %t1958 = load i64, ptr %t1777
  %t1959 = load i64, ptr %t1954
  call void @ruuf_gfx_fb$3a$3aplot(ptr %t1955, i64 %t1956, i64 %t1957, i64 %t1958, i64 %t1959)
  %t1960 = load i64, ptr %t1864
  %t1961 = sext i64 %t1960 to i128
  %t1962 = sext i64 1 to i128
  %t1963 = add i128 %t1961, %t1962
  %t1964 = icmp slt i128 %t1963, -2147483648
  %t1965 = icmp sgt i128 %t1963, 2147483647
  %t1966 = or i1 %t1964, %t1965
  br i1 %t1966, label %int.slow449, label %int.fast450
int.slow449:
  %t1967 = call i64 @ruu_rt_intop(i32 0, i64 %t1960, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 327, i32 9)
  br label %int.end451
int.fast450:
  %t1968 = trunc i128 %t1963 to i64
  br label %int.end451
int.end451:
  %t1969 = phi i64 [ %t1967, %int.slow449 ], [ %t1968, %int.fast450 ]
  store i64 %t1969, ptr %t1864
  br label %while.cond426
while.end428:
  %t1970 = load i64, ptr %t1821
  %t1971 = sext i64 %t1970 to i128
  %t1972 = sext i64 1 to i128
  %t1973 = add i128 %t1971, %t1972
  %t1974 = icmp slt i128 %t1973, -2147483648
  %t1975 = icmp sgt i128 %t1973, 2147483647
  %t1976 = or i1 %t1974, %t1975
  br i1 %t1976, label %int.slow452, label %int.fast453
int.slow452:
  %t1977 = call i64 @ruu_rt_intop(i32 0, i64 %t1970, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 329, i32 7)
  br label %int.end454
int.fast453:
  %t1978 = trunc i128 %t1973 to i64
  br label %int.end454
int.end454:
  %t1979 = phi i64 [ %t1977, %int.slow452 ], [ %t1978, %int.fast453 ]
  store i64 %t1979, ptr %t1821
  br label %while.cond411
while.end413:
  %t1980 = load i32, ptr @ruu_call_depth
  %t1981 = sub i32 %t1980, 1
  store i32 %t1981, ptr @ruu_call_depth
  ret void
}
define double @ruuf_gfx_fb$3a$3around_rect_dist(double %p_px, double %p_py, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_r) {
entry:
  %t1991 = alloca double
  %t1992 = alloca double
  %t1993 = alloca i64
  %t1994 = alloca i64
  %t1995 = alloca i64
  %t1996 = alloca i64
  %t1997 = alloca i64
  %t2001 = alloca double
  %t2005 = alloca double
  %t2012 = alloca double
  %t2019 = alloca double
  %t2033 = alloca double
  %t2047 = alloca double
  %t2062 = alloca double
  %t2077 = alloca double
  %t2094 = alloca double
  %t2123 = alloca double
  %t1982 = load i32, ptr @ruu_call_depth
  %t1984 = icmp sge i32 %t1982, 10000
  %t1985 = call ptr @llvm.frameaddress.p0(i32 0)
  %t1986 = load ptr, ptr @ruu_stack_limit
  %t1987 = icmp ne ptr %t1986, null
  %t1988 = icmp ult ptr %t1985, %t1986
  %t1989 = and i1 %t1987, %t1988
  %t1990 = or i1 %t1984, %t1989
  br i1 %t1990, label %stk.trap455, label %stk.ok456
stk.trap455:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 334, i32 1)
  unreachable
stk.ok456:
  %t1983 = add i32 %t1982, 1
  store i32 %t1983, ptr @ruu_call_depth
  store double %p_px, ptr %t1991
  store double %p_py, ptr %t1992
  store i64 %p_x, ptr %t1993
  store i64 %p_y, ptr %t1994
  store i64 %p_w, ptr %t1995
  store i64 %p_h, ptr %t1996
  store i64 %p_r, ptr %t1997
  %t1998 = load i64, ptr %t1995
  %t1999 = sitofp i64 %t1998 to double
  %t2000 = fdiv double %t1999, bitcast (i64 4611686018427387904 to double)
  store double %t2000, ptr %t2001
  %t2002 = load i64, ptr %t1996
  %t2003 = sitofp i64 %t2002 to double
  %t2004 = fdiv double %t2003, bitcast (i64 4611686018427387904 to double)
  store double %t2004, ptr %t2005
  %t2006 = load double, ptr %t1991
  %t2007 = load i64, ptr %t1993
  %t2008 = sitofp i64 %t2007 to double
  %t2009 = load double, ptr %t2001
  %t2010 = fadd double %t2008, %t2009
  %t2011 = fsub double %t2006, %t2010
  store double %t2011, ptr %t2012
  %t2013 = load double, ptr %t1992
  %t2014 = load i64, ptr %t1994
  %t2015 = sitofp i64 %t2014 to double
  %t2016 = load double, ptr %t2005
  %t2017 = fadd double %t2015, %t2016
  %t2018 = fsub double %t2013, %t2017
  store double %t2018, ptr %t2019
  %t2020 = load double, ptr %t2012
  %t2021 = fcmp uno double %t2020, %t2020
  %t2022 = call double @llvm.fabs.f64(double %t2020)
  %t2023 = fcmp oeq double %t2022, 0x7FF0000000000000
  %t2024 = or i1 %t2021, %t2023
  br i1 %t2024, label %hotmath.slow457, label %hotmath.fast458
hotmath.slow457:
  %t2025 = call double @ruu_std_abs_float(double %t2020, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 339, i32 12)
  br label %hotmath.end459
hotmath.fast458:
  %t2026 = call double @llvm.fabs.f64(double %t2020)
  br label %hotmath.end459
hotmath.end459:
  %t2027 = phi double [ %t2025, %hotmath.slow457 ], [ %t2026, %hotmath.fast458 ]
  %t2028 = load double, ptr %t2001
  %t2029 = load i64, ptr %t1997
  %t2030 = sitofp i64 %t2029 to double
  %t2031 = fsub double %t2028, %t2030
  %t2032 = fsub double %t2027, %t2031
  store double %t2032, ptr %t2033
  %t2034 = load double, ptr %t2019
  %t2035 = fcmp uno double %t2034, %t2034
  %t2036 = call double @llvm.fabs.f64(double %t2034)
  %t2037 = fcmp oeq double %t2036, 0x7FF0000000000000
  %t2038 = or i1 %t2035, %t2037
  br i1 %t2038, label %hotmath.slow460, label %hotmath.fast461
hotmath.slow460:
  %t2039 = call double @ruu_std_abs_float(double %t2034, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 340, i32 12)
  br label %hotmath.end462
hotmath.fast461:
  %t2040 = call double @llvm.fabs.f64(double %t2034)
  br label %hotmath.end462
hotmath.end462:
  %t2041 = phi double [ %t2039, %hotmath.slow460 ], [ %t2040, %hotmath.fast461 ]
  %t2042 = load double, ptr %t2005
  %t2043 = load i64, ptr %t1997
  %t2044 = sitofp i64 %t2043 to double
  %t2045 = fsub double %t2042, %t2044
  %t2046 = fsub double %t2041, %t2045
  store double %t2046, ptr %t2047
  %t2048 = load double, ptr %t2033
  %t2049 = fcmp uno double %t2048, %t2048
  %t2050 = fcmp uno double bitcast (i64 0 to double), bitcast (i64 0 to double)
  %t2051 = fcmp oeq double %t2048, 0.0
  %t2052 = fcmp oeq double bitcast (i64 0 to double), 0.0
  %t2053 = and i1 %t2051, %t2052
  %t2054 = bitcast double %t2048 to i64
  %t2055 = icmp slt i64 %t2054, 0
  %t2056 = select i1 %t2055, double bitcast (i64 0 to double), double %t2048
  %t2057 = fcmp ogt double %t2048, bitcast (i64 0 to double)
  %t2058 = select i1 %t2057, double %t2048, double bitcast (i64 0 to double)
  %t2059 = select i1 %t2053, double %t2056, double %t2058
  %t2060 = select i1 %t2050, double bitcast (i64 0 to double), double %t2059
  %t2061 = select i1 %t2049, double %t2048, double %t2060
  store double %t2061, ptr %t2062
  %t2063 = load double, ptr %t2047
  %t2064 = fcmp uno double %t2063, %t2063
  %t2065 = fcmp uno double bitcast (i64 0 to double), bitcast (i64 0 to double)
  %t2066 = fcmp oeq double %t2063, 0.0
  %t2067 = fcmp oeq double bitcast (i64 0 to double), 0.0
  %t2068 = and i1 %t2066, %t2067
  %t2069 = bitcast double %t2063 to i64
  %t2070 = icmp slt i64 %t2069, 0
  %t2071 = select i1 %t2070, double bitcast (i64 0 to double), double %t2063
  %t2072 = fcmp ogt double %t2063, bitcast (i64 0 to double)
  %t2073 = select i1 %t2072, double %t2063, double bitcast (i64 0 to double)
  %t2074 = select i1 %t2068, double %t2071, double %t2073
  %t2075 = select i1 %t2065, double bitcast (i64 0 to double), double %t2074
  %t2076 = select i1 %t2064, double %t2063, double %t2075
  store double %t2076, ptr %t2077
  %t2078 = load double, ptr %t2062
  %t2079 = load double, ptr %t2062
  %t2080 = fmul double %t2078, %t2079
  %t2081 = load double, ptr %t2077
  %t2082 = load double, ptr %t2077
  %t2083 = fmul double %t2081, %t2082
  %t2084 = fadd double %t2080, %t2083
  %t2085 = fcmp uno double %t2084, %t2084
  %t2086 = call double @llvm.fabs.f64(double %t2084)
  %t2087 = fcmp oeq double %t2086, 0x7FF0000000000000
  %t2089 = fcmp olt double %t2084, 0.0
  %t2090 = or i1 %t2085, %t2087
  %t2088 = or i1 %t2090, %t2089
  br i1 %t2088, label %hotmath.slow463, label %hotmath.fast464
hotmath.slow463:
  %t2091 = call double @ruu_std_sqrt_float(double %t2084, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 343, i32 17)
  br label %hotmath.end465
hotmath.fast464:
  %t2092 = call double @llvm.sqrt.f64(double %t2084)
  br label %hotmath.end465
hotmath.end465:
  %t2093 = phi double [ %t2091, %hotmath.slow463 ], [ %t2092, %hotmath.fast464 ]
  store double %t2093, ptr %t2094
  %t2095 = load double, ptr %t2033
  %t2096 = load double, ptr %t2047
  %t2097 = fcmp uno double %t2095, %t2095
  %t2098 = fcmp uno double %t2096, %t2096
  %t2099 = fcmp oeq double %t2095, 0.0
  %t2100 = fcmp oeq double %t2096, 0.0
  %t2101 = and i1 %t2099, %t2100
  %t2102 = bitcast double %t2095 to i64
  %t2103 = icmp slt i64 %t2102, 0
  %t2104 = select i1 %t2103, double %t2096, double %t2095
  %t2105 = fcmp ogt double %t2095, %t2096
  %t2106 = select i1 %t2105, double %t2095, double %t2096
  %t2107 = select i1 %t2101, double %t2104, double %t2106
  %t2108 = select i1 %t2098, double %t2096, double %t2107
  %t2109 = select i1 %t2097, double %t2095, double %t2108
  %t2110 = fcmp uno double %t2109, %t2109
  %t2111 = fcmp uno double bitcast (i64 0 to double), bitcast (i64 0 to double)
  %t2112 = fcmp oeq double %t2109, 0.0
  %t2113 = fcmp oeq double bitcast (i64 0 to double), 0.0
  %t2114 = and i1 %t2112, %t2113
  %t2115 = bitcast double %t2109 to i64
  %t2116 = icmp slt i64 %t2115, 0
  %t2117 = select i1 %t2116, double %t2109, double bitcast (i64 0 to double)
  %t2118 = fcmp olt double %t2109, bitcast (i64 0 to double)
  %t2119 = select i1 %t2118, double %t2109, double bitcast (i64 0 to double)
  %t2120 = select i1 %t2114, double %t2117, double %t2119
  %t2121 = select i1 %t2111, double bitcast (i64 0 to double), double %t2120
  %t2122 = select i1 %t2110, double %t2109, double %t2121
  store double %t2122, ptr %t2123
  %t2124 = load double, ptr %t2094
  %t2125 = load double, ptr %t2123
  %t2126 = fadd double %t2124, %t2125
  %t2127 = load i64, ptr %t1997
  %t2128 = sitofp i64 %t2127 to double
  %t2129 = fsub double %t2126, %t2128
  %t2130 = load i32, ptr @ruu_call_depth
  %t2131 = sub i32 %t2130, 1
  store i32 %t2131, ptr @ruu_call_depth
  ret double %t2129
}
define void @ruuf_gfx_fb$3a$3afill_round_rect(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_r, i64 %p_color) {
entry:
  %t2141 = alloca ptr
  %t2142 = alloca i64
  %t2143 = alloca i64
  %t2144 = alloca i64
  %t2145 = alloca i64
  %t2146 = alloca i64
  %t2147 = alloca i64
  %t2132 = load i32, ptr @ruu_call_depth
  %t2134 = icmp sge i32 %t2132, 10000
  %t2135 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2136 = load ptr, ptr @ruu_stack_limit
  %t2137 = icmp ne ptr %t2136, null
  %t2138 = icmp ult ptr %t2135, %t2136
  %t2139 = and i1 %t2137, %t2138
  %t2140 = or i1 %t2134, %t2139
  br i1 %t2140, label %stk.trap466, label %stk.ok467
stk.trap466:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 349, i32 1)
  unreachable
stk.ok467:
  %t2133 = add i32 %t2132, 1
  store i32 %t2133, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2141
  store i64 %p_x, ptr %t2142
  store i64 %p_y, ptr %t2143
  store i64 %p_w, ptr %t2144
  store i64 %p_h, ptr %t2145
  store i64 %p_r, ptr %t2146
  store i64 %p_color, ptr %t2147
  %t2148 = load ptr, ptr %t2141
  %t2149 = load i64, ptr %t2142
  %t2150 = load i64, ptr %t2143
  %t2151 = load i64, ptr %t2144
  %t2152 = load i64, ptr %t2145
  %t2153 = load i64, ptr %t2146
  %t2154 = load i64, ptr %t2144
  %t2155 = load i64, ptr %t2145
  %t2156 = call i64 @ruuf_gfx_fb$3a$3aimax(i64 %t2154, i64 %t2155)
  %t2157 = load i64, ptr %t2147
  call void @ruuf_gfx_fb$3a$3astroke_round_rect(ptr %t2148, i64 %t2149, i64 %t2150, i64 %t2151, i64 %t2152, i64 %t2153, i64 %t2156, i64 %t2157)
  %t2158 = load i32, ptr @ruu_call_depth
  %t2159 = sub i32 %t2158, 1
  store i32 %t2159, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3astroke_round_rect(ptr %p_c, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_r, i64 %p_t, i64 %p_color) {
entry:
  %t2169 = alloca ptr
  %t2170 = alloca i64
  %t2171 = alloca i64
  %t2172 = alloca i64
  %t2173 = alloca i64
  %t2174 = alloca i64
  %t2175 = alloca i64
  %t2176 = alloca i64
  %t2198 = alloca i64
  %t2200 = alloca i64
  %t2215 = alloca i64
  %t2241 = alloca double
  %t2245 = alloca double
  %t2252 = alloca double
  %t2160 = load i32, ptr @ruu_call_depth
  %t2162 = icmp sge i32 %t2160, 10000
  %t2163 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2164 = load ptr, ptr @ruu_stack_limit
  %t2165 = icmp ne ptr %t2164, null
  %t2166 = icmp ult ptr %t2163, %t2164
  %t2167 = and i1 %t2165, %t2166
  %t2168 = or i1 %t2162, %t2167
  br i1 %t2168, label %stk.trap468, label %stk.ok469
stk.trap468:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 354, i32 1)
  unreachable
stk.ok469:
  %t2161 = add i32 %t2160, 1
  store i32 %t2161, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2169
  store i64 %p_x, ptr %t2170
  store i64 %p_y, ptr %t2171
  store i64 %p_w, ptr %t2172
  store i64 %p_h, ptr %t2173
  store i64 %p_r, ptr %t2174
  store i64 %p_t, ptr %t2175
  store i64 %p_color, ptr %t2176
  %t2177 = load i64, ptr %t2172
  %t2178 = icmp sle i64 %t2177, 0
  br i1 %t2178, label %logic.end471, label %logic.rhs470
logic.rhs470:
  %t2179 = load i64, ptr %t2173
  %t2180 = icmp sle i64 %t2179, 0
  br label %logic.end471
logic.end471:
  %t2181 = phi i1 [ 1, %stk.ok469 ], [ %t2180, %logic.rhs470 ]
  br i1 %t2181, label %logic.end473, label %logic.rhs472
logic.rhs472:
  %t2182 = load i64, ptr %t2175
  %t2183 = icmp sle i64 %t2182, 0
  br label %logic.end473
logic.end473:
  %t2184 = phi i1 [ 1, %logic.end471 ], [ %t2183, %logic.rhs472 ]
  br i1 %t2184, label %if.then474, label %if.end475
if.then474:
  %t2185 = load i32, ptr @ruu_call_depth
  %t2186 = sub i32 %t2185, 1
  store i32 %t2186, ptr @ruu_call_depth
  ret void
if.end475:
  %t2187 = load i64, ptr %t2174
  %t2188 = load i64, ptr %t2172
  %t2189 = load i64, ptr %t2173
  %t2190 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t2188, i64 %t2189)
  %t2192 = icmp eq i64 2, 0
  %t2193 = icmp eq i64 2, -1
  %t2191 = or i1 %t2192, %t2193
  br i1 %t2191, label %div.slow476, label %div.fast477
div.slow476:
  %t2194 = call i64 @ruu_rt_intop(i32 3, i64 %t2190, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 356, i32 31)
  br label %div.end478
div.fast477:
  %t2195 = sdiv i64 %t2190, 2
  br label %div.end478
div.end478:
  %t2196 = phi i64 [ %t2194, %div.slow476 ], [ %t2195, %div.fast477 ]
  %t2197 = call i64 @ruuf_gfx_fb$3a$3aimin(i64 %t2187, i64 %t2196)
  store i64 %t2197, ptr %t2198
  %t2199 = load i64, ptr %t2171
  store i64 %t2199, ptr %t2200
  br label %while.cond479
while.cond479:
  %t2201 = load i64, ptr %t2200
  %t2202 = load i64, ptr %t2171
  %t2203 = load i64, ptr %t2173
  %t2204 = sext i64 %t2202 to i128
  %t2205 = sext i64 %t2203 to i128
  %t2206 = add i128 %t2204, %t2205
  %t2207 = icmp slt i128 %t2206, -2147483648
  %t2208 = icmp sgt i128 %t2206, 2147483647
  %t2209 = or i1 %t2207, %t2208
  br i1 %t2209, label %int.slow482, label %int.fast483
int.slow482:
  %t2210 = call i64 @ruu_rt_intop(i32 0, i64 %t2202, i64 %t2203, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 358, i32 16)
  br label %int.end484
int.fast483:
  %t2211 = trunc i128 %t2206 to i64
  br label %int.end484
int.end484:
  %t2212 = phi i64 [ %t2210, %int.slow482 ], [ %t2211, %int.fast483 ]
  %t2213 = icmp slt i64 %t2201, %t2212
  br i1 %t2213, label %while.body480, label %while.end481
while.body480:
  %t2214 = load i64, ptr %t2170
  store i64 %t2214, ptr %t2215
  br label %while.cond485
while.cond485:
  %t2216 = load i64, ptr %t2215
  %t2217 = load i64, ptr %t2170
  %t2218 = load i64, ptr %t2172
  %t2219 = sext i64 %t2217 to i128
  %t2220 = sext i64 %t2218 to i128
  %t2221 = add i128 %t2219, %t2220
  %t2222 = icmp slt i128 %t2221, -2147483648
  %t2223 = icmp sgt i128 %t2221, 2147483647
  %t2224 = or i1 %t2222, %t2223
  br i1 %t2224, label %int.slow488, label %int.fast489
int.slow488:
  %t2225 = call i64 @ruu_rt_intop(i32 0, i64 %t2217, i64 %t2218, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 360, i32 18)
  br label %int.end490
int.fast489:
  %t2226 = trunc i128 %t2221 to i64
  br label %int.end490
int.end490:
  %t2227 = phi i64 [ %t2225, %int.slow488 ], [ %t2226, %int.fast489 ]
  %t2228 = icmp slt i64 %t2216, %t2227
  br i1 %t2228, label %while.body486, label %while.end487
while.body486:
  %t2229 = load i64, ptr %t2215
  %t2230 = sitofp i64 %t2229 to double
  %t2231 = fadd double %t2230, bitcast (i64 4602678819172646912 to double)
  %t2232 = load i64, ptr %t2200
  %t2233 = sitofp i64 %t2232 to double
  %t2234 = fadd double %t2233, bitcast (i64 4602678819172646912 to double)
  %t2235 = load i64, ptr %t2170
  %t2236 = load i64, ptr %t2171
  %t2237 = load i64, ptr %t2172
  %t2238 = load i64, ptr %t2173
  %t2239 = load i64, ptr %t2198
  %t2240 = call double @ruuf_gfx_fb$3a$3around_rect_dist(double %t2231, double %t2234, i64 %t2235, i64 %t2236, i64 %t2237, i64 %t2238, i64 %t2239)
  store double %t2240, ptr %t2241
  %t2242 = load double, ptr %t2241
  %t2243 = fsub double bitcast (i64 4602678819172646912 to double), %t2242
  %t2244 = call double @ruuf_gfx_fb$3a$3aunit(double %t2243)
  store double %t2244, ptr %t2245
  %t2246 = load double, ptr %t2241
  %t2247 = fadd double bitcast (i64 4602678819172646912 to double), %t2246
  %t2248 = load i64, ptr %t2175
  %t2249 = sitofp i64 %t2248 to double
  %t2250 = fadd double %t2247, %t2249
  %t2251 = call double @ruuf_gfx_fb$3a$3aunit(double %t2250)
  store double %t2251, ptr %t2252
  %t2253 = load ptr, ptr %t2169
  %t2254 = load i64, ptr %t2215
  %t2255 = load i64, ptr %t2200
  %t2256 = load i64, ptr %t2176
  %t2257 = load double, ptr %t2245
  %t2258 = load double, ptr %t2252
  %t2259 = fmul double %t2257, %t2258
  %t2260 = call i64 @ruuf_gfx_fb$3a$3acover_of(double %t2259)
  call void @ruuf_gfx_fb$3a$3aplot(ptr %t2253, i64 %t2254, i64 %t2255, i64 %t2256, i64 %t2260)
  %t2261 = load i64, ptr %t2215
  %t2262 = sext i64 %t2261 to i128
  %t2263 = sext i64 1 to i128
  %t2264 = add i128 %t2262, %t2263
  %t2265 = icmp slt i128 %t2264, -2147483648
  %t2266 = icmp sgt i128 %t2264, 2147483647
  %t2267 = or i1 %t2265, %t2266
  br i1 %t2267, label %int.slow491, label %int.fast492
int.slow491:
  %t2268 = call i64 @ruu_rt_intop(i32 0, i64 %t2261, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 365, i32 10)
  br label %int.end493
int.fast492:
  %t2269 = trunc i128 %t2264 to i64
  br label %int.end493
int.end493:
  %t2270 = phi i64 [ %t2268, %int.slow491 ], [ %t2269, %int.fast492 ]
  store i64 %t2270, ptr %t2215
  br label %while.cond485
while.end487:
  %t2271 = load i64, ptr %t2200
  %t2272 = sext i64 %t2271 to i128
  %t2273 = sext i64 1 to i128
  %t2274 = add i128 %t2272, %t2273
  %t2275 = icmp slt i128 %t2274, -2147483648
  %t2276 = icmp sgt i128 %t2274, 2147483647
  %t2277 = or i1 %t2275, %t2276
  br i1 %t2277, label %int.slow494, label %int.fast495
int.slow494:
  %t2278 = call i64 @ruu_rt_intop(i32 0, i64 %t2271, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 367, i32 8)
  br label %int.end496
int.fast495:
  %t2279 = trunc i128 %t2274 to i64
  br label %int.end496
int.end496:
  %t2280 = phi i64 [ %t2278, %int.slow494 ], [ %t2279, %int.fast495 ]
  store i64 %t2280, ptr %t2200
  br label %while.cond479
while.end481:
  %t2281 = load i32, ptr @ruu_call_depth
  %t2282 = sub i32 %t2281, 1
  store i32 %t2282, ptr @ruu_call_depth
  ret void
}
define ptr @ruuf_gfx_fb$3a$3acharset() {
entry:
  %t2283 = load i32, ptr @ruu_call_depth
  %t2285 = icmp sge i32 %t2283, 10000
  %t2286 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2287 = load ptr, ptr @ruu_stack_limit
  %t2288 = icmp ne ptr %t2287, null
  %t2289 = icmp ult ptr %t2286, %t2287
  %t2290 = and i1 %t2288, %t2289
  %t2291 = or i1 %t2285, %t2290
  br i1 %t2291, label %stk.trap497, label %stk.ok498
stk.trap497:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 375, i32 1)
  unreachable
stk.ok498:
  %t2284 = add i32 %t2283, 1
  store i32 %t2284, ptr @ruu_call_depth
  %t2292 = load i32, ptr @ruu_call_depth
  %t2293 = sub i32 %t2292, 1
  store i32 %t2293, ptr @ruu_call_depth
  ret ptr getelementptr ([96 x i8], ptr @.str.9, i64 0, i64 0)
}
define ptr @ruuf_gfx_fb$3a$3afont() {
entry:
  %t2294 = load i32, ptr @ruu_call_depth
  %t2296 = icmp sge i32 %t2294, 10000
  %t2297 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2298 = load ptr, ptr @ruu_stack_limit
  %t2299 = icmp ne ptr %t2298, null
  %t2300 = icmp ult ptr %t2297, %t2298
  %t2301 = and i1 %t2299, %t2300
  %t2302 = or i1 %t2296, %t2301
  br i1 %t2302, label %stk.trap499, label %stk.ok500
stk.trap499:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 381, i32 1)
  unreachable
stk.ok500:
  %t2295 = add i32 %t2294, 1
  store i32 %t2295, ptr @ruu_call_depth
  %t2303 = call ptr @ruu_rt_alloc(i64 760)
  %t2304 = getelementptr i8, ptr %t2303, i64 0
  store i64 0, ptr %t2304
  %t2305 = getelementptr i8, ptr %t2303, i64 8
  store i64 134353028, ptr %t2305
  %t2306 = getelementptr i8, ptr %t2303, i64 16
  store i64 10570, ptr %t2306
  %t2307 = getelementptr i8, ptr %t2303, i64 24
  store i64 368409920, ptr %t2307
  %t2308 = getelementptr i8, ptr %t2303, i64 32
  store i64 491197888, ptr %t2308
  %t2309 = getelementptr i8, ptr %t2303, i64 40
  store i64 277942561, ptr %t2309
  %t2310 = getelementptr i8, ptr %t2303, i64 48
  store i64 340857920, ptr %t2310
  %t2311 = getelementptr i8, ptr %t2303, i64 56
  store i64 4228, ptr %t2311
  %t2312 = getelementptr i8, ptr %t2303, i64 64
  store i64 136382532, ptr %t2312
  %t2313 = getelementptr i8, ptr %t2303, i64 72
  store i64 71438466, ptr %t2313
  %t2314 = getelementptr i8, ptr %t2303, i64 80
  store i64 340201792, ptr %t2314
  %t2315 = getelementptr i8, ptr %t2303, i64 88
  store i64 139432064, ptr %t2315
  %t2316 = getelementptr i8, ptr %t2303, i64 96
  store i64 2294284288, ptr %t2316
  %t2317 = getelementptr i8, ptr %t2303, i64 104
  store i64 491520, ptr %t2317
  %t2318 = getelementptr i8, ptr %t2303, i64 112
  store i64 207618048, ptr %t2318
  %t2319 = getelementptr i8, ptr %t2303, i64 120
  store i64 1118464, ptr %t2319
  %t2320 = getelementptr i8, ptr %t2303, i64 128
  store i64 145041732, ptr %t2320
  %t2321 = getelementptr i8, ptr %t2303, i64 136
  store i64 474091716, ptr %t2321
  %t2322 = getelementptr i8, ptr %t2303, i64 144
  store i64 505553190, ptr %t2322
  %t2323 = getelementptr i8, ptr %t2303, i64 152
  store i64 211032335, ptr %t2323
  %t2324 = getelementptr i8, ptr %t2303, i64 160
  store i64 138908868, ptr %t2324
  %t2325 = getelementptr i8, ptr %t2303, i64 168
  store i64 211033135, ptr %t2325
  %t2326 = getelementptr i8, ptr %t2303, i64 176
  store i64 211065894, ptr %t2326
  %t2327 = getelementptr i8, ptr %t2303, i64 184
  store i64 69341455, ptr %t2327
  %t2328 = getelementptr i8, ptr %t2303, i64 192
  store i64 211065126, ptr %t2328
  %t2329 = getelementptr i8, ptr %t2303, i64 200
  store i64 210183462, ptr %t2329
  %t2330 = getelementptr i8, ptr %t2303, i64 208
  store i64 207624384, ptr %t2330
  %t2331 = getelementptr i8, ptr %t2303, i64 216
  store i64 1147148480, ptr %t2331
  %t2332 = getelementptr i8, ptr %t2303, i64 224
  store i64 272699648, ptr %t2332
  %t2333 = getelementptr i8, ptr %t2303, i64 232
  store i64 15744000, ptr %t2333
  %t2334 = getelementptr i8, ptr %t2303, i64 240
  store i64 71569472, ptr %t2334
  %t2335 = getelementptr i8, ptr %t2303, i64 248
  store i64 134357316, ptr %t2335
  %t2336 = getelementptr i8, ptr %t2303, i64 256
  store i64 202814758, ptr %t2336
  %t2337 = getelementptr i8, ptr %t2303, i64 264
  store i64 311928102, ptr %t2337
  %t2338 = getelementptr i8, ptr %t2303, i64 272
  store i64 244620583, ptr %t2338
  %t2339 = getelementptr i8, ptr %t2303, i64 280
  store i64 210797862, ptr %t2339
  %t2340 = getelementptr i8, ptr %t2303, i64 288
  store i64 244622631, ptr %t2340
  %t2341 = getelementptr i8, ptr %t2303, i64 296
  store i64 504405039, ptr %t2341
  %t2342 = getelementptr i8, ptr %t2303, i64 304
  store i64 34642991, ptr %t2342
  %t2343 = getelementptr i8, ptr %t2303, i64 312
  store i64 479626534, ptr %t2343
  %t2344 = getelementptr i8, ptr %t2303, i64 320
  store i64 311737641, ptr %t2344
  %t2345 = getelementptr i8, ptr %t2303, i64 328
  store i64 474091662, ptr %t2345
  %t2346 = getelementptr i8, ptr %t2303, i64 336
  store i64 211034376, ptr %t2346
  %t2347 = getelementptr i8, ptr %t2303, i64 344
  store i64 307334313, ptr %t2347
  %t2348 = getelementptr i8, ptr %t2303, i64 352
  store i64 504398881, ptr %t2348
  %t2349 = getelementptr i8, ptr %t2303, i64 360
  store i64 311737833, ptr %t2349
  %t2350 = getelementptr i8, ptr %t2303, i64 368
  store i64 316058985, ptr %t2350
  %t2351 = getelementptr i8, ptr %t2303, i64 376
  store i64 211068198, ptr %t2351
  %t2352 = getelementptr i8, ptr %t2303, i64 384
  store i64 34841895, ptr %t2352
  %t2353 = getelementptr i8, ptr %t2303, i64 392
  store i64 8803099942, ptr %t2353
  %t2354 = getelementptr i8, ptr %t2303, i64 400
  store i64 307471655, ptr %t2354
  %t2355 = getelementptr i8, ptr %t2303, i64 408
  store i64 210897190, ptr %t2355
  %t2356 = getelementptr i8, ptr %t2303, i64 416
  store i64 138547342, ptr %t2356
  %t2357 = getelementptr i8, ptr %t2303, i64 424
  store i64 211068201, ptr %t2357
  %t2358 = getelementptr i8, ptr %t2303, i64 432
  store i64 207922473, ptr %t2358
  %t2359 = getelementptr i8, ptr %t2303, i64 440
  store i64 318219561, ptr %t2359
  %t2360 = getelementptr i8, ptr %t2303, i64 448
  store i64 311630121, ptr %t2360
  %t2361 = getelementptr i8, ptr %t2303, i64 456
  store i64 138553674, ptr %t2361
  %t2362 = getelementptr i8, ptr %t2303, i64 464
  store i64 504434959, ptr %t2362
  %t2363 = getelementptr i8, ptr %t2303, i64 472
  store i64 471926862, ptr %t2363
  %t2364 = getelementptr i8, ptr %t2303, i64 480
  store i64 8521760, ptr %t2364
  %t2365 = getelementptr i8, ptr %t2303, i64 488
  store i64 478421262, ptr %t2365
  %t2366 = getelementptr i8, ptr %t2303, i64 496
  store i64 324, ptr %t2366
  %t2367 = getelementptr i8, ptr %t2303, i64 504
  store i64 503316480, ptr %t2367
  %t2368 = getelementptr i8, ptr %t2303, i64 512
  store i64 130, ptr %t2368
  %t2369 = getelementptr i8, ptr %t2303, i64 520
  store i64 349485056, ptr %t2369
  %t2370 = getelementptr i8, ptr %t2303, i64 528
  store i64 244620321, ptr %t2370
  %t2371 = getelementptr i8, ptr %t2303, i64 536
  store i64 202414080, ptr %t2371
  %t2372 = getelementptr i8, ptr %t2303, i64 544
  store i64 479508744, ptr %t2372
  %t2373 = getelementptr i8, ptr %t2303, i64 552
  store i64 204904448, ptr %t2373
  %t2374 = getelementptr i8, ptr %t2303, i64 560
  store i64 69437764, ptr %t2374
  %t2375 = getelementptr i8, ptr %t2303, i64 568
  store i64 15072540672, ptr %t2375
  %t2376 = getelementptr i8, ptr %t2303, i64 576
  store i64 311729185, ptr %t2376
  %t2377 = getelementptr i8, ptr %t2303, i64 584
  store i64 474093572, ptr %t2377
  %t2378 = getelementptr i8, ptr %t2303, i64 592
  store i64 4639170568, ptr %t2378
  %t2379 = getelementptr i8, ptr %t2303, i64 600
  store i64 307336225, ptr %t2379
  %t2380 = getelementptr i8, ptr %t2303, i64 608
  store i64 474091654, ptr %t2380
  %t2381 = getelementptr i8, ptr %t2303, i64 616
  store i64 311923712, ptr %t2381
  %t2382 = getelementptr i8, ptr %t2303, i64 624
  store i64 311729152, ptr %t2382
  %t2383 = getelementptr i8, ptr %t2303, i64 632
  store i64 211064832, ptr %t2383
  %t2384 = getelementptr i8, ptr %t2303, i64 640
  store i64 1318362112, ptr %t2384
  %t2385 = getelementptr i8, ptr %t2303, i64 648
  store i64 9069443072, ptr %t2385
  %t2386 = getelementptr i8, ptr %t2303, i64 656
  store i64 34905088, ptr %t2386
  %t2387 = getelementptr i8, ptr %t2303, i64 664
  store i64 247576576, ptr %t2387
  %t2388 = getelementptr i8, ptr %t2303, i64 672
  store i64 404823106, ptr %t2388
  %t2389 = getelementptr i8, ptr %t2303, i64 680
  store i64 479503360, ptr %t2389
  %t2390 = getelementptr i8, ptr %t2303, i64 688
  store i64 145041408, ptr %t2390
  %t2391 = getelementptr i8, ptr %t2303, i64 696
  store i64 519349248, ptr %t2391
  %t2392 = getelementptr i8, ptr %t2303, i64 704
  store i64 308487168, ptr %t2392
  %t2393 = getelementptr i8, ptr %t2303, i64 712
  store i64 2292491264, ptr %t2393
  %t2394 = getelementptr i8, ptr %t2303, i64 720
  store i64 505560064, ptr %t2394
  %t2395 = getelementptr i8, ptr %t2303, i64 728
  store i64 272767112, ptr %t2395
  %t2396 = getelementptr i8, ptr %t2303, i64 736
  store i64 138547332, ptr %t2396
  %t2397 = getelementptr i8, ptr %t2303, i64 744
  store i64 71446658, ptr %t2397
  %t2398 = getelementptr i8, ptr %t2303, i64 752
  store i64 170, ptr %t2398
  %t2399 = call ptr @ruu_rt_vec_from(ptr %t2303, i64 95)
  call void @ruu_rt_free(ptr %t2303)
  %t2400 = load i32, ptr @ruu_call_depth
  %t2401 = sub i32 %t2400, 1
  store i32 %t2401, ptr @ruu_call_depth
  ret ptr %t2399
}
define void @ruuf_gfx_fb$3a$3adraw_glyph(ptr %p_c, i64 %p_bits, i64 %p_x, i64 %p_y, i64 %p_scale, i64 %p_color) {
entry:
  %t2411 = alloca ptr
  %t2412 = alloca i64
  %t2413 = alloca i64
  %t2414 = alloca i64
  %t2415 = alloca i64
  %t2416 = alloca i64
  %t2417 = alloca i64
  %t2420 = alloca i64
  %t2443 = alloca i64
  %t2402 = load i32, ptr @ruu_call_depth
  %t2404 = icmp sge i32 %t2402, 10000
  %t2405 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2406 = load ptr, ptr @ruu_stack_limit
  %t2407 = icmp ne ptr %t2406, null
  %t2408 = icmp ult ptr %t2405, %t2406
  %t2409 = and i1 %t2407, %t2408
  %t2410 = or i1 %t2404, %t2409
  br i1 %t2410, label %stk.trap501, label %stk.ok502
stk.trap501:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 407, i32 1)
  unreachable
stk.ok502:
  %t2403 = add i32 %t2402, 1
  store i32 %t2403, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2411
  store i64 %p_bits, ptr %t2412
  store i64 %p_x, ptr %t2413
  store i64 %p_y, ptr %t2414
  store i64 %p_scale, ptr %t2415
  store i64 %p_color, ptr %t2416
  store i64 0, ptr %t2417
  br label %while.cond503
while.cond503:
  %t2418 = load i64, ptr %t2417
  %t2419 = icmp slt i64 %t2418, 7
  br i1 %t2419, label %while.body504, label %while.end505
while.body504:
  store i64 0, ptr %t2420
  br label %while.cond506
while.cond506:
  %t2421 = load i64, ptr %t2420
  %t2422 = icmp slt i64 %t2421, 5
  br i1 %t2422, label %while.body507, label %while.end508
while.body507:
  %t2423 = load i64, ptr %t2417
  %t2424 = sext i64 %t2423 to i128
  %t2425 = sext i64 5 to i128
  %t2426 = mul i128 %t2424, %t2425
  %t2427 = icmp slt i128 %t2426, -2147483648
  %t2428 = icmp sgt i128 %t2426, 2147483647
  %t2429 = or i1 %t2427, %t2428
  br i1 %t2429, label %int.slow509, label %int.fast510
int.slow509:
  %t2430 = call i64 @ruu_rt_intop(i32 2, i64 %t2423, i64 5, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 412, i32 22)
  br label %int.end511
int.fast510:
  %t2431 = trunc i128 %t2426 to i64
  br label %int.end511
int.end511:
  %t2432 = phi i64 [ %t2430, %int.slow509 ], [ %t2431, %int.fast510 ]
  %t2433 = load i64, ptr %t2420
  %t2434 = sext i64 %t2432 to i128
  %t2435 = sext i64 %t2433 to i128
  %t2436 = add i128 %t2434, %t2435
  %t2437 = icmp slt i128 %t2436, -2147483648
  %t2438 = icmp sgt i128 %t2436, 2147483647
  %t2439 = or i1 %t2437, %t2438
  br i1 %t2439, label %int.slow512, label %int.fast513
int.slow512:
  %t2440 = call i64 @ruu_rt_intop(i32 0, i64 %t2432, i64 %t2433, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 412, i32 26)
  br label %int.end514
int.fast513:
  %t2441 = trunc i128 %t2436 to i64
  br label %int.end514
int.end514:
  %t2442 = phi i64 [ %t2440, %int.slow512 ], [ %t2441, %int.fast513 ]
  store i64 %t2442, ptr %t2443
  %t2444 = load i64, ptr %t2412
  %t2445 = load i64, ptr %t2443
  %t2446 = icmp uge i64 %t2445, 64
  br i1 %t2446, label %sh.slow515, label %sh.fast516
sh.slow515:
  %t2447 = call i64 @ruu_rt_intop(i32 9, i64 %t2444, i64 %t2445, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 413, i32 17)
  br label %sh.end517
sh.fast516:
  %t2448 = lshr i64 %t2444, %t2445
  br label %sh.end517
sh.end517:
  %t2449 = phi i64 [ %t2447, %sh.slow515 ], [ %t2448, %sh.fast516 ]
  %t2450 = and i64 %t2449, 1
  %t2451 = icmp eq i64 %t2450, 1
  br i1 %t2451, label %if.then518, label %if.end519
if.then518:
  %t2452 = load ptr, ptr %t2411
  %t2453 = load i64, ptr %t2413
  %t2454 = load i64, ptr %t2420
  %t2455 = load i64, ptr %t2415
  %t2456 = sext i64 %t2454 to i128
  %t2457 = sext i64 %t2455 to i128
  %t2458 = mul i128 %t2456, %t2457
  %t2459 = icmp slt i128 %t2458, -2147483648
  %t2460 = icmp sgt i128 %t2458, 2147483647
  %t2461 = or i1 %t2459, %t2460
  br i1 %t2461, label %int.slow520, label %int.fast521
int.slow520:
  %t2462 = call i64 @ruu_rt_intop(i32 2, i64 %t2454, i64 %t2455, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 414, i32 30)
  br label %int.end522
int.fast521:
  %t2463 = trunc i128 %t2458 to i64
  br label %int.end522
int.end522:
  %t2464 = phi i64 [ %t2462, %int.slow520 ], [ %t2463, %int.fast521 ]
  %t2465 = sext i64 %t2453 to i128
  %t2466 = sext i64 %t2464 to i128
  %t2467 = add i128 %t2465, %t2466
  %t2468 = icmp slt i128 %t2467, -2147483648
  %t2469 = icmp sgt i128 %t2467, 2147483647
  %t2470 = or i1 %t2468, %t2469
  br i1 %t2470, label %int.slow523, label %int.fast524
int.slow523:
  %t2471 = call i64 @ruu_rt_intop(i32 0, i64 %t2453, i64 %t2464, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 414, i32 24)
  br label %int.end525
int.fast524:
  %t2472 = trunc i128 %t2467 to i64
  br label %int.end525
int.end525:
  %t2473 = phi i64 [ %t2471, %int.slow523 ], [ %t2472, %int.fast524 ]
  %t2474 = load i64, ptr %t2414
  %t2475 = load i64, ptr %t2417
  %t2476 = load i64, ptr %t2415
  %t2477 = sext i64 %t2475 to i128
  %t2478 = sext i64 %t2476 to i128
  %t2479 = mul i128 %t2477, %t2478
  %t2480 = icmp slt i128 %t2479, -2147483648
  %t2481 = icmp sgt i128 %t2479, 2147483647
  %t2482 = or i1 %t2480, %t2481
  br i1 %t2482, label %int.slow526, label %int.fast527
int.slow526:
  %t2483 = call i64 @ruu_rt_intop(i32 2, i64 %t2475, i64 %t2476, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 414, i32 47)
  br label %int.end528
int.fast527:
  %t2484 = trunc i128 %t2479 to i64
  br label %int.end528
int.end528:
  %t2485 = phi i64 [ %t2483, %int.slow526 ], [ %t2484, %int.fast527 ]
  %t2486 = sext i64 %t2474 to i128
  %t2487 = sext i64 %t2485 to i128
  %t2488 = add i128 %t2486, %t2487
  %t2489 = icmp slt i128 %t2488, -2147483648
  %t2490 = icmp sgt i128 %t2488, 2147483647
  %t2491 = or i1 %t2489, %t2490
  br i1 %t2491, label %int.slow529, label %int.fast530
int.slow529:
  %t2492 = call i64 @ruu_rt_intop(i32 0, i64 %t2474, i64 %t2485, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 414, i32 41)
  br label %int.end531
int.fast530:
  %t2493 = trunc i128 %t2488 to i64
  br label %int.end531
int.end531:
  %t2494 = phi i64 [ %t2492, %int.slow529 ], [ %t2493, %int.fast530 ]
  %t2495 = load i64, ptr %t2415
  %t2496 = load i64, ptr %t2415
  %t2497 = load i64, ptr %t2416
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t2452, i64 %t2473, i64 %t2494, i64 %t2495, i64 %t2496, i64 %t2497)
  br label %if.end519
if.end519:
  %t2498 = load i64, ptr %t2420
  %t2499 = sext i64 %t2498 to i128
  %t2500 = sext i64 1 to i128
  %t2501 = add i128 %t2499, %t2500
  %t2502 = icmp slt i128 %t2501, -2147483648
  %t2503 = icmp sgt i128 %t2501, 2147483647
  %t2504 = or i1 %t2502, %t2503
  br i1 %t2504, label %int.slow532, label %int.fast533
int.slow532:
  %t2505 = call i64 @ruu_rt_intop(i32 0, i64 %t2498, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 416, i32 11)
  br label %int.end534
int.fast533:
  %t2506 = trunc i128 %t2501 to i64
  br label %int.end534
int.end534:
  %t2507 = phi i64 [ %t2505, %int.slow532 ], [ %t2506, %int.fast533 ]
  store i64 %t2507, ptr %t2420
  br label %while.cond506
while.end508:
  %t2508 = load i64, ptr %t2417
  %t2509 = sext i64 %t2508 to i128
  %t2510 = sext i64 1 to i128
  %t2511 = add i128 %t2509, %t2510
  %t2512 = icmp slt i128 %t2511, -2147483648
  %t2513 = icmp sgt i128 %t2511, 2147483647
  %t2514 = or i1 %t2512, %t2513
  br i1 %t2514, label %int.slow535, label %int.fast536
int.slow535:
  %t2515 = call i64 @ruu_rt_intop(i32 0, i64 %t2508, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 418, i32 9)
  br label %int.end537
int.fast536:
  %t2516 = trunc i128 %t2511 to i64
  br label %int.end537
int.end537:
  %t2517 = phi i64 [ %t2515, %int.slow535 ], [ %t2516, %int.fast536 ]
  store i64 %t2517, ptr %t2417
  br label %while.cond503
while.end505:
  %t2518 = load i32, ptr @ruu_call_depth
  %t2519 = sub i32 %t2518, 1
  store i32 %t2519, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3adraw_text(ptr %p_c, ptr %p_s, i64 %p_x, i64 %p_y, i64 %p_scale, i64 %p_color) {
entry:
  %t2529 = alloca ptr
  %t2530 = alloca ptr
  %t2531 = alloca i64
  %t2532 = alloca i64
  %t2533 = alloca i64
  %t2534 = alloca i64
  %t2536 = alloca ptr
  %t2538 = alloca ptr
  %t2539 = alloca [4 x i64], align 8
  %t2542 = alloca ptr
  %t2543 = alloca i64
  %t2545 = alloca i64
  %t2567 = alloca ptr
  %t2520 = load i32, ptr @ruu_call_depth
  %t2522 = icmp sge i32 %t2520, 10000
  %t2523 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2524 = load ptr, ptr @ruu_stack_limit
  %t2525 = icmp ne ptr %t2524, null
  %t2526 = icmp ult ptr %t2523, %t2524
  %t2527 = and i1 %t2525, %t2526
  %t2528 = or i1 %t2522, %t2527
  br i1 %t2528, label %stk.trap538, label %stk.ok539
stk.trap538:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 423, i32 1)
  unreachable
stk.ok539:
  %t2521 = add i32 %t2520, 1
  store i32 %t2521, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2529
  store ptr %p_s, ptr %t2530
  store i64 %p_x, ptr %t2531
  store i64 %p_y, ptr %t2532
  store i64 %p_scale, ptr %t2533
  store i64 %p_color, ptr %t2534
  %t2535 = call ptr @ruuf_gfx_fb$3a$3afont()
  store ptr %t2535, ptr %t2536
  %t2537 = call ptr @ruuf_gfx_fb$3a$3acharset()
  store ptr %t2537, ptr %t2538
  store ptr null, ptr %t2539
  %t2540 = load ptr, ptr %t2530
  %t2541 = call ptr @ruu_std_str_chars(ptr %t2540)
  store ptr %t2541, ptr %t2542
  store i64 0, ptr %t2543
  %t2544 = load i64, ptr %t2531
  store i64 %t2544, ptr %t2545
  %t2546 = load ptr, ptr %t2536
  %t2547 = getelementptr i8, ptr %t2546, i64 0
  %t2548 = load i64, ptr %t2547
  %t2549 = load ptr, ptr %t2542
  %t2550 = getelementptr i8, ptr %t2549, i64 0
  %t2551 = load i64, ptr %t2550
  br label %while.cond540
while.cond540:
  %t2552 = load i64, ptr %t2543
  %t2553 = load ptr, ptr %t2542
  %t2554 = getelementptr i8, ptr %t2553, i64 0
  %t2555 = load i64, ptr %t2554
  %t2556 = icmp ult i64 %t2552, %t2555
  br i1 %t2556, label %while.body541, label %while.end542
while.body541:
  call void @ruu_rt_share_local(ptr %t2539)
  %t2557 = load ptr, ptr %t2538
  %t2558 = load ptr, ptr %t2542
  %t2559 = load i64, ptr %t2543
  %t2560 = icmp ult i64 %t2559, %t2551
  br i1 %t2560, label %idx.ok544, label %idx.trap543
idx.trap543:
  call i64 @ruu_rt_check_index(i64 %t2559, i64 %t2551, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 430, i32 37)
  br label %idx.ok544
idx.ok544:
  %t2561 = getelementptr i8, ptr %t2558, i64 16
  %t2562 = load ptr, ptr %t2561
  %t2563 = mul i64 %t2559, 8
  %t2564 = getelementptr i8, ptr %t2562, i64 %t2563
  %t2565 = load ptr, ptr %t2564
  %t2566 = call ptr @ruu_std_str_find(ptr %t2557, ptr %t2565)
  store ptr %t2566, ptr %t2567
  %t2568 = load ptr, ptr %t2567
  %t2569 = icmp eq ptr %t2568, null
  br i1 %t2569, label %if.then545, label %if.else547
if.then545:
  %t2570 = load ptr, ptr %t2529
  %t2571 = load i64, ptr %t2545
  %t2572 = load i64, ptr %t2532
  %t2573 = load i64, ptr %t2533
  %t2574 = sext i64 5 to i128
  %t2575 = sext i64 %t2573 to i128
  %t2576 = mul i128 %t2574, %t2575
  %t2577 = icmp slt i128 %t2576, -2147483648
  %t2578 = icmp sgt i128 %t2576, 2147483647
  %t2579 = or i1 %t2577, %t2578
  br i1 %t2579, label %int.slow548, label %int.fast549
int.slow548:
  %t2580 = call i64 @ruu_rt_intop(i32 2, i64 5, i64 %t2573, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 432, i32 31)
  br label %int.end550
int.fast549:
  %t2581 = trunc i128 %t2576 to i64
  br label %int.end550
int.end550:
  %t2582 = phi i64 [ %t2580, %int.slow548 ], [ %t2581, %int.fast549 ]
  %t2583 = load i64, ptr %t2533
  %t2584 = sext i64 7 to i128
  %t2585 = sext i64 %t2583 to i128
  %t2586 = mul i128 %t2584, %t2585
  %t2587 = icmp slt i128 %t2586, -2147483648
  %t2588 = icmp sgt i128 %t2586, 2147483647
  %t2589 = or i1 %t2587, %t2588
  br i1 %t2589, label %int.slow551, label %int.fast552
int.slow551:
  %t2590 = call i64 @ruu_rt_intop(i32 2, i64 7, i64 %t2583, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 432, i32 42)
  br label %int.end553
int.fast552:
  %t2591 = trunc i128 %t2586 to i64
  br label %int.end553
int.end553:
  %t2592 = phi i64 [ %t2590, %int.slow551 ], [ %t2591, %int.fast552 ]
  %t2593 = load i64, ptr %t2533
  %t2594 = load i64, ptr %t2534
  call void @ruuf_gfx_fb$3a$3astroke_rect(ptr %t2570, i64 %t2571, i64 %t2572, i64 %t2582, i64 %t2592, i64 %t2593, i64 %t2594)
  br label %if.end546
if.else547:
  %t2595 = load ptr, ptr %t2529
  %t2596 = load ptr, ptr %t2536
  %t2597 = load ptr, ptr %t2567
  %t2598 = icmp ne ptr %t2597, null
  br i1 %t2598, label %coalesce.some554, label %coalesce.rhs555
coalesce.some554:
  %t2599 = load i64, ptr %t2597
  br label %coalesce.join556
coalesce.rhs555:
  br label %coalesce.join556
coalesce.join556:
  %t2600 = phi i64 [ %t2599, %coalesce.some554 ], [ 0, %coalesce.rhs555 ]
  %t2601 = icmp ult i64 %t2600, %t2548
  br i1 %t2601, label %idx.ok558, label %idx.trap557
idx.trap557:
  call i64 @ruu_rt_check_index(i64 %t2600, i64 %t2548, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 434, i32 27)
  br label %idx.ok558
idx.ok558:
  %t2602 = getelementptr i8, ptr %t2596, i64 16
  %t2603 = load ptr, ptr %t2602
  %t2604 = mul i64 %t2600, 8
  %t2605 = getelementptr i8, ptr %t2603, i64 %t2604
  %t2606 = load i64, ptr %t2605
  %t2607 = load i64, ptr %t2545
  %t2608 = load i64, ptr %t2532
  %t2609 = load i64, ptr %t2533
  %t2610 = load i64, ptr %t2534
  call void @ruuf_gfx_fb$3a$3adraw_glyph(ptr %t2595, i64 %t2606, i64 %t2607, i64 %t2608, i64 %t2609, i64 %t2610)
  br label %if.end546
if.end546:
  %t2611 = load i64, ptr %t2533
  %t2612 = sext i64 6 to i128
  %t2613 = sext i64 %t2611 to i128
  %t2614 = mul i128 %t2612, %t2613
  %t2615 = icmp slt i128 %t2614, -2147483648
  %t2616 = icmp sgt i128 %t2614, 2147483647
  %t2617 = or i1 %t2615, %t2616
  br i1 %t2617, label %int.slow559, label %int.fast560
int.slow559:
  %t2618 = call i64 @ruu_rt_intop(i32 2, i64 6, i64 %t2611, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 436, i32 13)
  br label %int.end561
int.fast560:
  %t2619 = trunc i128 %t2614 to i64
  br label %int.end561
int.end561:
  %t2620 = phi i64 [ %t2618, %int.slow559 ], [ %t2619, %int.fast560 ]
  %t2621 = load i64, ptr %t2545
  %t2622 = sext i64 %t2621 to i128
  %t2623 = sext i64 %t2620 to i128
  %t2624 = add i128 %t2622, %t2623
  %t2625 = icmp slt i128 %t2624, -2147483648
  %t2626 = icmp sgt i128 %t2624, 2147483647
  %t2627 = or i1 %t2625, %t2626
  br i1 %t2627, label %int.slow562, label %int.fast563
int.slow562:
  %t2628 = call i64 @ruu_rt_intop(i32 0, i64 %t2621, i64 %t2620, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 436, i32 8)
  br label %int.end564
int.fast563:
  %t2629 = trunc i128 %t2624 to i64
  br label %int.end564
int.end564:
  %t2630 = phi i64 [ %t2628, %int.slow562 ], [ %t2629, %int.fast563 ]
  store i64 %t2630, ptr %t2545
  %t2631 = load i64, ptr %t2543
  %t2632 = zext i64 %t2631 to i128
  %t2633 = zext i64 1 to i128
  %t2634 = add i128 %t2632, %t2633
  %t2635 = icmp slt i128 %t2634, 0
  %t2636 = icmp sgt i128 %t2634, 18446744073709551615
  %t2637 = or i1 %t2635, %t2636
  br i1 %t2637, label %int.slow565, label %int.fast566
int.slow565:
  %t2638 = call i64 @ruu_rt_intop(i32 0, i64 %t2631, i64 1, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 437, i32 7)
  br label %int.end567
int.fast566:
  %t2639 = trunc i128 %t2634 to i64
  br label %int.end567
int.end567:
  %t2640 = phi i64 [ %t2638, %int.slow565 ], [ %t2639, %int.fast566 ]
  store i64 %t2640, ptr %t2543
  br label %while.cond540
while.end542:
  %t2641 = load i32, ptr @ruu_call_depth
  %t2642 = sub i32 %t2641, 1
  store i32 %t2642, ptr @ruu_call_depth
  ret void
}
define i64 @ruuf_gfx_fb$3a$3atext_width(ptr %p_s, i64 %p_scale) {
entry:
  %t2652 = alloca ptr
  %t2653 = alloca i64
  %t2659 = alloca i64
  %t2643 = load i32, ptr @ruu_call_depth
  %t2645 = icmp sge i32 %t2643, 10000
  %t2646 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2647 = load ptr, ptr @ruu_stack_limit
  %t2648 = icmp ne ptr %t2647, null
  %t2649 = icmp ult ptr %t2646, %t2647
  %t2650 = and i1 %t2648, %t2649
  %t2651 = or i1 %t2645, %t2650
  br i1 %t2651, label %stk.trap568, label %stk.ok569
stk.trap568:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 442, i32 1)
  unreachable
stk.ok569:
  %t2644 = add i32 %t2643, 1
  store i32 %t2644, ptr @ruu_call_depth
  store ptr %p_s, ptr %t2652
  store i64 %p_scale, ptr %t2653
  %t2654 = load ptr, ptr %t2652
  %t2655 = call i64 @ruu_rt_len(ptr %t2654)
  %t2656 = icmp ugt i64 %t2655, 2147483647
  br i1 %t2656, label %cast.slow570, label %cast.fast571
cast.slow570:
  %t2657 = call i64 @ruu_rt_cast(i64 %t2655, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 443, i32 31)
  br label %cast.end572
cast.fast571:
  br label %cast.end572
cast.end572:
  %t2658 = phi i64 [ %t2657, %cast.slow570 ], [ %t2655, %cast.fast571 ]
  store i64 %t2658, ptr %t2659
  %t2660 = load i64, ptr %t2659
  %t2661 = icmp eq i64 %t2660, 0
  br i1 %t2661, label %if.then573, label %if.end574
if.then573:
  %t2662 = load i32, ptr @ruu_call_depth
  %t2663 = sub i32 %t2662, 1
  store i32 %t2663, ptr @ruu_call_depth
  ret i64 0
if.end574:
  %t2664 = load i64, ptr %t2659
  %t2665 = sext i64 6 to i128
  %t2666 = sext i64 %t2664 to i128
  %t2667 = mul i128 %t2665, %t2666
  %t2668 = icmp slt i128 %t2667, -2147483648
  %t2669 = icmp sgt i128 %t2667, 2147483647
  %t2670 = or i1 %t2668, %t2669
  br i1 %t2670, label %int.slow575, label %int.fast576
int.slow575:
  %t2671 = call i64 @ruu_rt_intop(i32 2, i64 6, i64 %t2664, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 445, i32 13)
  br label %int.end577
int.fast576:
  %t2672 = trunc i128 %t2667 to i64
  br label %int.end577
int.end577:
  %t2673 = phi i64 [ %t2671, %int.slow575 ], [ %t2672, %int.fast576 ]
  %t2674 = sext i64 %t2673 to i128
  %t2675 = sext i64 1 to i128
  %t2676 = sub i128 %t2674, %t2675
  %t2677 = icmp slt i128 %t2676, -2147483648
  %t2678 = icmp sgt i128 %t2676, 2147483647
  %t2679 = or i1 %t2677, %t2678
  br i1 %t2679, label %int.slow578, label %int.fast579
int.slow578:
  %t2680 = call i64 @ruu_rt_intop(i32 1, i64 %t2673, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 445, i32 17)
  br label %int.end580
int.fast579:
  %t2681 = trunc i128 %t2676 to i64
  br label %int.end580
int.end580:
  %t2682 = phi i64 [ %t2680, %int.slow578 ], [ %t2681, %int.fast579 ]
  %t2683 = load i64, ptr %t2653
  %t2684 = sext i64 %t2682 to i128
  %t2685 = sext i64 %t2683 to i128
  %t2686 = mul i128 %t2684, %t2685
  %t2687 = icmp slt i128 %t2686, -2147483648
  %t2688 = icmp sgt i128 %t2686, 2147483647
  %t2689 = or i1 %t2687, %t2688
  br i1 %t2689, label %int.slow581, label %int.fast582
int.slow581:
  %t2690 = call i64 @ruu_rt_intop(i32 2, i64 %t2682, i64 %t2683, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 445, i32 22)
  br label %int.end583
int.fast582:
  %t2691 = trunc i128 %t2686 to i64
  br label %int.end583
int.end583:
  %t2692 = phi i64 [ %t2690, %int.slow581 ], [ %t2691, %int.fast582 ]
  %t2693 = load i32, ptr @ruu_call_depth
  %t2694 = sub i32 %t2693, 1
  store i32 %t2694, ptr @ruu_call_depth
  ret i64 %t2692
}
define i64 @ruuf_gfx_fb$3a$3atext_height(i64 %p_scale) {
entry:
  %t2704 = alloca i64
  %t2695 = load i32, ptr @ruu_call_depth
  %t2697 = icmp sge i32 %t2695, 10000
  %t2698 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2699 = load ptr, ptr @ruu_stack_limit
  %t2700 = icmp ne ptr %t2699, null
  %t2701 = icmp ult ptr %t2698, %t2699
  %t2702 = and i1 %t2700, %t2701
  %t2703 = or i1 %t2697, %t2702
  br i1 %t2703, label %stk.trap584, label %stk.ok585
stk.trap584:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 448, i32 1)
  unreachable
stk.ok585:
  %t2696 = add i32 %t2695, 1
  store i32 %t2696, ptr @ruu_call_depth
  store i64 %p_scale, ptr %t2704
  %t2705 = load i64, ptr %t2704
  %t2706 = sext i64 7 to i128
  %t2707 = sext i64 %t2705 to i128
  %t2708 = mul i128 %t2706, %t2707
  %t2709 = icmp slt i128 %t2708, -2147483648
  %t2710 = icmp sgt i128 %t2708, 2147483647
  %t2711 = or i1 %t2709, %t2710
  br i1 %t2711, label %int.slow586, label %int.fast587
int.slow586:
  %t2712 = call i64 @ruu_rt_intop(i32 2, i64 7, i64 %t2705, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 449, i32 12)
  br label %int.end588
int.fast587:
  %t2713 = trunc i128 %t2708 to i64
  br label %int.end588
int.end588:
  %t2714 = phi i64 [ %t2712, %int.slow586 ], [ %t2713, %int.fast587 ]
  %t2715 = load i32, ptr @ruu_call_depth
  %t2716 = sub i32 %t2715, 1
  store i32 %t2716, ptr @ruu_call_depth
  ret i64 %t2714
}
define void @ruuf_gfx_fb$3a$3adraw_text_centered(ptr %p_c, ptr %p_s, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, i64 %p_scale, i64 %p_color) {
entry:
  %t2726 = alloca ptr
  %t2727 = alloca ptr
  %t2728 = alloca i64
  %t2729 = alloca i64
  %t2730 = alloca i64
  %t2731 = alloca i64
  %t2732 = alloca i64
  %t2733 = alloca i64
  %t2763 = alloca i64
  %t2792 = alloca i64
  %t2717 = load i32, ptr @ruu_call_depth
  %t2719 = icmp sge i32 %t2717, 10000
  %t2720 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2721 = load ptr, ptr @ruu_stack_limit
  %t2722 = icmp ne ptr %t2721, null
  %t2723 = icmp ult ptr %t2720, %t2721
  %t2724 = and i1 %t2722, %t2723
  %t2725 = or i1 %t2719, %t2724
  br i1 %t2725, label %stk.trap589, label %stk.ok590
stk.trap589:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 452, i32 1)
  unreachable
stk.ok590:
  %t2718 = add i32 %t2717, 1
  store i32 %t2718, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2726
  store ptr %p_s, ptr %t2727
  store i64 %p_x, ptr %t2728
  store i64 %p_y, ptr %t2729
  store i64 %p_w, ptr %t2730
  store i64 %p_h, ptr %t2731
  store i64 %p_scale, ptr %t2732
  store i64 %p_color, ptr %t2733
  %t2734 = load i64, ptr %t2728
  %t2735 = load i64, ptr %t2730
  %t2736 = load ptr, ptr %t2727
  %t2737 = load i64, ptr %t2732
  %t2738 = call i64 @ruuf_gfx_fb$3a$3atext_width(ptr %t2736, i64 %t2737)
  %t2739 = sext i64 %t2735 to i128
  %t2740 = sext i64 %t2738 to i128
  %t2741 = sub i128 %t2739, %t2740
  %t2742 = icmp slt i128 %t2741, -2147483648
  %t2743 = icmp sgt i128 %t2741, 2147483647
  %t2744 = or i1 %t2742, %t2743
  br i1 %t2744, label %int.slow591, label %int.fast592
int.slow591:
  %t2745 = call i64 @ruu_rt_intop(i32 1, i64 %t2735, i64 %t2738, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 453, i32 19)
  br label %int.end593
int.fast592:
  %t2746 = trunc i128 %t2741 to i64
  br label %int.end593
int.end593:
  %t2747 = phi i64 [ %t2745, %int.slow591 ], [ %t2746, %int.fast592 ]
  %t2749 = icmp eq i64 2, 0
  %t2750 = icmp eq i64 2, -1
  %t2748 = or i1 %t2749, %t2750
  br i1 %t2748, label %div.slow594, label %div.fast595
div.slow594:
  %t2751 = call i64 @ruu_rt_intop(i32 3, i64 %t2747, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 453, i32 43)
  br label %div.end596
div.fast595:
  %t2752 = sdiv i64 %t2747, 2
  br label %div.end596
div.end596:
  %t2753 = phi i64 [ %t2751, %div.slow594 ], [ %t2752, %div.fast595 ]
  %t2754 = sext i64 %t2734 to i128
  %t2755 = sext i64 %t2753 to i128
  %t2756 = add i128 %t2754, %t2755
  %t2757 = icmp slt i128 %t2756, -2147483648
  %t2758 = icmp sgt i128 %t2756, 2147483647
  %t2759 = or i1 %t2757, %t2758
  br i1 %t2759, label %int.slow597, label %int.fast598
int.slow597:
  %t2760 = call i64 @ruu_rt_intop(i32 0, i64 %t2734, i64 %t2753, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 453, i32 14)
  br label %int.end599
int.fast598:
  %t2761 = trunc i128 %t2756 to i64
  br label %int.end599
int.end599:
  %t2762 = phi i64 [ %t2760, %int.slow597 ], [ %t2761, %int.fast598 ]
  store i64 %t2762, ptr %t2763
  %t2764 = load i64, ptr %t2729
  %t2765 = load i64, ptr %t2731
  %t2766 = load i64, ptr %t2732
  %t2767 = call i64 @ruuf_gfx_fb$3a$3atext_height(i64 %t2766)
  %t2768 = sext i64 %t2765 to i128
  %t2769 = sext i64 %t2767 to i128
  %t2770 = sub i128 %t2768, %t2769
  %t2771 = icmp slt i128 %t2770, -2147483648
  %t2772 = icmp sgt i128 %t2770, 2147483647
  %t2773 = or i1 %t2771, %t2772
  br i1 %t2773, label %int.slow600, label %int.fast601
int.slow600:
  %t2774 = call i64 @ruu_rt_intop(i32 1, i64 %t2765, i64 %t2767, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 454, i32 19)
  br label %int.end602
int.fast601:
  %t2775 = trunc i128 %t2770 to i64
  br label %int.end602
int.end602:
  %t2776 = phi i64 [ %t2774, %int.slow600 ], [ %t2775, %int.fast601 ]
  %t2778 = icmp eq i64 2, 0
  %t2779 = icmp eq i64 2, -1
  %t2777 = or i1 %t2778, %t2779
  br i1 %t2777, label %div.slow603, label %div.fast604
div.slow603:
  %t2780 = call i64 @ruu_rt_intop(i32 3, i64 %t2776, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 454, i32 41)
  br label %div.end605
div.fast604:
  %t2781 = sdiv i64 %t2776, 2
  br label %div.end605
div.end605:
  %t2782 = phi i64 [ %t2780, %div.slow603 ], [ %t2781, %div.fast604 ]
  %t2783 = sext i64 %t2764 to i128
  %t2784 = sext i64 %t2782 to i128
  %t2785 = add i128 %t2783, %t2784
  %t2786 = icmp slt i128 %t2785, -2147483648
  %t2787 = icmp sgt i128 %t2785, 2147483647
  %t2788 = or i1 %t2786, %t2787
  br i1 %t2788, label %int.slow606, label %int.fast607
int.slow606:
  %t2789 = call i64 @ruu_rt_intop(i32 0, i64 %t2764, i64 %t2782, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 454, i32 14)
  br label %int.end608
int.fast607:
  %t2790 = trunc i128 %t2785 to i64
  br label %int.end608
int.end608:
  %t2791 = phi i64 [ %t2789, %int.slow606 ], [ %t2790, %int.fast607 ]
  store i64 %t2791, ptr %t2792
  %t2793 = load ptr, ptr %t2726
  %t2794 = load ptr, ptr %t2727
  %t2795 = load i64, ptr %t2763
  %t2796 = load i64, ptr %t2792
  %t2797 = load i64, ptr %t2732
  %t2798 = load i64, ptr %t2733
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t2793, ptr %t2794, i64 %t2795, i64 %t2796, i64 %t2797, i64 %t2798)
  %t2799 = load i32, ptr @ruu_call_depth
  %t2800 = sub i32 %t2799, 1
  store i32 %t2800, ptr @ruu_call_depth
  ret void
}
define i64 @ruuf_gfx_fb$3a$3achecksum(ptr %p_c) {
entry:
  %t2810 = alloca ptr
  %t2811 = alloca i64
  %t2812 = alloca i64
  %t2819 = alloca i64
  %t2801 = load i32, ptr @ruu_call_depth
  %t2803 = icmp sge i32 %t2801, 10000
  %t2804 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2805 = load ptr, ptr @ruu_stack_limit
  %t2806 = icmp ne ptr %t2805, null
  %t2807 = icmp ult ptr %t2804, %t2805
  %t2808 = and i1 %t2806, %t2807
  %t2809 = or i1 %t2803, %t2808
  br i1 %t2809, label %stk.trap609, label %stk.ok610
stk.trap609:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 461, i32 1)
  unreachable
stk.ok610:
  %t2802 = add i32 %t2801, 1
  store i32 %t2802, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2810
  store i64 1, ptr %t2811
  store i64 0, ptr %t2812
  br label %while.cond611
while.cond611:
  %t2813 = load i64, ptr %t2812
  %t2814 = load ptr, ptr %t2810
  %t2815 = load ptr, ptr %t2814
  %t2816 = getelementptr i8, ptr %t2815, i64 8
  %t2817 = load i64, ptr %t2816
  %t2818 = icmp slt i64 %t2813, %t2817
  br i1 %t2818, label %while.body612, label %while.end613
while.body612:
  store i64 0, ptr %t2819
  br label %while.cond614
while.cond614:
  %t2820 = load i64, ptr %t2819
  %t2821 = load ptr, ptr %t2810
  %t2822 = load ptr, ptr %t2821
  %t2823 = getelementptr i8, ptr %t2822, i64 0
  %t2824 = load i64, ptr %t2823
  %t2825 = icmp slt i64 %t2820, %t2824
  br i1 %t2825, label %while.body615, label %while.end616
while.body615:
  %t2826 = load i64, ptr %t2811
  %t2827 = zext i64 %t2826 to i128
  %t2828 = zext i64 31 to i128
  %t2829 = mul i128 %t2827, %t2828
  %t2830 = icmp ult i128 %t2829, 0
  %t2831 = icmp ugt i128 %t2829, 18446744073709551615
  %t2832 = or i1 %t2830, %t2831
  br i1 %t2832, label %int.slow617, label %int.fast618
int.slow617:
  %t2833 = call i64 @ruu_rt_intop(i32 2, i64 %t2826, i64 31, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 467, i32 14)
  br label %int.end619
int.fast618:
  %t2834 = trunc i128 %t2829 to i64
  br label %int.end619
int.end619:
  %t2835 = phi i64 [ %t2833, %int.slow617 ], [ %t2834, %int.fast618 ]
  %t2836 = load i64, ptr %t2819
  %t2837 = load i64, ptr %t2812
  %t2838 = call i64 @ruu_std_wasm_fb_get(i64 %t2836, i64 %t2837, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 467, i32 22)
  %t2839 = zext i64 %t2835 to i128
  %t2840 = zext i64 %t2838 to i128
  %t2841 = add i128 %t2839, %t2840
  %t2842 = icmp slt i128 %t2841, 0
  %t2843 = icmp sgt i128 %t2841, 18446744073709551615
  %t2844 = or i1 %t2842, %t2843
  br i1 %t2844, label %int.slow620, label %int.fast621
int.slow620:
  %t2845 = call i64 @ruu_rt_intop(i32 0, i64 %t2835, i64 %t2838, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 467, i32 19)
  br label %int.end622
int.fast621:
  %t2846 = trunc i128 %t2841 to i64
  br label %int.end622
int.end622:
  %t2847 = phi i64 [ %t2845, %int.slow620 ], [ %t2846, %int.fast621 ]
  %t2849 = icmp eq i64 4294967291, 0
  %t2848 = or i1 %t2849, false
  br i1 %t2848, label %div.slow623, label %div.fast624
div.slow623:
  %t2850 = call i64 @ruu_rt_intop(i32 4, i64 %t2847, i64 4294967291, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 467, i32 53)
  br label %div.end625
div.fast624:
  %t2851 = urem i64 %t2847, 4294967291
  br label %div.end625
div.end625:
  %t2852 = phi i64 [ %t2850, %div.slow623 ], [ %t2851, %div.fast624 ]
  store i64 %t2852, ptr %t2811
  %t2853 = load i64, ptr %t2819
  %t2854 = sext i64 %t2853 to i128
  %t2855 = sext i64 1 to i128
  %t2856 = add i128 %t2854, %t2855
  %t2857 = icmp slt i128 %t2856, -2147483648
  %t2858 = icmp sgt i128 %t2856, 2147483647
  %t2859 = or i1 %t2857, %t2858
  br i1 %t2859, label %int.slow626, label %int.fast627
int.slow626:
  %t2860 = call i64 @ruu_rt_intop(i32 0, i64 %t2853, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 468, i32 9)
  br label %int.end628
int.fast627:
  %t2861 = trunc i128 %t2856 to i64
  br label %int.end628
int.end628:
  %t2862 = phi i64 [ %t2860, %int.slow626 ], [ %t2861, %int.fast627 ]
  store i64 %t2862, ptr %t2819
  br label %while.cond614
while.end616:
  %t2863 = load i64, ptr %t2812
  %t2864 = sext i64 %t2863 to i128
  %t2865 = sext i64 1 to i128
  %t2866 = add i128 %t2864, %t2865
  %t2867 = icmp slt i128 %t2866, -2147483648
  %t2868 = icmp sgt i128 %t2866, 2147483647
  %t2869 = or i1 %t2867, %t2868
  br i1 %t2869, label %int.slow629, label %int.fast630
int.slow629:
  %t2870 = call i64 @ruu_rt_intop(i32 0, i64 %t2863, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 470, i32 7)
  br label %int.end631
int.fast630:
  %t2871 = trunc i128 %t2866 to i64
  br label %int.end631
int.end631:
  %t2872 = phi i64 [ %t2870, %int.slow629 ], [ %t2871, %int.fast630 ]
  store i64 %t2872, ptr %t2812
  br label %while.cond611
while.end613:
  %t2873 = load i64, ptr %t2811
  %t2874 = load i32, ptr @ruu_call_depth
  %t2875 = sub i32 %t2874, 1
  store i32 %t2875, ptr @ruu_call_depth
  ret i64 %t2873
}
define ptr @ruuf_gfx_fb$3a$3appm(ptr %p_c) {
entry:
  %t2885 = alloca ptr
  %t2887 = alloca ptr
  %t2906 = alloca i64
  %t2914 = alloca ptr
  %t2915 = alloca i64
  %t2925 = alloca i64
  %t2876 = load i32, ptr @ruu_call_depth
  %t2878 = icmp sge i32 %t2876, 10000
  %t2879 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2880 = load ptr, ptr @ruu_stack_limit
  %t2881 = icmp ne ptr %t2880, null
  %t2882 = icmp ult ptr %t2879, %t2880
  %t2883 = and i1 %t2881, %t2882
  %t2884 = or i1 %t2878, %t2883
  br i1 %t2884, label %stk.trap632, label %stk.ok633
stk.trap632:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 476, i32 1)
  unreachable
stk.ok633:
  %t2877 = add i32 %t2876, 1
  store i32 %t2877, ptr @ruu_call_depth
  store ptr %p_c, ptr %t2885
  %t2886 = call ptr @ruu_rt_vec_new()
  store ptr %t2886, ptr %t2887
  %t2888 = load ptr, ptr %t2887
  %t2889 = call ptr @ruu_rt_vec_push_slot(ptr %t2888)
  store ptr getelementptr ([3 x i8], ptr @.str.11, i64 0, i64 0), ptr %t2889
  %t2890 = load ptr, ptr %t2887
  %t2891 = load ptr, ptr %t2885
  %t2892 = load ptr, ptr %t2891
  %t2893 = getelementptr i8, ptr %t2892, i64 0
  %t2894 = load i64, ptr %t2893
  %t2895 = call ptr @ruu_rt_i64_to_string(i64 %t2894, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0))
  %t2896 = call ptr @ruu_rt_concat(ptr %t2895, ptr getelementptr ([2 x i8], ptr @.str.12, i64 0, i64 0))
  call void @ruu_rt_free(ptr %t2895)
  %t2897 = load ptr, ptr %t2885
  %t2898 = load ptr, ptr %t2897
  %t2899 = getelementptr i8, ptr %t2898, i64 8
  %t2900 = load i64, ptr %t2899
  %t2901 = call ptr @ruu_rt_i64_to_string(i64 %t2900, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0))
  %t2902 = call ptr @ruu_rt_concat(ptr %t2896, ptr %t2901)
  call void @ruu_rt_free(ptr %t2896)
  call void @ruu_rt_free(ptr %t2901)
  %t2903 = call ptr @ruu_rt_vec_push_slot(ptr %t2890)
  store ptr %t2902, ptr %t2903
  %t2904 = load ptr, ptr %t2887
  %t2905 = call ptr @ruu_rt_vec_push_slot(ptr %t2904)
  store ptr getelementptr ([4 x i8], ptr @.str.13, i64 0, i64 0), ptr %t2905
  store i64 0, ptr %t2906
  br label %while.cond634
while.cond634:
  %t2907 = load i64, ptr %t2906
  %t2908 = load ptr, ptr %t2885
  %t2909 = load ptr, ptr %t2908
  %t2910 = getelementptr i8, ptr %t2909, i64 8
  %t2911 = load i64, ptr %t2910
  %t2912 = icmp slt i64 %t2907, %t2911
  br i1 %t2912, label %while.body635, label %while.end636
while.body635:
  %t2913 = call ptr @ruu_rt_vec_new()
  store ptr %t2913, ptr %t2914
  store i64 0, ptr %t2915
  br label %while.cond637
while.cond637:
  %t2916 = load i64, ptr %t2915
  %t2917 = load ptr, ptr %t2885
  %t2918 = load ptr, ptr %t2917
  %t2919 = getelementptr i8, ptr %t2918, i64 0
  %t2920 = load i64, ptr %t2919
  %t2921 = icmp slt i64 %t2916, %t2920
  br i1 %t2921, label %while.body638, label %while.end639
while.body638:
  %t2922 = load i64, ptr %t2915
  %t2923 = load i64, ptr %t2906
  %t2924 = call i64 @ruu_std_wasm_fb_get(i64 %t2922, i64 %t2923, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 486, i32 15)
  store i64 %t2924, ptr %t2925
  %t2926 = load ptr, ptr %t2914
  %t2927 = load i64, ptr %t2925
  %t2928 = call i64 @ruuf_gfx_fb$3a$3ared(i64 %t2927)
  %t2929 = call ptr @ruu_rt_i64_to_string(i64 %t2928, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0))
  %t2930 = call ptr @ruu_rt_concat(ptr %t2929, ptr getelementptr ([2 x i8], ptr @.str.12, i64 0, i64 0))
  call void @ruu_rt_free(ptr %t2929)
  %t2931 = load i64, ptr %t2925
  %t2932 = call i64 @ruuf_gfx_fb$3a$3agreen(i64 %t2931)
  %t2933 = call ptr @ruu_rt_i64_to_string(i64 %t2932, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0))
  %t2934 = call ptr @ruu_rt_concat(ptr %t2930, ptr %t2933)
  call void @ruu_rt_free(ptr %t2930)
  call void @ruu_rt_free(ptr %t2933)
  %t2935 = call ptr @ruu_rt_concat(ptr %t2934, ptr getelementptr ([2 x i8], ptr @.str.12, i64 0, i64 0))
  call void @ruu_rt_free(ptr %t2934)
  %t2936 = load i64, ptr %t2925
  %t2937 = call i64 @ruuf_gfx_fb$3a$3ablue(i64 %t2936)
  %t2938 = call ptr @ruu_rt_i64_to_string(i64 %t2937, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0))
  %t2939 = call ptr @ruu_rt_concat(ptr %t2935, ptr %t2938)
  call void @ruu_rt_free(ptr %t2935)
  call void @ruu_rt_free(ptr %t2938)
  %t2940 = call ptr @ruu_rt_vec_push_slot(ptr %t2926)
  store ptr %t2939, ptr %t2940
  %t2941 = load i64, ptr %t2915
  %t2942 = sext i64 %t2941 to i128
  %t2943 = sext i64 1 to i128
  %t2944 = add i128 %t2942, %t2943
  %t2945 = icmp slt i128 %t2944, -2147483648
  %t2946 = icmp sgt i128 %t2944, 2147483647
  %t2947 = or i1 %t2945, %t2946
  br i1 %t2947, label %int.slow640, label %int.fast641
int.slow640:
  %t2948 = call i64 @ruu_rt_intop(i32 0, i64 %t2941, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 488, i32 9)
  br label %int.end642
int.fast641:
  %t2949 = trunc i128 %t2944 to i64
  br label %int.end642
int.end642:
  %t2950 = phi i64 [ %t2948, %int.slow640 ], [ %t2949, %int.fast641 ]
  store i64 %t2950, ptr %t2915
  br label %while.cond637
while.end639:
  %t2951 = load ptr, ptr %t2887
  %t2952 = load ptr, ptr %t2914
  %t2953 = call ptr @ruu_std_str_join(ptr %t2952, ptr getelementptr ([2 x i8], ptr @.str.12, i64 0, i64 0))
  %t2954 = call ptr @ruu_rt_vec_push_slot(ptr %t2951)
  store ptr %t2953, ptr %t2954
  %t2955 = load i64, ptr %t2906
  %t2956 = sext i64 %t2955 to i128
  %t2957 = sext i64 1 to i128
  %t2958 = add i128 %t2956, %t2957
  %t2959 = icmp slt i128 %t2958, -2147483648
  %t2960 = icmp sgt i128 %t2958, 2147483647
  %t2961 = or i1 %t2959, %t2960
  br i1 %t2961, label %int.slow643, label %int.fast644
int.slow643:
  %t2962 = call i64 @ruu_rt_intop(i32 0, i64 %t2955, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 491, i32 7)
  br label %int.end645
int.fast644:
  %t2963 = trunc i128 %t2958 to i64
  br label %int.end645
int.end645:
  %t2964 = phi i64 [ %t2962, %int.slow643 ], [ %t2963, %int.fast644 ]
  store i64 %t2964, ptr %t2906
  br label %while.cond634
while.end636:
  %t2965 = load ptr, ptr %t2887
  %t2966 = call ptr @ruu_std_str_join(ptr %t2965, ptr getelementptr ([2 x i8], ptr @.str.14, i64 0, i64 0))
  %t2967 = load i32, ptr @ruu_call_depth
  %t2968 = sub i32 %t2967, 1
  store i32 %t2968, ptr @ruu_call_depth
  ret ptr %t2966
}
define ptr @ruuf_gfx_fb$3a$3anew_ui(i64 %p_bg) {
entry:
  %t2978 = alloca i64
  %t2969 = load i32, ptr @ruu_call_depth
  %t2971 = icmp sge i32 %t2969, 10000
  %t2972 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2973 = load ptr, ptr @ruu_stack_limit
  %t2974 = icmp ne ptr %t2973, null
  %t2975 = icmp ult ptr %t2972, %t2973
  %t2976 = and i1 %t2974, %t2975
  %t2977 = or i1 %t2971, %t2976
  br i1 %t2977, label %stk.trap646, label %stk.ok647
stk.trap646:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 526, i32 1)
  unreachable
stk.ok647:
  %t2970 = add i32 %t2969, 1
  store i32 %t2970, ptr @ruu_call_depth
  store i64 %p_bg, ptr %t2978
  %t2979 = call ptr @ruu_rt_alloc(i64 40)
  %t2980 = call ptr @ruu_rt_vec_new()
  %t2981 = getelementptr i8, ptr %t2979, i64 0
  store ptr %t2980, ptr %t2981
  %t2982 = call ptr @ruu_rt_vec_new()
  %t2983 = getelementptr i8, ptr %t2979, i64 8
  store ptr %t2982, ptr %t2983
  %t2984 = getelementptr i8, ptr %t2979, i64 16
  store i64 -1, ptr %t2984
  %t2985 = getelementptr i8, ptr %t2979, i64 24
  store i64 -1, ptr %t2985
  %t2986 = load i64, ptr %t2978
  %t2987 = getelementptr i8, ptr %t2979, i64 32
  store i64 %t2986, ptr %t2987
  %t2988 = load i32, ptr @ruu_call_depth
  %t2989 = sub i32 %t2988, 1
  store i32 %t2989, ptr @ruu_call_depth
  ret ptr %t2979
}
define i64 @ruuf_gfx_fb$3a$3aadd_label(ptr %p_ui, i64 %p_x, i64 %p_y, ptr %p_text, i64 %p_scale, i64 %p_color) {
entry:
  %t2999 = alloca ptr
  %t3000 = alloca i64
  %t3001 = alloca i64
  %t3002 = alloca ptr
  %t3003 = alloca i64
  %t3004 = alloca i64
  %t2990 = load i32, ptr @ruu_call_depth
  %t2992 = icmp sge i32 %t2990, 10000
  %t2993 = call ptr @llvm.frameaddress.p0(i32 0)
  %t2994 = load ptr, ptr @ruu_stack_limit
  %t2995 = icmp ne ptr %t2994, null
  %t2996 = icmp ult ptr %t2993, %t2994
  %t2997 = and i1 %t2995, %t2996
  %t2998 = or i1 %t2992, %t2997
  br i1 %t2998, label %stk.trap648, label %stk.ok649
stk.trap648:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 531, i32 1)
  unreachable
stk.ok649:
  %t2991 = add i32 %t2990, 1
  store i32 %t2991, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t2999
  store i64 %p_x, ptr %t3000
  store i64 %p_y, ptr %t3001
  store ptr %p_text, ptr %t3002
  store i64 %p_scale, ptr %t3003
  store i64 %p_color, ptr %t3004
  %t3005 = load ptr, ptr %t2999
  %t3006 = load ptr, ptr %t3005
  %t3007 = getelementptr i8, ptr %t3006, i64 0
  %t3008 = load ptr, ptr %t3007
  %t3009 = call ptr @ruu_rt_alloc(i64 40)
  %t3010 = load i64, ptr %t3000
  %t3011 = getelementptr i8, ptr %t3009, i64 0
  store i64 %t3010, ptr %t3011
  %t3012 = load i64, ptr %t3001
  %t3013 = getelementptr i8, ptr %t3009, i64 8
  store i64 %t3012, ptr %t3013
  %t3014 = load ptr, ptr %t3002
  %t3015 = getelementptr i8, ptr %t3009, i64 16
  store ptr %t3014, ptr %t3015
  %t3016 = load i64, ptr %t3003
  %t3017 = getelementptr i8, ptr %t3009, i64 24
  store i64 %t3016, ptr %t3017
  %t3018 = load i64, ptr %t3004
  %t3019 = getelementptr i8, ptr %t3009, i64 32
  store i64 %t3018, ptr %t3019
  %t3020 = call ptr @ruuh_ownclone_struct$3agfx_fb$3a$3aLabel(ptr %t3009)
  %t3037 = call ptr @ruu_rt_vec_push_slot(ptr %t3008)
  store ptr %t3020, ptr %t3037
  %t3038 = load ptr, ptr %t2999
  %t3039 = load ptr, ptr %t3038
  %t3040 = getelementptr i8, ptr %t3039, i64 0
  %t3041 = load ptr, ptr %t3040
  %t3042 = getelementptr i8, ptr %t3041, i64 0
  %t3043 = load i64, ptr %t3042
  %t3044 = icmp ugt i64 %t3043, 2147483647
  br i1 %t3044, label %cast.slow650, label %cast.fast651
cast.slow650:
  %t3045 = call i64 @ruu_rt_cast(i64 %t3043, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 533, i32 27)
  br label %cast.end652
cast.fast651:
  br label %cast.end652
cast.end652:
  %t3046 = phi i64 [ %t3045, %cast.slow650 ], [ %t3043, %cast.fast651 ]
  %t3047 = sext i64 %t3046 to i128
  %t3048 = sext i64 1 to i128
  %t3049 = sub i128 %t3047, %t3048
  %t3050 = icmp slt i128 %t3049, -2147483648
  %t3051 = icmp sgt i128 %t3049, 2147483647
  %t3052 = or i1 %t3050, %t3051
  br i1 %t3052, label %int.slow653, label %int.fast654
int.slow653:
  %t3053 = call i64 @ruu_rt_intop(i32 1, i64 %t3046, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 533, i32 37)
  br label %int.end655
int.fast654:
  %t3054 = trunc i128 %t3049 to i64
  br label %int.end655
int.end655:
  %t3055 = phi i64 [ %t3053, %int.slow653 ], [ %t3054, %int.fast654 ]
  %t3056 = load i32, ptr @ruu_call_depth
  %t3057 = sub i32 %t3056, 1
  store i32 %t3057, ptr @ruu_call_depth
  ret i64 %t3055
}
define i64 @ruuf_gfx_fb$3a$3aadd_button(ptr %p_ui, i64 %p_x, i64 %p_y, i64 %p_w, i64 %p_h, ptr %p_text, i64 %p_color) {
entry:
  %t3067 = alloca ptr
  %t3068 = alloca i64
  %t3069 = alloca i64
  %t3070 = alloca i64
  %t3071 = alloca i64
  %t3072 = alloca ptr
  %t3073 = alloca i64
  %t3058 = load i32, ptr @ruu_call_depth
  %t3060 = icmp sge i32 %t3058, 10000
  %t3061 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3062 = load ptr, ptr @ruu_stack_limit
  %t3063 = icmp ne ptr %t3062, null
  %t3064 = icmp ult ptr %t3061, %t3062
  %t3065 = and i1 %t3063, %t3064
  %t3066 = or i1 %t3060, %t3065
  br i1 %t3066, label %stk.trap656, label %stk.ok657
stk.trap656:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 537, i32 1)
  unreachable
stk.ok657:
  %t3059 = add i32 %t3058, 1
  store i32 %t3059, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3067
  store i64 %p_x, ptr %t3068
  store i64 %p_y, ptr %t3069
  store i64 %p_w, ptr %t3070
  store i64 %p_h, ptr %t3071
  store ptr %p_text, ptr %t3072
  store i64 %p_color, ptr %t3073
  %t3074 = load ptr, ptr %t3067
  %t3075 = load ptr, ptr %t3074
  %t3076 = getelementptr i8, ptr %t3075, i64 8
  %t3077 = load ptr, ptr %t3076
  %t3078 = call ptr @ruu_rt_alloc(i64 56)
  %t3079 = load i64, ptr %t3068
  %t3080 = getelementptr i8, ptr %t3078, i64 0
  store i64 %t3079, ptr %t3080
  %t3081 = load i64, ptr %t3069
  %t3082 = getelementptr i8, ptr %t3078, i64 8
  store i64 %t3081, ptr %t3082
  %t3083 = load i64, ptr %t3070
  %t3084 = getelementptr i8, ptr %t3078, i64 16
  store i64 %t3083, ptr %t3084
  %t3085 = load i64, ptr %t3071
  %t3086 = getelementptr i8, ptr %t3078, i64 24
  store i64 %t3085, ptr %t3086
  %t3087 = load ptr, ptr %t3072
  %t3088 = getelementptr i8, ptr %t3078, i64 32
  store ptr %t3087, ptr %t3088
  %t3089 = load i64, ptr %t3073
  %t3090 = getelementptr i8, ptr %t3078, i64 40
  store i64 %t3089, ptr %t3090
  %t3091 = getelementptr i8, ptr %t3078, i64 48
  store i1 0, ptr %t3091
  %t3092 = call ptr @ruuh_ownclone_struct$3agfx_fb$3a$3aButton(ptr %t3078)
  %t3115 = call ptr @ruu_rt_vec_push_slot(ptr %t3077)
  store ptr %t3092, ptr %t3115
  %t3116 = load ptr, ptr %t3067
  %t3117 = load ptr, ptr %t3116
  %t3118 = getelementptr i8, ptr %t3117, i64 8
  %t3119 = load ptr, ptr %t3118
  %t3120 = getelementptr i8, ptr %t3119, i64 0
  %t3121 = load i64, ptr %t3120
  %t3122 = icmp ugt i64 %t3121, 2147483647
  br i1 %t3122, label %cast.slow658, label %cast.fast659
cast.slow658:
  %t3123 = call i64 @ruu_rt_cast(i64 %t3121, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 539, i32 28)
  br label %cast.end660
cast.fast659:
  br label %cast.end660
cast.end660:
  %t3124 = phi i64 [ %t3123, %cast.slow658 ], [ %t3121, %cast.fast659 ]
  %t3125 = sext i64 %t3124 to i128
  %t3126 = sext i64 1 to i128
  %t3127 = sub i128 %t3125, %t3126
  %t3128 = icmp slt i128 %t3127, -2147483648
  %t3129 = icmp sgt i128 %t3127, 2147483647
  %t3130 = or i1 %t3128, %t3129
  br i1 %t3130, label %int.slow661, label %int.fast662
int.slow661:
  %t3131 = call i64 @ruu_rt_intop(i32 1, i64 %t3124, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 539, i32 38)
  br label %int.end663
int.fast662:
  %t3132 = trunc i128 %t3127 to i64
  br label %int.end663
int.end663:
  %t3133 = phi i64 [ %t3131, %int.slow661 ], [ %t3132, %int.fast662 ]
  %t3134 = load i32, ptr @ruu_call_depth
  %t3135 = sub i32 %t3134, 1
  store i32 %t3135, ptr @ruu_call_depth
  ret i64 %t3133
}
define void @ruuf_gfx_fb$3a$3aset_label(ptr %p_ui, i64 %p_id, ptr %p_text) {
entry:
  %t3145 = alloca ptr
  %t3146 = alloca i64
  %t3147 = alloca ptr
  %t3177 = alloca ptr
  %t3136 = load i32, ptr @ruu_call_depth
  %t3138 = icmp sge i32 %t3136, 10000
  %t3139 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3140 = load ptr, ptr @ruu_stack_limit
  %t3141 = icmp ne ptr %t3140, null
  %t3142 = icmp ult ptr %t3139, %t3140
  %t3143 = and i1 %t3141, %t3142
  %t3144 = or i1 %t3138, %t3143
  br i1 %t3144, label %stk.trap664, label %stk.ok665
stk.trap664:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 542, i32 1)
  unreachable
stk.ok665:
  %t3137 = add i32 %t3136, 1
  store i32 %t3137, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3145
  store i64 %p_id, ptr %t3146
  store ptr %p_text, ptr %t3147
  %t3148 = load ptr, ptr %t3145
  %t3149 = load ptr, ptr %t3148
  %t3150 = getelementptr i8, ptr %t3149, i64 0
  %t3151 = load ptr, ptr %t3150
  %t3152 = load i64, ptr %t3146
  %t3153 = getelementptr i8, ptr %t3151, i64 0
  %t3154 = load i64, ptr %t3153
  %t3155 = icmp ult i64 %t3152, %t3154
  br i1 %t3155, label %idx.ok667, label %idx.trap666
idx.trap666:
  call i64 @ruu_rt_check_index(i64 %t3152, i64 %t3154, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 543, i32 20)
  br label %idx.ok667
idx.ok667:
  %t3156 = getelementptr i8, ptr %t3151, i64 16
  %t3157 = load ptr, ptr %t3156
  %t3158 = mul i64 %t3152, 8
  %t3159 = getelementptr i8, ptr %t3157, i64 %t3158
  %t3160 = load ptr, ptr %t3159
  %t3161 = call ptr @ruuh_dclone_struct$3agfx_fb$3a$3aLabel(ptr %t3160)
  store ptr %t3161, ptr %t3177
  %t3178 = load ptr, ptr %t3147
  %t3179 = load ptr, ptr %t3177
  %t3180 = getelementptr i8, ptr %t3179, i64 16
  store ptr %t3178, ptr %t3180
  %t3181 = load ptr, ptr %t3177
  %t3182 = load ptr, ptr %t3145
  %t3183 = load ptr, ptr %t3182
  %t3184 = getelementptr i8, ptr %t3183, i64 0
  %t3185 = load ptr, ptr %t3184
  %t3186 = load i64, ptr %t3146
  %t3187 = getelementptr i8, ptr %t3185, i64 0
  %t3188 = load i64, ptr %t3187
  %t3189 = icmp ult i64 %t3186, %t3188
  br i1 %t3189, label %idx.ok669, label %idx.trap668
idx.trap668:
  call i64 @ruu_rt_check_index(i64 %t3186, i64 %t3188, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 545, i32 12)
  br label %idx.ok669
idx.ok669:
  %t3190 = getelementptr i8, ptr %t3185, i64 16
  %t3191 = load ptr, ptr %t3190
  %t3192 = mul i64 %t3186, 8
  %t3193 = getelementptr i8, ptr %t3191, i64 %t3192
  store ptr %t3181, ptr %t3193
  %t3194 = load i32, ptr @ruu_call_depth
  %t3195 = sub i32 %t3194, 1
  store i32 %t3195, ptr @ruu_call_depth
  ret void
}
define i1 @ruuf_gfx_fb$3a$3ahit(ptr %p_b, i64 %p_x, i64 %p_y) {
entry:
  %t3205 = alloca ptr
  %t3206 = alloca i64
  %t3207 = alloca i64
  %t3196 = load i32, ptr @ruu_call_depth
  %t3198 = icmp sge i32 %t3196, 10000
  %t3199 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3200 = load ptr, ptr @ruu_stack_limit
  %t3201 = icmp ne ptr %t3200, null
  %t3202 = icmp ult ptr %t3199, %t3200
  %t3203 = and i1 %t3201, %t3202
  %t3204 = or i1 %t3198, %t3203
  br i1 %t3204, label %stk.trap670, label %stk.ok671
stk.trap670:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 549, i32 1)
  unreachable
stk.ok671:
  %t3197 = add i32 %t3196, 1
  store i32 %t3197, ptr @ruu_call_depth
  store ptr %p_b, ptr %t3205
  store i64 %p_x, ptr %t3206
  store i64 %p_y, ptr %t3207
  %t3208 = load i64, ptr %t3206
  %t3209 = load ptr, ptr %t3205
  %t3210 = load ptr, ptr %t3209
  %t3211 = getelementptr i8, ptr %t3210, i64 0
  %t3212 = load i64, ptr %t3211
  %t3213 = icmp sge i64 %t3208, %t3212
  br i1 %t3213, label %logic.rhs672, label %logic.end673
logic.rhs672:
  %t3214 = load i64, ptr %t3207
  %t3215 = load ptr, ptr %t3205
  %t3216 = load ptr, ptr %t3215
  %t3217 = getelementptr i8, ptr %t3216, i64 8
  %t3218 = load i64, ptr %t3217
  %t3219 = icmp sge i64 %t3214, %t3218
  br label %logic.end673
logic.end673:
  %t3220 = phi i1 [ 0, %stk.ok671 ], [ %t3219, %logic.rhs672 ]
  br i1 %t3220, label %logic.rhs674, label %logic.end675
logic.rhs674:
  %t3221 = load i64, ptr %t3206
  %t3222 = load ptr, ptr %t3205
  %t3223 = load ptr, ptr %t3222
  %t3224 = getelementptr i8, ptr %t3223, i64 0
  %t3225 = load i64, ptr %t3224
  %t3226 = load ptr, ptr %t3205
  %t3227 = load ptr, ptr %t3226
  %t3228 = getelementptr i8, ptr %t3227, i64 16
  %t3229 = load i64, ptr %t3228
  %t3230 = sext i64 %t3225 to i128
  %t3231 = sext i64 %t3229 to i128
  %t3232 = add i128 %t3230, %t3231
  %t3233 = icmp slt i128 %t3232, -2147483648
  %t3234 = icmp sgt i128 %t3232, 2147483647
  %t3235 = or i1 %t3233, %t3234
  br i1 %t3235, label %int.slow676, label %int.fast677
int.slow676:
  %t3236 = call i64 @ruu_rt_intop(i32 0, i64 %t3225, i64 %t3229, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 550, i32 42)
  br label %int.end678
int.fast677:
  %t3237 = trunc i128 %t3232 to i64
  br label %int.end678
int.end678:
  %t3238 = phi i64 [ %t3236, %int.slow676 ], [ %t3237, %int.fast677 ]
  %t3239 = icmp slt i64 %t3221, %t3238
  br label %logic.end675
logic.end675:
  %t3240 = phi i1 [ 0, %logic.end673 ], [ %t3239, %int.end678 ]
  br i1 %t3240, label %logic.rhs679, label %logic.end680
logic.rhs679:
  %t3241 = load i64, ptr %t3207
  %t3242 = load ptr, ptr %t3205
  %t3243 = load ptr, ptr %t3242
  %t3244 = getelementptr i8, ptr %t3243, i64 8
  %t3245 = load i64, ptr %t3244
  %t3246 = load ptr, ptr %t3205
  %t3247 = load ptr, ptr %t3246
  %t3248 = getelementptr i8, ptr %t3247, i64 24
  %t3249 = load i64, ptr %t3248
  %t3250 = sext i64 %t3245 to i128
  %t3251 = sext i64 %t3249 to i128
  %t3252 = add i128 %t3250, %t3251
  %t3253 = icmp slt i128 %t3252, -2147483648
  %t3254 = icmp sgt i128 %t3252, 2147483647
  %t3255 = or i1 %t3253, %t3254
  br i1 %t3255, label %int.slow681, label %int.fast682
int.slow681:
  %t3256 = call i64 @ruu_rt_intop(i32 0, i64 %t3245, i64 %t3249, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 550, i32 59)
  br label %int.end683
int.fast682:
  %t3257 = trunc i128 %t3252 to i64
  br label %int.end683
int.end683:
  %t3258 = phi i64 [ %t3256, %int.slow681 ], [ %t3257, %int.fast682 ]
  %t3259 = icmp slt i64 %t3241, %t3258
  br label %logic.end680
logic.end680:
  %t3260 = phi i1 [ 0, %logic.end675 ], [ %t3259, %int.end683 ]
  %t3261 = load i32, ptr @ruu_call_depth
  %t3262 = sub i32 %t3261, 1
  store i32 %t3262, ptr @ruu_call_depth
  ret i1 %t3260
}
define i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %p_ui, i64 %p_x, i64 %p_y) {
entry:
  %t3272 = alloca ptr
  %t3273 = alloca i64
  %t3274 = alloca i64
  %t3293 = alloca i64
  %t3263 = load i32, ptr @ruu_call_depth
  %t3265 = icmp sge i32 %t3263, 10000
  %t3266 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3267 = load ptr, ptr @ruu_stack_limit
  %t3268 = icmp ne ptr %t3267, null
  %t3269 = icmp ult ptr %t3266, %t3267
  %t3270 = and i1 %t3268, %t3269
  %t3271 = or i1 %t3265, %t3270
  br i1 %t3271, label %stk.trap684, label %stk.ok685
stk.trap684:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 554, i32 1)
  unreachable
stk.ok685:
  %t3264 = add i32 %t3263, 1
  store i32 %t3264, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3272
  store i64 %p_x, ptr %t3273
  store i64 %p_y, ptr %t3274
  %t3275 = load ptr, ptr %t3272
  %t3276 = load ptr, ptr %t3275
  %t3277 = getelementptr i8, ptr %t3276, i64 8
  %t3278 = load ptr, ptr %t3277
  %t3279 = getelementptr i8, ptr %t3278, i64 0
  %t3280 = load i64, ptr %t3279
  %t3281 = icmp ugt i64 %t3280, 2147483647
  br i1 %t3281, label %cast.slow686, label %cast.fast687
cast.slow686:
  %t3282 = call i64 @ruu_rt_cast(i64 %t3280, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 555, i32 29)
  br label %cast.end688
cast.fast687:
  br label %cast.end688
cast.end688:
  %t3283 = phi i64 [ %t3282, %cast.slow686 ], [ %t3280, %cast.fast687 ]
  %t3284 = sext i64 %t3283 to i128
  %t3285 = sext i64 1 to i128
  %t3286 = sub i128 %t3284, %t3285
  %t3287 = icmp slt i128 %t3286, -2147483648
  %t3288 = icmp sgt i128 %t3286, 2147483647
  %t3289 = or i1 %t3287, %t3288
  br i1 %t3289, label %int.slow689, label %int.fast690
int.slow689:
  %t3290 = call i64 @ruu_rt_intop(i32 1, i64 %t3283, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 555, i32 39)
  br label %int.end691
int.fast690:
  %t3291 = trunc i128 %t3286 to i64
  br label %int.end691
int.end691:
  %t3292 = phi i64 [ %t3290, %int.slow689 ], [ %t3291, %int.fast690 ]
  store i64 %t3292, ptr %t3293
  br label %while.cond692
while.cond692:
  %t3294 = load i64, ptr %t3293
  %t3295 = icmp sge i64 %t3294, 0
  br i1 %t3295, label %while.body693, label %while.end694
while.body693:
  %t3296 = load ptr, ptr %t3272
  %t3297 = load ptr, ptr %t3296
  %t3298 = getelementptr i8, ptr %t3297, i64 8
  %t3299 = load ptr, ptr %t3298
  %t3300 = load i64, ptr %t3293
  %t3301 = getelementptr i8, ptr %t3299, i64 0
  %t3302 = load i64, ptr %t3301
  %t3303 = icmp ult i64 %t3300, %t3302
  br i1 %t3303, label %idx.ok696, label %idx.trap695
idx.trap695:
  call i64 @ruu_rt_check_index(i64 %t3300, i64 %t3302, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 557, i32 23)
  br label %idx.ok696
idx.ok696:
  %t3304 = getelementptr i8, ptr %t3299, i64 16
  %t3305 = load ptr, ptr %t3304
  %t3306 = mul i64 %t3300, 8
  %t3307 = getelementptr i8, ptr %t3305, i64 %t3306
  %t3308 = load i64, ptr %t3273
  %t3309 = load i64, ptr %t3274
  %t3310 = call i1 @ruuf_gfx_fb$3a$3ahit(ptr %t3307, i64 %t3308, i64 %t3309)
  br i1 %t3310, label %if.then697, label %if.end698
if.then697:
  %t3311 = load i64, ptr %t3293
  %t3312 = load i32, ptr @ruu_call_depth
  %t3313 = sub i32 %t3312, 1
  store i32 %t3313, ptr @ruu_call_depth
  ret i64 %t3311
if.end698:
  %t3314 = load i64, ptr %t3293
  %t3315 = sext i64 %t3314 to i128
  %t3316 = sext i64 1 to i128
  %t3317 = sub i128 %t3315, %t3316
  %t3318 = icmp slt i128 %t3317, -2147483648
  %t3319 = icmp sgt i128 %t3317, 2147483647
  %t3320 = or i1 %t3318, %t3319
  br i1 %t3320, label %int.slow699, label %int.fast700
int.slow699:
  %t3321 = call i64 @ruu_rt_intop(i32 1, i64 %t3314, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 558, i32 7)
  br label %int.end701
int.fast700:
  %t3322 = trunc i128 %t3317 to i64
  br label %int.end701
int.end701:
  %t3323 = phi i64 [ %t3321, %int.slow699 ], [ %t3322, %int.fast700 ]
  store i64 %t3323, ptr %t3293
  br label %while.cond692
while.end694:
  %t3324 = load i32, ptr @ruu_call_depth
  %t3325 = sub i32 %t3324, 1
  store i32 %t3325, ptr @ruu_call_depth
  ret i64 -1
}
define void @ruuf_gfx_fb$3a$3aset_down(ptr %p_ui, i64 %p_id, i1 %p_down) {
entry:
  %t3335 = alloca ptr
  %t3336 = alloca i64
  %t3337 = alloca i1
  %t3377 = alloca ptr
  %t3326 = load i32, ptr @ruu_call_depth
  %t3328 = icmp sge i32 %t3326, 10000
  %t3329 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3330 = load ptr, ptr @ruu_stack_limit
  %t3331 = icmp ne ptr %t3330, null
  %t3332 = icmp ult ptr %t3329, %t3330
  %t3333 = and i1 %t3331, %t3332
  %t3334 = or i1 %t3328, %t3333
  br i1 %t3334, label %stk.trap702, label %stk.ok703
stk.trap702:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 563, i32 1)
  unreachable
stk.ok703:
  %t3327 = add i32 %t3326, 1
  store i32 %t3327, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3335
  store i64 %p_id, ptr %t3336
  store i1 %p_down, ptr %t3337
  %t3338 = load i64, ptr %t3336
  %t3339 = icmp slt i64 %t3338, 0
  br i1 %t3339, label %if.then704, label %if.end705
if.then704:
  %t3340 = load i32, ptr @ruu_call_depth
  %t3341 = sub i32 %t3340, 1
  store i32 %t3341, ptr @ruu_call_depth
  ret void
if.end705:
  %t3342 = load ptr, ptr %t3335
  %t3343 = load ptr, ptr %t3342
  %t3344 = getelementptr i8, ptr %t3343, i64 8
  %t3345 = load ptr, ptr %t3344
  %t3346 = load i64, ptr %t3336
  %t3347 = getelementptr i8, ptr %t3345, i64 0
  %t3348 = load i64, ptr %t3347
  %t3349 = icmp ult i64 %t3346, %t3348
  br i1 %t3349, label %idx.ok707, label %idx.trap706
idx.trap706:
  call i64 @ruu_rt_check_index(i64 %t3346, i64 %t3348, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 565, i32 21)
  br label %idx.ok707
idx.ok707:
  %t3350 = getelementptr i8, ptr %t3345, i64 16
  %t3351 = load ptr, ptr %t3350
  %t3352 = mul i64 %t3346, 8
  %t3353 = getelementptr i8, ptr %t3351, i64 %t3352
  %t3354 = load ptr, ptr %t3353
  %t3355 = call ptr @ruuh_dclone_struct$3agfx_fb$3a$3aButton(ptr %t3354)
  store ptr %t3355, ptr %t3377
  %t3378 = load i1, ptr %t3337
  %t3379 = load ptr, ptr %t3377
  %t3380 = getelementptr i8, ptr %t3379, i64 48
  store i1 %t3378, ptr %t3380
  %t3381 = load ptr, ptr %t3377
  %t3382 = load ptr, ptr %t3335
  %t3383 = load ptr, ptr %t3382
  %t3384 = getelementptr i8, ptr %t3383, i64 8
  %t3385 = load ptr, ptr %t3384
  %t3386 = load i64, ptr %t3336
  %t3387 = getelementptr i8, ptr %t3385, i64 0
  %t3388 = load i64, ptr %t3387
  %t3389 = icmp ult i64 %t3386, %t3388
  br i1 %t3389, label %idx.ok709, label %idx.trap708
idx.trap708:
  call i64 @ruu_rt_check_index(i64 %t3386, i64 %t3388, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 567, i32 13)
  br label %idx.ok709
idx.ok709:
  %t3390 = getelementptr i8, ptr %t3385, i64 16
  %t3391 = load ptr, ptr %t3390
  %t3392 = mul i64 %t3386, 8
  %t3393 = getelementptr i8, ptr %t3391, i64 %t3392
  store ptr %t3381, ptr %t3393
  %t3394 = load i32, ptr @ruu_call_depth
  %t3395 = sub i32 %t3394, 1
  store i32 %t3395, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3apointer_down(ptr %p_ui, i64 %p_x, i64 %p_y) {
entry:
  %t3405 = alloca ptr
  %t3406 = alloca i64
  %t3407 = alloca i64
  %t3396 = load i32, ptr @ruu_call_depth
  %t3398 = icmp sge i32 %t3396, 10000
  %t3399 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3400 = load ptr, ptr @ruu_stack_limit
  %t3401 = icmp ne ptr %t3400, null
  %t3402 = icmp ult ptr %t3399, %t3400
  %t3403 = and i1 %t3401, %t3402
  %t3404 = or i1 %t3398, %t3403
  br i1 %t3404, label %stk.trap710, label %stk.ok711
stk.trap710:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 571, i32 1)
  unreachable
stk.ok711:
  %t3397 = add i32 %t3396, 1
  store i32 %t3397, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3405
  store i64 %p_x, ptr %t3406
  store i64 %p_y, ptr %t3407
  %t3408 = load ptr, ptr %t3405
  %t3409 = load ptr, ptr %t3405
  %t3410 = load ptr, ptr %t3409
  %t3411 = getelementptr i8, ptr %t3410, i64 16
  %t3412 = load i64, ptr %t3411
  call void @ruuf_gfx_fb$3a$3aset_down(ptr %t3408, i64 %t3412, i1 0)
  %t3413 = load ptr, ptr %t3405
  %t3414 = load i64, ptr %t3406
  %t3415 = load i64, ptr %t3407
  %t3416 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t3413, i64 %t3414, i64 %t3415)
  %t3417 = load ptr, ptr %t3405
  %t3418 = load ptr, ptr %t3417
  %t3419 = getelementptr i8, ptr %t3418, i64 16
  store i64 %t3416, ptr %t3419
  %t3420 = load ptr, ptr %t3405
  %t3421 = load ptr, ptr %t3420
  %t3422 = getelementptr i8, ptr %t3421, i64 24
  store i64 -1, ptr %t3422
  %t3423 = load ptr, ptr %t3405
  %t3424 = load ptr, ptr %t3405
  %t3425 = load ptr, ptr %t3424
  %t3426 = getelementptr i8, ptr %t3425, i64 16
  %t3427 = load i64, ptr %t3426
  call void @ruuf_gfx_fb$3a$3aset_down(ptr %t3423, i64 %t3427, i1 1)
  %t3428 = load i32, ptr @ruu_call_depth
  %t3429 = sub i32 %t3428, 1
  store i32 %t3429, ptr @ruu_call_depth
  ret void
}
define void @ruuf_gfx_fb$3a$3apointer_move(ptr %p_ui, i64 %p_x, i64 %p_y) {
entry:
  %t3439 = alloca ptr
  %t3440 = alloca i64
  %t3441 = alloca i64
  %t3458 = alloca i1
  %t3430 = load i32, ptr @ruu_call_depth
  %t3432 = icmp sge i32 %t3430, 10000
  %t3433 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3434 = load ptr, ptr @ruu_stack_limit
  %t3435 = icmp ne ptr %t3434, null
  %t3436 = icmp ult ptr %t3433, %t3434
  %t3437 = and i1 %t3435, %t3436
  %t3438 = or i1 %t3432, %t3437
  br i1 %t3438, label %stk.trap712, label %stk.ok713
stk.trap712:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 580, i32 1)
  unreachable
stk.ok713:
  %t3431 = add i32 %t3430, 1
  store i32 %t3431, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3439
  store i64 %p_x, ptr %t3440
  store i64 %p_y, ptr %t3441
  %t3442 = load ptr, ptr %t3439
  %t3443 = load ptr, ptr %t3442
  %t3444 = getelementptr i8, ptr %t3443, i64 16
  %t3445 = load i64, ptr %t3444
  %t3446 = icmp slt i64 %t3445, 0
  br i1 %t3446, label %if.then714, label %if.end715
if.then714:
  %t3447 = load i32, ptr @ruu_call_depth
  %t3448 = sub i32 %t3447, 1
  store i32 %t3448, ptr @ruu_call_depth
  ret void
if.end715:
  %t3449 = load ptr, ptr %t3439
  %t3450 = load i64, ptr %t3440
  %t3451 = load i64, ptr %t3441
  %t3452 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t3449, i64 %t3450, i64 %t3451)
  %t3453 = load ptr, ptr %t3439
  %t3454 = load ptr, ptr %t3453
  %t3455 = getelementptr i8, ptr %t3454, i64 16
  %t3456 = load i64, ptr %t3455
  %t3457 = icmp eq i64 %t3452, %t3456
  store i1 %t3457, ptr %t3458
  %t3459 = load ptr, ptr %t3439
  %t3460 = load ptr, ptr %t3439
  %t3461 = load ptr, ptr %t3460
  %t3462 = getelementptr i8, ptr %t3461, i64 16
  %t3463 = load i64, ptr %t3462
  %t3464 = load i1, ptr %t3458
  call void @ruuf_gfx_fb$3a$3aset_down(ptr %t3459, i64 %t3463, i1 %t3464)
  %t3465 = load i32, ptr @ruu_call_depth
  %t3466 = sub i32 %t3465, 1
  store i32 %t3466, ptr @ruu_call_depth
  ret void
}
define i64 @ruuf_gfx_fb$3a$3apointer_up(ptr %p_ui, i64 %p_x, i64 %p_y) {
entry:
  %t3476 = alloca ptr
  %t3477 = alloca i64
  %t3478 = alloca i64
  %t3483 = alloca i64
  %t3467 = load i32, ptr @ruu_call_depth
  %t3469 = icmp sge i32 %t3467, 10000
  %t3470 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3471 = load ptr, ptr @ruu_stack_limit
  %t3472 = icmp ne ptr %t3471, null
  %t3473 = icmp ult ptr %t3470, %t3471
  %t3474 = and i1 %t3472, %t3473
  %t3475 = or i1 %t3469, %t3474
  br i1 %t3475, label %stk.trap716, label %stk.ok717
stk.trap716:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 588, i32 1)
  unreachable
stk.ok717:
  %t3468 = add i32 %t3467, 1
  store i32 %t3468, ptr @ruu_call_depth
  store ptr %p_ui, ptr %t3476
  store i64 %p_x, ptr %t3477
  store i64 %p_y, ptr %t3478
  %t3479 = load ptr, ptr %t3476
  %t3480 = load ptr, ptr %t3479
  %t3481 = getelementptr i8, ptr %t3480, i64 16
  %t3482 = load i64, ptr %t3481
  store i64 %t3482, ptr %t3483
  %t3484 = load ptr, ptr %t3476
  %t3485 = load i64, ptr %t3483
  call void @ruuf_gfx_fb$3a$3aset_down(ptr %t3484, i64 %t3485, i1 0)
  %t3486 = load ptr, ptr %t3476
  %t3487 = load ptr, ptr %t3486
  %t3488 = getelementptr i8, ptr %t3487, i64 16
  store i64 -1, ptr %t3488
  %t3489 = load i64, ptr %t3483
  %t3490 = icmp sge i64 %t3489, 0
  br i1 %t3490, label %logic.rhs718, label %logic.end719
logic.rhs718:
  %t3491 = load ptr, ptr %t3476
  %t3492 = load i64, ptr %t3477
  %t3493 = load i64, ptr %t3478
  %t3494 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t3491, i64 %t3492, i64 %t3493)
  %t3495 = load i64, ptr %t3483
  %t3496 = icmp eq i64 %t3494, %t3495
  br label %logic.end719
logic.end719:
  %t3497 = phi i1 [ 0, %stk.ok717 ], [ %t3496, %logic.rhs718 ]
  br i1 %t3497, label %if.then720, label %if.end721
if.then720:
  %t3498 = load i64, ptr %t3483
  %t3499 = load ptr, ptr %t3476
  %t3500 = load ptr, ptr %t3499
  %t3501 = getelementptr i8, ptr %t3500, i64 24
  store i64 %t3498, ptr %t3501
  %t3502 = load i64, ptr %t3483
  %t3503 = load i32, ptr @ruu_call_depth
  %t3504 = sub i32 %t3503, 1
  store i32 %t3504, ptr @ruu_call_depth
  ret i64 %t3502
if.end721:
  %t3505 = load ptr, ptr %t3476
  %t3506 = load ptr, ptr %t3505
  %t3507 = getelementptr i8, ptr %t3506, i64 24
  store i64 -1, ptr %t3507
  %t3508 = load i32, ptr @ruu_call_depth
  %t3509 = sub i32 %t3508, 1
  store i32 %t3509, ptr @ruu_call_depth
  ret i64 -1
}
define i64 @ruuf_gfx_fb$3a$3ashade(i64 %p_c, i1 %p_down) {
entry:
  %t3519 = alloca i64
  %t3520 = alloca i1
  %t3510 = load i32, ptr @ruu_call_depth
  %t3512 = icmp sge i32 %t3510, 10000
  %t3513 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3514 = load ptr, ptr @ruu_stack_limit
  %t3515 = icmp ne ptr %t3514, null
  %t3516 = icmp ult ptr %t3513, %t3514
  %t3517 = and i1 %t3515, %t3516
  %t3518 = or i1 %t3512, %t3517
  br i1 %t3518, label %stk.trap722, label %stk.ok723
stk.trap722:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 600, i32 1)
  unreachable
stk.ok723:
  %t3511 = add i32 %t3510, 1
  store i32 %t3511, ptr @ruu_call_depth
  store i64 %p_c, ptr %t3519
  store i1 %p_down, ptr %t3520
  %t3521 = load i1, ptr %t3520
  %t3522 = xor i1 %t3521, 1
  br i1 %t3522, label %if.then724, label %if.end725
if.then724:
  %t3523 = load i64, ptr %t3519
  %t3524 = load i32, ptr @ruu_call_depth
  %t3525 = sub i32 %t3524, 1
  store i32 %t3525, ptr @ruu_call_depth
  ret i64 %t3523
if.end725:
  %t3526 = load i64, ptr %t3519
  %t3527 = call i64 @ruuf_gfx_fb$3a$3ared(i64 %t3526)
  %t3528 = zext i64 %t3527 to i128
  %t3529 = zext i64 3 to i128
  %t3530 = mul i128 %t3528, %t3529
  %t3531 = icmp ult i128 %t3530, 0
  %t3532 = icmp ugt i128 %t3530, 4294967295
  %t3533 = or i1 %t3531, %t3532
  br i1 %t3533, label %int.slow726, label %int.fast727
int.slow726:
  %t3534 = call i64 @ruu_rt_intop(i32 2, i64 %t3527, i64 3, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 21)
  br label %int.end728
int.fast727:
  %t3535 = trunc i128 %t3530 to i64
  br label %int.end728
int.end728:
  %t3536 = phi i64 [ %t3534, %int.slow726 ], [ %t3535, %int.fast727 ]
  %t3538 = icmp eq i64 4, 0
  %t3537 = or i1 %t3538, false
  br i1 %t3537, label %div.slow729, label %div.fast730
div.slow729:
  %t3539 = call i64 @ruu_rt_intop(i32 3, i64 %t3536, i64 4, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 25)
  br label %div.end731
div.fast730:
  %t3540 = udiv i64 %t3536, 4
  br label %div.end731
div.end731:
  %t3541 = phi i64 [ %t3539, %div.slow729 ], [ %t3540, %div.fast730 ]
  %t3542 = load i64, ptr %t3519
  %t3543 = call i64 @ruuf_gfx_fb$3a$3agreen(i64 %t3542)
  %t3544 = zext i64 %t3543 to i128
  %t3545 = zext i64 3 to i128
  %t3546 = mul i128 %t3544, %t3545
  %t3547 = icmp ult i128 %t3546, 0
  %t3548 = icmp ugt i128 %t3546, 4294967295
  %t3549 = or i1 %t3547, %t3548
  br i1 %t3549, label %int.slow732, label %int.fast733
int.slow732:
  %t3550 = call i64 @ruu_rt_intop(i32 2, i64 %t3543, i64 3, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 39)
  br label %int.end734
int.fast733:
  %t3551 = trunc i128 %t3546 to i64
  br label %int.end734
int.end734:
  %t3552 = phi i64 [ %t3550, %int.slow732 ], [ %t3551, %int.fast733 ]
  %t3554 = icmp eq i64 4, 0
  %t3553 = or i1 %t3554, false
  br i1 %t3553, label %div.slow735, label %div.fast736
div.slow735:
  %t3555 = call i64 @ruu_rt_intop(i32 3, i64 %t3552, i64 4, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 43)
  br label %div.end737
div.fast736:
  %t3556 = udiv i64 %t3552, 4
  br label %div.end737
div.end737:
  %t3557 = phi i64 [ %t3555, %div.slow735 ], [ %t3556, %div.fast736 ]
  %t3558 = load i64, ptr %t3519
  %t3559 = call i64 @ruuf_gfx_fb$3a$3ablue(i64 %t3558)
  %t3560 = zext i64 %t3559 to i128
  %t3561 = zext i64 3 to i128
  %t3562 = mul i128 %t3560, %t3561
  %t3563 = icmp ult i128 %t3562, 0
  %t3564 = icmp ugt i128 %t3562, 4294967295
  %t3565 = or i1 %t3563, %t3564
  br i1 %t3565, label %int.slow738, label %int.fast739
int.slow738:
  %t3566 = call i64 @ruu_rt_intop(i32 2, i64 %t3559, i64 3, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 56)
  br label %int.end740
int.fast739:
  %t3567 = trunc i128 %t3562 to i64
  br label %int.end740
int.end740:
  %t3568 = phi i64 [ %t3566, %int.slow738 ], [ %t3567, %int.fast739 ]
  %t3570 = icmp eq i64 4, 0
  %t3569 = or i1 %t3570, false
  br i1 %t3569, label %div.slow741, label %div.fast742
div.slow741:
  %t3571 = call i64 @ruu_rt_intop(i32 3, i64 %t3568, i64 4, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 602, i32 60)
  br label %div.end743
div.fast742:
  %t3572 = udiv i64 %t3568, 4
  br label %div.end743
div.end743:
  %t3573 = phi i64 [ %t3571, %div.slow741 ], [ %t3572, %div.fast742 ]
  %t3574 = call i64 @ruuf_gfx_fb$3a$3argb(i64 %t3541, i64 %t3557, i64 %t3573)
  %t3575 = load i32, ptr @ruu_call_depth
  %t3576 = sub i32 %t3575, 1
  store i32 %t3576, ptr @ruu_call_depth
  ret i64 %t3574
}
define void @ruuf_gfx_fb$3a$3adraw_ui(ptr %p_c, ptr %p_ui) {
entry:
  %t3586 = alloca ptr
  %t3587 = alloca ptr
  %t3593 = alloca i64
  %t3614 = alloca ptr
  %t3646 = alloca i64
  %t3667 = alloca ptr
  %t3673 = alloca i64
  %t3577 = load i32, ptr @ruu_call_depth
  %t3579 = icmp sge i32 %t3577, 10000
  %t3580 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3581 = load ptr, ptr @ruu_stack_limit
  %t3582 = icmp ne ptr %t3581, null
  %t3583 = icmp ult ptr %t3580, %t3581
  %t3584 = and i1 %t3582, %t3583
  %t3585 = or i1 %t3579, %t3584
  br i1 %t3585, label %stk.trap744, label %stk.ok745
stk.trap744:
  call void @ruu_rt_stack_trap(ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 606, i32 1)
  unreachable
stk.ok745:
  %t3578 = add i32 %t3577, 1
  store i32 %t3578, ptr @ruu_call_depth
  store ptr %p_c, ptr %t3586
  store ptr %p_ui, ptr %t3587
  %t3588 = load ptr, ptr %t3586
  %t3589 = load ptr, ptr %t3587
  %t3590 = load ptr, ptr %t3589
  %t3591 = getelementptr i8, ptr %t3590, i64 32
  %t3592 = load i64, ptr %t3591
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t3588, i64 %t3592)
  store i64 0, ptr %t3593
  br label %while.cond746
while.cond746:
  %t3594 = load i64, ptr %t3593
  %t3595 = load ptr, ptr %t3587
  %t3596 = load ptr, ptr %t3595
  %t3597 = getelementptr i8, ptr %t3596, i64 0
  %t3598 = load ptr, ptr %t3597
  %t3599 = getelementptr i8, ptr %t3598, i64 0
  %t3600 = load i64, ptr %t3599
  %t3601 = icmp ult i64 %t3594, %t3600
  br i1 %t3601, label %while.body747, label %while.end748
while.body747:
  %t3602 = load ptr, ptr %t3587
  %t3603 = load ptr, ptr %t3602
  %t3604 = getelementptr i8, ptr %t3603, i64 0
  %t3605 = load ptr, ptr %t3604
  %t3606 = load i64, ptr %t3593
  %t3607 = getelementptr i8, ptr %t3605, i64 0
  %t3608 = load i64, ptr %t3607
  %t3609 = icmp ult i64 %t3606, %t3608
  br i1 %t3609, label %idx.ok750, label %idx.trap749
idx.trap749:
  call i64 @ruu_rt_check_index(i64 %t3606, i64 %t3608, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 610, i32 23)
  br label %idx.ok750
idx.ok750:
  %t3610 = getelementptr i8, ptr %t3605, i64 16
  %t3611 = load ptr, ptr %t3610
  %t3612 = mul i64 %t3606, 8
  %t3613 = getelementptr i8, ptr %t3611, i64 %t3612
  store ptr %t3613, ptr %t3614
  %t3615 = load ptr, ptr %t3586
  %t3616 = load ptr, ptr %t3614
  %t3617 = load ptr, ptr %t3616
  %t3618 = getelementptr i8, ptr %t3617, i64 16
  %t3619 = load ptr, ptr %t3618
  %t3620 = load ptr, ptr %t3614
  %t3621 = load ptr, ptr %t3620
  %t3622 = getelementptr i8, ptr %t3621, i64 0
  %t3623 = load i64, ptr %t3622
  %t3624 = load ptr, ptr %t3614
  %t3625 = load ptr, ptr %t3624
  %t3626 = getelementptr i8, ptr %t3625, i64 8
  %t3627 = load i64, ptr %t3626
  %t3628 = load ptr, ptr %t3614
  %t3629 = load ptr, ptr %t3628
  %t3630 = getelementptr i8, ptr %t3629, i64 24
  %t3631 = load i64, ptr %t3630
  %t3632 = load ptr, ptr %t3614
  %t3633 = load ptr, ptr %t3632
  %t3634 = getelementptr i8, ptr %t3633, i64 32
  %t3635 = load i64, ptr %t3634
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t3615, ptr %t3619, i64 %t3623, i64 %t3627, i64 %t3631, i64 %t3635)
  %t3636 = load i64, ptr %t3593
  %t3637 = zext i64 %t3636 to i128
  %t3638 = zext i64 1 to i128
  %t3639 = add i128 %t3637, %t3638
  %t3640 = icmp slt i128 %t3639, 0
  %t3641 = icmp sgt i128 %t3639, 18446744073709551615
  %t3642 = or i1 %t3640, %t3641
  br i1 %t3642, label %int.slow751, label %int.fast752
int.slow751:
  %t3643 = call i64 @ruu_rt_intop(i32 0, i64 %t3636, i64 1, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 612, i32 7)
  br label %int.end753
int.fast752:
  %t3644 = trunc i128 %t3639 to i64
  br label %int.end753
int.end753:
  %t3645 = phi i64 [ %t3643, %int.slow751 ], [ %t3644, %int.fast752 ]
  store i64 %t3645, ptr %t3593
  br label %while.cond746
while.end748:
  store i64 0, ptr %t3646
  br label %while.cond754
while.cond754:
  %t3647 = load i64, ptr %t3646
  %t3648 = load ptr, ptr %t3587
  %t3649 = load ptr, ptr %t3648
  %t3650 = getelementptr i8, ptr %t3649, i64 8
  %t3651 = load ptr, ptr %t3650
  %t3652 = getelementptr i8, ptr %t3651, i64 0
  %t3653 = load i64, ptr %t3652
  %t3654 = icmp ult i64 %t3647, %t3653
  br i1 %t3654, label %while.body755, label %while.end756
while.body755:
  %t3655 = load ptr, ptr %t3587
  %t3656 = load ptr, ptr %t3655
  %t3657 = getelementptr i8, ptr %t3656, i64 8
  %t3658 = load ptr, ptr %t3657
  %t3659 = load i64, ptr %t3646
  %t3660 = getelementptr i8, ptr %t3658, i64 0
  %t3661 = load i64, ptr %t3660
  %t3662 = icmp ult i64 %t3659, %t3661
  br i1 %t3662, label %idx.ok758, label %idx.trap757
idx.trap757:
  call i64 @ruu_rt_check_index(i64 %t3659, i64 %t3661, ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 616, i32 24)
  br label %idx.ok758
idx.ok758:
  %t3663 = getelementptr i8, ptr %t3658, i64 16
  %t3664 = load ptr, ptr %t3663
  %t3665 = mul i64 %t3659, 8
  %t3666 = getelementptr i8, ptr %t3664, i64 %t3665
  store ptr %t3666, ptr %t3667
  %t3668 = load ptr, ptr %t3667
  %t3669 = load ptr, ptr %t3668
  %t3670 = getelementptr i8, ptr %t3669, i64 48
  %t3671 = load i1, ptr %t3670
  br i1 %t3671, label %if.then759, label %if.else760
if.then759:
  br label %if.end761
if.else760:
  br label %if.end761
if.end761:
  %t3672 = phi i64 [ 1, %if.then759 ], [ 0, %if.else760 ]
  store i64 %t3672, ptr %t3673
  %t3674 = load ptr, ptr %t3586
  %t3675 = load ptr, ptr %t3667
  %t3676 = load ptr, ptr %t3675
  %t3677 = getelementptr i8, ptr %t3676, i64 0
  %t3678 = load i64, ptr %t3677
  %t3679 = load ptr, ptr %t3667
  %t3680 = load ptr, ptr %t3679
  %t3681 = getelementptr i8, ptr %t3680, i64 8
  %t3682 = load i64, ptr %t3681
  %t3683 = sext i64 %t3682 to i128
  %t3684 = sext i64 2 to i128
  %t3685 = add i128 %t3683, %t3684
  %t3686 = icmp slt i128 %t3685, -2147483648
  %t3687 = icmp sgt i128 %t3685, 2147483647
  %t3688 = or i1 %t3686, %t3687
  br i1 %t3688, label %int.slow762, label %int.fast763
int.slow762:
  %t3689 = call i64 @ruu_rt_intop(i32 0, i64 %t3682, i64 2, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 618, i32 33)
  br label %int.end764
int.fast763:
  %t3690 = trunc i128 %t3685 to i64
  br label %int.end764
int.end764:
  %t3691 = phi i64 [ %t3689, %int.slow762 ], [ %t3690, %int.fast763 ]
  %t3692 = load ptr, ptr %t3667
  %t3693 = load ptr, ptr %t3692
  %t3694 = getelementptr i8, ptr %t3693, i64 16
  %t3695 = load i64, ptr %t3694
  %t3696 = load ptr, ptr %t3667
  %t3697 = load ptr, ptr %t3696
  %t3698 = getelementptr i8, ptr %t3697, i64 24
  %t3699 = load i64, ptr %t3698
  %t3700 = call i64 @ruuf_gfx_fb$3a$3argba(i64 0, i64 0, i64 0, i64 60)
  call void @ruuf_gfx_fb$3a$3afill_round_rect(ptr %t3674, i64 %t3678, i64 %t3691, i64 %t3695, i64 %t3699, i64 8, i64 %t3700)
  %t3701 = load ptr, ptr %t3586
  %t3702 = load ptr, ptr %t3667
  %t3703 = load ptr, ptr %t3702
  %t3704 = getelementptr i8, ptr %t3703, i64 0
  %t3705 = load i64, ptr %t3704
  %t3706 = load ptr, ptr %t3667
  %t3707 = load ptr, ptr %t3706
  %t3708 = getelementptr i8, ptr %t3707, i64 8
  %t3709 = load i64, ptr %t3708
  %t3710 = load i64, ptr %t3673
  %t3711 = sext i64 %t3709 to i128
  %t3712 = sext i64 %t3710 to i128
  %t3713 = add i128 %t3711, %t3712
  %t3714 = icmp slt i128 %t3713, -2147483648
  %t3715 = icmp sgt i128 %t3713, 2147483647
  %t3716 = or i1 %t3714, %t3715
  br i1 %t3716, label %int.slow765, label %int.fast766
int.slow765:
  %t3717 = call i64 @ruu_rt_intop(i32 0, i64 %t3709, i64 %t3710, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 619, i32 33)
  br label %int.end767
int.fast766:
  %t3718 = trunc i128 %t3713 to i64
  br label %int.end767
int.end767:
  %t3719 = phi i64 [ %t3717, %int.slow765 ], [ %t3718, %int.fast766 ]
  %t3720 = load ptr, ptr %t3667
  %t3721 = load ptr, ptr %t3720
  %t3722 = getelementptr i8, ptr %t3721, i64 16
  %t3723 = load i64, ptr %t3722
  %t3724 = load ptr, ptr %t3667
  %t3725 = load ptr, ptr %t3724
  %t3726 = getelementptr i8, ptr %t3725, i64 24
  %t3727 = load i64, ptr %t3726
  %t3728 = load ptr, ptr %t3667
  %t3729 = load ptr, ptr %t3728
  %t3730 = getelementptr i8, ptr %t3729, i64 40
  %t3731 = load i64, ptr %t3730
  %t3732 = load ptr, ptr %t3667
  %t3733 = load ptr, ptr %t3732
  %t3734 = getelementptr i8, ptr %t3733, i64 48
  %t3735 = load i1, ptr %t3734
  %t3736 = call i64 @ruuf_gfx_fb$3a$3ashade(i64 %t3731, i1 %t3735)
  call void @ruuf_gfx_fb$3a$3afill_round_rect(ptr %t3701, i64 %t3705, i64 %t3719, i64 %t3723, i64 %t3727, i64 8, i64 %t3736)
  %t3737 = load ptr, ptr %t3586
  %t3738 = load ptr, ptr %t3667
  %t3739 = load ptr, ptr %t3738
  %t3740 = getelementptr i8, ptr %t3739, i64 0
  %t3741 = load i64, ptr %t3740
  %t3742 = load ptr, ptr %t3667
  %t3743 = load ptr, ptr %t3742
  %t3744 = getelementptr i8, ptr %t3743, i64 8
  %t3745 = load i64, ptr %t3744
  %t3746 = load i64, ptr %t3673
  %t3747 = sext i64 %t3745 to i128
  %t3748 = sext i64 %t3746 to i128
  %t3749 = add i128 %t3747, %t3748
  %t3750 = icmp slt i128 %t3749, -2147483648
  %t3751 = icmp sgt i128 %t3749, 2147483647
  %t3752 = or i1 %t3750, %t3751
  br i1 %t3752, label %int.slow768, label %int.fast769
int.slow768:
  %t3753 = call i64 @ruu_rt_intop(i32 0, i64 %t3745, i64 %t3746, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 620, i32 35)
  br label %int.end770
int.fast769:
  %t3754 = trunc i128 %t3749 to i64
  br label %int.end770
int.end770:
  %t3755 = phi i64 [ %t3753, %int.slow768 ], [ %t3754, %int.fast769 ]
  %t3756 = load ptr, ptr %t3667
  %t3757 = load ptr, ptr %t3756
  %t3758 = getelementptr i8, ptr %t3757, i64 16
  %t3759 = load i64, ptr %t3758
  %t3760 = load ptr, ptr %t3667
  %t3761 = load ptr, ptr %t3760
  %t3762 = getelementptr i8, ptr %t3761, i64 24
  %t3763 = load i64, ptr %t3762
  %t3764 = call i64 @ruuf_gfx_fb$3a$3argba(i64 255, i64 255, i64 255, i64 90)
  call void @ruuf_gfx_fb$3a$3astroke_round_rect(ptr %t3737, i64 %t3741, i64 %t3755, i64 %t3759, i64 %t3763, i64 8, i64 1, i64 %t3764)
  %t3765 = load ptr, ptr %t3586
  %t3766 = load ptr, ptr %t3667
  %t3767 = load ptr, ptr %t3766
  %t3768 = getelementptr i8, ptr %t3767, i64 32
  %t3769 = load ptr, ptr %t3768
  %t3770 = load ptr, ptr %t3667
  %t3771 = load ptr, ptr %t3770
  %t3772 = getelementptr i8, ptr %t3771, i64 0
  %t3773 = load i64, ptr %t3772
  %t3774 = load ptr, ptr %t3667
  %t3775 = load ptr, ptr %t3774
  %t3776 = getelementptr i8, ptr %t3775, i64 8
  %t3777 = load i64, ptr %t3776
  %t3778 = load i64, ptr %t3673
  %t3779 = sext i64 %t3777 to i128
  %t3780 = sext i64 %t3778 to i128
  %t3781 = add i128 %t3779, %t3780
  %t3782 = icmp slt i128 %t3781, -2147483648
  %t3783 = icmp sgt i128 %t3781, 2147483647
  %t3784 = or i1 %t3782, %t3783
  br i1 %t3784, label %int.slow771, label %int.fast772
int.slow771:
  %t3785 = call i64 @ruu_rt_intop(i32 0, i64 %t3777, i64 %t3778, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 621, i32 44)
  br label %int.end773
int.fast772:
  %t3786 = trunc i128 %t3781 to i64
  br label %int.end773
int.end773:
  %t3787 = phi i64 [ %t3785, %int.slow771 ], [ %t3786, %int.fast772 ]
  %t3788 = load ptr, ptr %t3667
  %t3789 = load ptr, ptr %t3788
  %t3790 = getelementptr i8, ptr %t3789, i64 16
  %t3791 = load i64, ptr %t3790
  %t3792 = load ptr, ptr %t3667
  %t3793 = load ptr, ptr %t3792
  %t3794 = getelementptr i8, ptr %t3793, i64 24
  %t3795 = load i64, ptr %t3794
  %t3796 = call i64 @ruuf_gfx_fb$3a$3argb(i64 255, i64 255, i64 255)
  call void @ruuf_gfx_fb$3a$3adraw_text_centered(ptr %t3765, ptr %t3769, i64 %t3773, i64 %t3787, i64 %t3791, i64 %t3795, i64 2, i64 %t3796)
  %t3797 = load i64, ptr %t3646
  %t3798 = zext i64 %t3797 to i128
  %t3799 = zext i64 1 to i128
  %t3800 = add i128 %t3798, %t3799
  %t3801 = icmp slt i128 %t3800, 0
  %t3802 = icmp sgt i128 %t3800, 18446744073709551615
  %t3803 = or i1 %t3801, %t3802
  br i1 %t3803, label %int.slow774, label %int.fast775
int.slow774:
  %t3804 = call i64 @ruu_rt_intop(i32 0, i64 %t3797, i64 1, ptr getelementptr ([7 x i8], ptr @.str.10, i64 0, i64 0), ptr getelementptr ([11 x i8], ptr @.str.0, i64 0, i64 0), i32 622, i32 7)
  br label %int.end776
int.fast775:
  %t3805 = trunc i128 %t3800 to i64
  br label %int.end776
int.end776:
  %t3806 = phi i64 [ %t3804, %int.slow774 ], [ %t3805, %int.fast775 ]
  store i64 %t3806, ptr %t3646
  br label %while.cond754
while.end756:
  %t3807 = load i32, ptr @ruu_call_depth
  %t3808 = sub i32 %t3807, 1
  store i32 %t3808, ptr @ruu_call_depth
  ret void
}
define i64 @ruuf_check(ptr %p_name, i1 %p_ok) {
entry:
  %t3818 = alloca ptr
  %t3819 = alloca i1
  %t3809 = load i32, ptr @ruu_call_depth
  %t3811 = icmp sge i32 %t3809, 10000
  %t3812 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3813 = load ptr, ptr @ruu_stack_limit
  %t3814 = icmp ne ptr %t3813, null
  %t3815 = icmp ult ptr %t3812, %t3813
  %t3816 = and i1 %t3814, %t3815
  %t3817 = or i1 %t3811, %t3816
  br i1 %t3817, label %stk.trap777, label %stk.ok778
stk.trap777:
  call void @ruu_rt_stack_trap(ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 6, i32 1)
  unreachable
stk.ok778:
  %t3810 = add i32 %t3809, 1
  store i32 %t3810, ptr @ruu_call_depth
  store ptr %p_name, ptr %t3818
  store i1 %p_ok, ptr %t3819
  %t3820 = load i1, ptr %t3819
  br i1 %t3820, label %if.then779, label %if.end780
if.then779:
  %t3821 = load ptr, ptr %t3818
  %t3822 = call ptr @ruu_rt_concat(ptr getelementptr ([4 x i8], ptr @.str.16, i64 0, i64 0), ptr %t3821)
  call void @ruu_rt_print(ptr %t3822)
  call void @ruu_rt_free(ptr %t3822)
  %t3823 = load i32, ptr @ruu_call_depth
  %t3824 = sub i32 %t3823, 1
  store i32 %t3824, ptr @ruu_call_depth
  ret i64 0
if.end780:
  %t3825 = load ptr, ptr %t3818
  %t3826 = call ptr @ruu_rt_concat(ptr getelementptr ([6 x i8], ptr @.str.17, i64 0, i64 0), ptr %t3825)
  call void @ruu_rt_print(ptr %t3826)
  call void @ruu_rt_free(ptr %t3826)
  %t3827 = load i32, ptr @ruu_call_depth
  %t3828 = sub i32 %t3827, 1
  store i32 %t3828, ptr @ruu_call_depth
  ret i64 1
}
define i64 @ruuf_main() {
entry:
  %t3838 = alloca i64
  %t3840 = alloca i64
  %t3842 = alloca i64
  %t3844 = alloca i64
  %t3929 = alloca ptr
  %t4146 = alloca ptr
  %t4186 = alloca i64
  %t4309 = alloca ptr
  %t4331 = alloca i64
  %t4332 = alloca i64
  %t4335 = alloca i64
  %t4398 = alloca ptr
  %t4449 = alloca ptr
  %t4452 = alloca i64
  %t4455 = alloca i64
  %t4531 = alloca i64
  %t4617 = alloca i64
  %t4656 = alloca i64
  %t3829 = load i32, ptr @ruu_call_depth
  %t3831 = icmp sge i32 %t3829, 10000
  %t3832 = call ptr @llvm.frameaddress.p0(i32 0)
  %t3833 = load ptr, ptr @ruu_stack_limit
  %t3834 = icmp ne ptr %t3833, null
  %t3835 = icmp ult ptr %t3832, %t3833
  %t3836 = and i1 %t3834, %t3835
  %t3837 = or i1 %t3831, %t3836
  br i1 %t3837, label %stk.trap781, label %stk.ok782
stk.trap781:
  call void @ruu_rt_stack_trap(ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 15, i32 1)
  unreachable
stk.ok782:
  %t3830 = add i32 %t3829, 1
  store i32 %t3830, ptr @ruu_call_depth
  store i64 0, ptr %t3838
  %t3839 = call i64 @ruuf_gfx_fb$3a$3argb(i64 255, i64 0, i64 0)
  store i64 %t3839, ptr %t3840
  %t3841 = call i64 @ruuf_gfx_fb$3a$3argb(i64 0, i64 0, i64 255)
  store i64 %t3841, ptr %t3842
  %t3843 = call i64 @ruuf_gfx_fb$3a$3argb(i64 255, i64 255, i64 255)
  store i64 %t3843, ptr %t3844
  %t3845 = call i64 @ruuf_gfx_fb$3a$3argba(i64 1, i64 2, i64 3, i64 4)
  %t3846 = icmp eq i64 %t3845, 16909060
  %t3847 = call i64 @ruuf_check(ptr getelementptr ([22 x i8], ptr @.str.18, i64 0, i64 0), i1 %t3846)
  %t3848 = load i64, ptr %t3838
  %t3849 = sext i64 %t3848 to i128
  %t3850 = sext i64 %t3847 to i128
  %t3851 = add i128 %t3849, %t3850
  %t3852 = icmp slt i128 %t3851, -2147483648
  %t3853 = icmp sgt i128 %t3851, 2147483647
  %t3854 = or i1 %t3852, %t3853
  br i1 %t3854, label %int.slow783, label %int.fast784
int.slow783:
  %t3855 = call i64 @ruu_rt_intop(i32 0, i64 %t3848, i64 %t3847, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 22, i32 7)
  br label %int.end785
int.fast784:
  %t3856 = trunc i128 %t3851 to i64
  br label %int.end785
int.end785:
  %t3857 = phi i64 [ %t3855, %int.slow783 ], [ %t3856, %int.fast784 ]
  store i64 %t3857, ptr %t3838
  %t3858 = call i64 @ruuf_gfx_fb$3a$3ared(i64 16909060)
  %t3859 = icmp eq i64 %t3858, 1
  br i1 %t3859, label %logic.rhs786, label %logic.end787
logic.rhs786:
  %t3860 = call i64 @ruuf_gfx_fb$3a$3agreen(i64 16909060)
  %t3861 = icmp eq i64 %t3860, 2
  br label %logic.end787
logic.end787:
  %t3862 = phi i1 [ 0, %int.end785 ], [ %t3861, %logic.rhs786 ]
  br i1 %t3862, label %logic.rhs788, label %logic.end789
logic.rhs788:
  %t3863 = call i64 @ruuf_gfx_fb$3a$3ablue(i64 16909060)
  %t3864 = icmp eq i64 %t3863, 3
  br label %logic.end789
logic.end789:
  %t3865 = phi i1 [ 0, %logic.end787 ], [ %t3864, %logic.rhs788 ]
  br i1 %t3865, label %logic.rhs790, label %logic.end791
logic.rhs790:
  %t3866 = call i64 @ruuf_gfx_fb$3a$3aalpha(i64 16909060)
  %t3867 = icmp eq i64 %t3866, 4
  br label %logic.end791
logic.end791:
  %t3868 = phi i1 [ 0, %logic.end789 ], [ %t3867, %logic.rhs790 ]
  %t3869 = call i64 @ruuf_check(ptr getelementptr ([9 x i8], ptr @.str.19, i64 0, i64 0), i1 %t3868)
  %t3870 = load i64, ptr %t3838
  %t3871 = sext i64 %t3870 to i128
  %t3872 = sext i64 %t3869 to i128
  %t3873 = add i128 %t3871, %t3872
  %t3874 = icmp slt i128 %t3873, -2147483648
  %t3875 = icmp sgt i128 %t3873, 2147483647
  %t3876 = or i1 %t3874, %t3875
  br i1 %t3876, label %int.slow792, label %int.fast793
int.slow792:
  %t3877 = call i64 @ruu_rt_intop(i32 0, i64 %t3870, i64 %t3869, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 23, i32 7)
  br label %int.end794
int.fast793:
  %t3878 = trunc i128 %t3873 to i64
  br label %int.end794
int.end794:
  %t3879 = phi i64 [ %t3877, %int.slow792 ], [ %t3878, %int.fast793 ]
  store i64 %t3879, ptr %t3838
  %t3880 = load i64, ptr %t3844
  %t3881 = load i64, ptr %t3840
  %t3882 = call i64 @ruuf_gfx_fb$3a$3ablend(i64 %t3880, i64 %t3881, i64 255)
  %t3883 = load i64, ptr %t3840
  %t3884 = icmp eq i64 %t3882, %t3883
  %t3885 = call i64 @ruuf_check(ptr getelementptr ([13 x i8], ptr @.str.20, i64 0, i64 0), i1 %t3884)
  %t3886 = load i64, ptr %t3838
  %t3887 = sext i64 %t3886 to i128
  %t3888 = sext i64 %t3885 to i128
  %t3889 = add i128 %t3887, %t3888
  %t3890 = icmp slt i128 %t3889, -2147483648
  %t3891 = icmp sgt i128 %t3889, 2147483647
  %t3892 = or i1 %t3890, %t3891
  br i1 %t3892, label %int.slow795, label %int.fast796
int.slow795:
  %t3893 = call i64 @ruu_rt_intop(i32 0, i64 %t3886, i64 %t3885, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 24, i32 7)
  br label %int.end797
int.fast796:
  %t3894 = trunc i128 %t3889 to i64
  br label %int.end797
int.end797:
  %t3895 = phi i64 [ %t3893, %int.slow795 ], [ %t3894, %int.fast796 ]
  store i64 %t3895, ptr %t3838
  %t3896 = call i64 @ruuf_gfx_fb$3a$3argb(i64 0, i64 0, i64 0)
  %t3897 = call i64 @ruuf_gfx_fb$3a$3argb(i64 200, i64 100, i64 50)
  %t3898 = call i64 @ruuf_gfx_fb$3a$3ablend(i64 %t3896, i64 %t3897, i64 128)
  %t3899 = call i64 @ruuf_gfx_fb$3a$3argb(i64 147, i64 72, i64 34)
  %t3900 = icmp eq i64 %t3898, %t3899
  %t3901 = call i64 @ruuf_check(ptr getelementptr ([11 x i8], ptr @.str.21, i64 0, i64 0), i1 %t3900)
  %t3902 = load i64, ptr %t3838
  %t3903 = sext i64 %t3902 to i128
  %t3904 = sext i64 %t3901 to i128
  %t3905 = add i128 %t3903, %t3904
  %t3906 = icmp slt i128 %t3905, -2147483648
  %t3907 = icmp sgt i128 %t3905, 2147483647
  %t3908 = or i1 %t3906, %t3907
  br i1 %t3908, label %int.slow798, label %int.fast799
int.slow798:
  %t3909 = call i64 @ruu_rt_intop(i32 0, i64 %t3902, i64 %t3901, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 29, i32 7)
  br label %int.end800
int.fast799:
  %t3910 = trunc i128 %t3905 to i64
  br label %int.end800
int.end800:
  %t3911 = phi i64 [ %t3909, %int.slow798 ], [ %t3910, %int.fast799 ]
  store i64 %t3911, ptr %t3838
  %t3912 = load i64, ptr %t3844
  %t3913 = load i64, ptr %t3840
  %t3914 = call i64 @ruuf_gfx_fb$3a$3ablend(i64 %t3912, i64 %t3913, i64 0)
  %t3915 = load i64, ptr %t3844
  %t3916 = icmp eq i64 %t3914, %t3915
  %t3917 = call i64 @ruuf_check(ptr getelementptr ([11 x i8], ptr @.str.22, i64 0, i64 0), i1 %t3916)
  %t3918 = load i64, ptr %t3838
  %t3919 = sext i64 %t3918 to i128
  %t3920 = sext i64 %t3917 to i128
  %t3921 = add i128 %t3919, %t3920
  %t3922 = icmp slt i128 %t3921, -2147483648
  %t3923 = icmp sgt i128 %t3921, 2147483647
  %t3924 = or i1 %t3922, %t3923
  br i1 %t3924, label %int.slow801, label %int.fast802
int.slow801:
  %t3925 = call i64 @ruu_rt_intop(i32 0, i64 %t3918, i64 %t3917, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 30, i32 7)
  br label %int.end803
int.fast802:
  %t3926 = trunc i128 %t3921 to i64
  br label %int.end803
int.end803:
  %t3927 = phi i64 [ %t3925, %int.slow801 ], [ %t3926, %int.fast802 ]
  store i64 %t3927, ptr %t3838
  %t3928 = call ptr @ruuf_gfx_fb$3a$3anew_canvas(i64 20, i64 10)
  store ptr %t3928, ptr %t3929
  %t3930 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 3, i64 3)
  %t3931 = icmp eq i64 %t3930, 255
  %t3932 = call i64 @ruuf_check(ptr getelementptr ([27 x i8], ptr @.str.23, i64 0, i64 0), i1 %t3931)
  %t3933 = load i64, ptr %t3838
  %t3934 = sext i64 %t3933 to i128
  %t3935 = sext i64 %t3932 to i128
  %t3936 = add i128 %t3934, %t3935
  %t3937 = icmp slt i128 %t3936, -2147483648
  %t3938 = icmp sgt i128 %t3936, 2147483647
  %t3939 = or i1 %t3937, %t3938
  br i1 %t3939, label %int.slow804, label %int.fast805
int.slow804:
  %t3940 = call i64 @ruu_rt_intop(i32 0, i64 %t3933, i64 %t3932, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 34, i32 7)
  br label %int.end806
int.fast805:
  %t3941 = trunc i128 %t3936 to i64
  br label %int.end806
int.end806:
  %t3942 = phi i64 [ %t3940, %int.slow804 ], [ %t3941, %int.fast805 ]
  store i64 %t3942, ptr %t3838
  %t3943 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t3929, i64 %t3943)
  %t3944 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t3929, i64 2, i64 2, i64 5, i64 3, i64 %t3944)
  %t3945 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 2, i64 2)
  %t3946 = load i64, ptr %t3840
  %t3947 = icmp eq i64 %t3945, %t3946
  br i1 %t3947, label %logic.rhs807, label %logic.end808
logic.rhs807:
  %t3948 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 6, i64 4)
  %t3949 = load i64, ptr %t3840
  %t3950 = icmp eq i64 %t3948, %t3949
  br label %logic.end808
logic.end808:
  %t3951 = phi i1 [ 0, %int.end806 ], [ %t3950, %logic.rhs807 ]
  %t3952 = call i64 @ruuf_check(ptr getelementptr ([12 x i8], ptr @.str.24, i64 0, i64 0), i1 %t3951)
  %t3953 = load i64, ptr %t3838
  %t3954 = sext i64 %t3953 to i128
  %t3955 = sext i64 %t3952 to i128
  %t3956 = add i128 %t3954, %t3955
  %t3957 = icmp slt i128 %t3956, -2147483648
  %t3958 = icmp sgt i128 %t3956, 2147483647
  %t3959 = or i1 %t3957, %t3958
  br i1 %t3959, label %int.slow809, label %int.fast810
int.slow809:
  %t3960 = call i64 @ruu_rt_intop(i32 0, i64 %t3953, i64 %t3952, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 37, i32 7)
  br label %int.end811
int.fast810:
  %t3961 = trunc i128 %t3956 to i64
  br label %int.end811
int.end811:
  %t3962 = phi i64 [ %t3960, %int.slow809 ], [ %t3961, %int.fast810 ]
  store i64 %t3962, ptr %t3838
  %t3963 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 7, i64 4)
  %t3964 = load i64, ptr %t3844
  %t3965 = icmp eq i64 %t3963, %t3964
  br i1 %t3965, label %logic.rhs812, label %logic.end813
logic.rhs812:
  %t3966 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 6, i64 5)
  %t3967 = load i64, ptr %t3844
  %t3968 = icmp eq i64 %t3966, %t3967
  br label %logic.end813
logic.end813:
  %t3969 = phi i1 [ 0, %int.end811 ], [ %t3968, %logic.rhs812 ]
  br i1 %t3969, label %logic.rhs814, label %logic.end815
logic.rhs814:
  %t3970 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 1, i64 2)
  %t3971 = load i64, ptr %t3844
  %t3972 = icmp eq i64 %t3970, %t3971
  br label %logic.end815
logic.end815:
  %t3973 = phi i1 [ 0, %logic.end813 ], [ %t3972, %logic.rhs814 ]
  %t3974 = call i64 @ruuf_check(ptr getelementptr ([11 x i8], ptr @.str.25, i64 0, i64 0), i1 %t3973)
  %t3975 = load i64, ptr %t3838
  %t3976 = sext i64 %t3975 to i128
  %t3977 = sext i64 %t3974 to i128
  %t3978 = add i128 %t3976, %t3977
  %t3979 = icmp slt i128 %t3978, -2147483648
  %t3980 = icmp sgt i128 %t3978, 2147483647
  %t3981 = or i1 %t3979, %t3980
  br i1 %t3981, label %int.slow816, label %int.fast817
int.slow816:
  %t3982 = call i64 @ruu_rt_intop(i32 0, i64 %t3975, i64 %t3974, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 38, i32 7)
  br label %int.end818
int.fast817:
  %t3983 = trunc i128 %t3978 to i64
  br label %int.end818
int.end818:
  %t3984 = phi i64 [ %t3982, %int.slow816 ], [ %t3983, %int.fast817 ]
  store i64 %t3984, ptr %t3838
  %t3985 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 -1, i64 0)
  %t3986 = icmp eq i64 %t3985, 0
  br i1 %t3986, label %logic.rhs819, label %logic.end820
logic.rhs819:
  %t3987 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 20, i64 0)
  %t3988 = icmp eq i64 %t3987, 0
  br label %logic.end820
logic.end820:
  %t3989 = phi i1 [ 0, %int.end818 ], [ %t3988, %logic.rhs819 ]
  %t3990 = call i64 @ruuf_check(ptr getelementptr ([16 x i8], ptr @.str.26, i64 0, i64 0), i1 %t3989)
  %t3991 = load i64, ptr %t3838
  %t3992 = sext i64 %t3991 to i128
  %t3993 = sext i64 %t3990 to i128
  %t3994 = add i128 %t3992, %t3993
  %t3995 = icmp slt i128 %t3994, -2147483648
  %t3996 = icmp sgt i128 %t3994, 2147483647
  %t3997 = or i1 %t3995, %t3996
  br i1 %t3997, label %int.slow821, label %int.fast822
int.slow821:
  %t3998 = call i64 @ruu_rt_intop(i32 0, i64 %t3991, i64 %t3990, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 39, i32 7)
  br label %int.end823
int.fast822:
  %t3999 = trunc i128 %t3994 to i64
  br label %int.end823
int.end823:
  %t4000 = phi i64 [ %t3998, %int.slow821 ], [ %t3999, %int.fast822 ]
  store i64 %t4000, ptr %t3838
  %t4001 = load i64, ptr %t3842
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t3929, i64 -5, i64 -5, i64 8, i64 8, i64 %t4001)
  %t4002 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 0, i64 0)
  %t4003 = load i64, ptr %t3842
  %t4004 = icmp eq i64 %t4002, %t4003
  br i1 %t4004, label %logic.rhs824, label %logic.end825
logic.rhs824:
  %t4005 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 2, i64 2)
  %t4006 = load i64, ptr %t3842
  %t4007 = icmp eq i64 %t4005, %t4006
  br label %logic.end825
logic.end825:
  %t4008 = phi i1 [ 0, %int.end823 ], [ %t4007, %logic.rhs824 ]
  br i1 %t4008, label %logic.rhs826, label %logic.end827
logic.rhs826:
  %t4009 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 3, i64 2)
  %t4010 = load i64, ptr %t3840
  %t4011 = icmp eq i64 %t4009, %t4010
  br label %logic.end827
logic.end827:
  %t4012 = phi i1 [ 0, %logic.end825 ], [ %t4011, %logic.rhs826 ]
  br i1 %t4012, label %logic.rhs828, label %logic.end829
logic.rhs828:
  %t4013 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 2, i64 3)
  %t4014 = load i64, ptr %t3840
  %t4015 = icmp eq i64 %t4013, %t4014
  br label %logic.end829
logic.end829:
  %t4016 = phi i1 [ 0, %logic.end827 ], [ %t4015, %logic.rhs828 ]
  %t4017 = call i64 @ruuf_check(ptr getelementptr ([23 x i8], ptr @.str.27, i64 0, i64 0), i1 %t4016)
  %t4018 = load i64, ptr %t3838
  %t4019 = sext i64 %t4018 to i128
  %t4020 = sext i64 %t4017 to i128
  %t4021 = add i128 %t4019, %t4020
  %t4022 = icmp slt i128 %t4021, -2147483648
  %t4023 = icmp sgt i128 %t4021, 2147483647
  %t4024 = or i1 %t4022, %t4023
  br i1 %t4024, label %int.slow830, label %int.fast831
int.slow830:
  %t4025 = call i64 @ruu_rt_intop(i32 0, i64 %t4018, i64 %t4017, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 41, i32 7)
  br label %int.end832
int.fast831:
  %t4026 = trunc i128 %t4021 to i64
  br label %int.end832
int.end832:
  %t4027 = phi i64 [ %t4025, %int.slow830 ], [ %t4026, %int.fast831 ]
  store i64 %t4027, ptr %t3838
  %t4028 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t3929, i64 %t4028)
  call void @ruuf_gfx_fb$3a$3aset_clip(ptr %t3929, i64 5, i64 5, i64 4, i64 3)
  %t4029 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3afill_rect(ptr %t3929, i64 0, i64 0, i64 20, i64 10, i64 %t4029)
  %t4030 = load i64, ptr %t3842
  call void @ruuf_gfx_fb$3a$3aline(ptr %t3929, i64 0, i64 0, i64 19, i64 9, i64 %t4030)
  call void @ruuf_gfx_fb$3a$3aclear_clip(ptr %t3929)
  %t4031 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 5, i64 5)
  %t4032 = load i64, ptr %t3840
  %t4033 = icmp eq i64 %t4031, %t4032
  br i1 %t4033, label %logic.rhs833, label %logic.end834
logic.rhs833:
  %t4034 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 8, i64 7)
  %t4035 = load i64, ptr %t3840
  %t4036 = icmp eq i64 %t4034, %t4035
  br label %logic.end834
logic.end834:
  %t4037 = phi i1 [ 0, %int.end832 ], [ %t4036, %logic.rhs833 ]
  %t4038 = call i64 @ruuf_check(ptr getelementptr ([18 x i8], ptr @.str.28, i64 0, i64 0), i1 %t4037)
  %t4039 = load i64, ptr %t3838
  %t4040 = sext i64 %t4039 to i128
  %t4041 = sext i64 %t4038 to i128
  %t4042 = add i128 %t4040, %t4041
  %t4043 = icmp slt i128 %t4042, -2147483648
  %t4044 = icmp sgt i128 %t4042, 2147483647
  %t4045 = or i1 %t4043, %t4044
  br i1 %t4045, label %int.slow835, label %int.fast836
int.slow835:
  %t4046 = call i64 @ruu_rt_intop(i32 0, i64 %t4039, i64 %t4038, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 49, i32 7)
  br label %int.end837
int.fast836:
  %t4047 = trunc i128 %t4042 to i64
  br label %int.end837
int.end837:
  %t4048 = phi i64 [ %t4046, %int.slow835 ], [ %t4047, %int.fast836 ]
  store i64 %t4048, ptr %t3838
  %t4049 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 4, i64 5)
  %t4050 = load i64, ptr %t3844
  %t4051 = icmp eq i64 %t4049, %t4050
  br i1 %t4051, label %logic.rhs838, label %logic.end839
logic.rhs838:
  %t4052 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 9, i64 5)
  %t4053 = load i64, ptr %t3844
  %t4054 = icmp eq i64 %t4052, %t4053
  br label %logic.end839
logic.end839:
  %t4055 = phi i1 [ 0, %int.end837 ], [ %t4054, %logic.rhs838 ]
  br i1 %t4055, label %logic.rhs840, label %logic.end841
logic.rhs840:
  %t4056 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 5, i64 4)
  %t4057 = load i64, ptr %t3844
  %t4058 = icmp eq i64 %t4056, %t4057
  br label %logic.end841
logic.end841:
  %t4059 = phi i1 [ 0, %logic.end839 ], [ %t4058, %logic.rhs840 ]
  br i1 %t4059, label %logic.rhs842, label %logic.end843
logic.rhs842:
  %t4060 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 5, i64 8)
  %t4061 = load i64, ptr %t3844
  %t4062 = icmp eq i64 %t4060, %t4061
  br label %logic.end843
logic.end843:
  %t4063 = phi i1 [ 0, %logic.end841 ], [ %t4062, %logic.rhs842 ]
  %t4064 = call i64 @ruuf_check(ptr getelementptr ([22 x i8], ptr @.str.29, i64 0, i64 0), i1 %t4063)
  %t4065 = load i64, ptr %t3838
  %t4066 = sext i64 %t4065 to i128
  %t4067 = sext i64 %t4064 to i128
  %t4068 = add i128 %t4066, %t4067
  %t4069 = icmp slt i128 %t4068, -2147483648
  %t4070 = icmp sgt i128 %t4068, 2147483647
  %t4071 = or i1 %t4069, %t4070
  br i1 %t4071, label %int.slow844, label %int.fast845
int.slow844:
  %t4072 = call i64 @ruu_rt_intop(i32 0, i64 %t4065, i64 %t4064, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 50, i32 7)
  br label %int.end846
int.fast845:
  %t4073 = trunc i128 %t4068 to i64
  br label %int.end846
int.end846:
  %t4074 = phi i64 [ %t4072, %int.slow844 ], [ %t4073, %int.fast845 ]
  store i64 %t4074, ptr %t3838
  %t4075 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t3929, i64 %t4075)
  %t4076 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3aline(ptr %t3929, i64 1, i64 1, i64 8, i64 1, i64 %t4076)
  %t4077 = load i64, ptr %t3842
  call void @ruuf_gfx_fb$3a$3aline(ptr %t3929, i64 3, i64 8, i64 3, i64 3, i64 %t4077)
  %t4078 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3aline(ptr %t3929, i64 10, i64 2, i64 15, i64 7, i64 %t4078)
  %t4079 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 1, i64 1)
  %t4080 = load i64, ptr %t3840
  %t4081 = icmp eq i64 %t4079, %t4080
  br i1 %t4081, label %logic.rhs847, label %logic.end848
logic.rhs847:
  %t4082 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 8, i64 1)
  %t4083 = load i64, ptr %t3840
  %t4084 = icmp eq i64 %t4082, %t4083
  br label %logic.end848
logic.end848:
  %t4085 = phi i1 [ 0, %int.end846 ], [ %t4084, %logic.rhs847 ]
  br i1 %t4085, label %logic.rhs849, label %logic.end850
logic.rhs849:
  %t4086 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 9, i64 1)
  %t4087 = load i64, ptr %t3844
  %t4088 = icmp eq i64 %t4086, %t4087
  br label %logic.end850
logic.end850:
  %t4089 = phi i1 [ 0, %logic.end848 ], [ %t4088, %logic.rhs849 ]
  %t4090 = call i64 @ruuf_check(ptr getelementptr ([35 x i8], ptr @.str.30, i64 0, i64 0), i1 %t4089)
  %t4091 = load i64, ptr %t3838
  %t4092 = sext i64 %t4091 to i128
  %t4093 = sext i64 %t4090 to i128
  %t4094 = add i128 %t4092, %t4093
  %t4095 = icmp slt i128 %t4094, -2147483648
  %t4096 = icmp sgt i128 %t4094, 2147483647
  %t4097 = or i1 %t4095, %t4096
  br i1 %t4097, label %int.slow851, label %int.fast852
int.slow851:
  %t4098 = call i64 @ruu_rt_intop(i32 0, i64 %t4091, i64 %t4090, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 57, i32 7)
  br label %int.end853
int.fast852:
  %t4099 = trunc i128 %t4094 to i64
  br label %int.end853
int.end853:
  %t4100 = phi i64 [ %t4098, %int.slow851 ], [ %t4099, %int.fast852 ]
  store i64 %t4100, ptr %t3838
  %t4101 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 3, i64 8)
  %t4102 = load i64, ptr %t3842
  %t4103 = icmp eq i64 %t4101, %t4102
  br i1 %t4103, label %logic.rhs854, label %logic.end855
logic.rhs854:
  %t4104 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 3, i64 3)
  %t4105 = load i64, ptr %t3842
  %t4106 = icmp eq i64 %t4104, %t4105
  br label %logic.end855
logic.end855:
  %t4107 = phi i1 [ 0, %int.end853 ], [ %t4106, %logic.rhs854 ]
  br i1 %t4107, label %logic.rhs856, label %logic.end857
logic.rhs856:
  %t4108 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 3, i64 2)
  %t4109 = load i64, ptr %t3844
  %t4110 = icmp eq i64 %t4108, %t4109
  br label %logic.end857
logic.end857:
  %t4111 = phi i1 [ 0, %logic.end855 ], [ %t4110, %logic.rhs856 ]
  %t4112 = call i64 @ruuf_check(ptr getelementptr ([24 x i8], ptr @.str.31, i64 0, i64 0), i1 %t4111)
  %t4113 = load i64, ptr %t3838
  %t4114 = sext i64 %t4113 to i128
  %t4115 = sext i64 %t4112 to i128
  %t4116 = add i128 %t4114, %t4115
  %t4117 = icmp slt i128 %t4116, -2147483648
  %t4118 = icmp sgt i128 %t4116, 2147483647
  %t4119 = or i1 %t4117, %t4118
  br i1 %t4119, label %int.slow858, label %int.fast859
int.slow858:
  %t4120 = call i64 @ruu_rt_intop(i32 0, i64 %t4113, i64 %t4112, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 58, i32 7)
  br label %int.end860
int.fast859:
  %t4121 = trunc i128 %t4116 to i64
  br label %int.end860
int.end860:
  %t4122 = phi i64 [ %t4120, %int.slow858 ], [ %t4121, %int.fast859 ]
  store i64 %t4122, ptr %t3838
  %t4123 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 10, i64 2)
  %t4124 = load i64, ptr %t3840
  %t4125 = icmp eq i64 %t4123, %t4124
  br i1 %t4125, label %logic.rhs861, label %logic.end862
logic.rhs861:
  %t4126 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 12, i64 4)
  %t4127 = load i64, ptr %t3840
  %t4128 = icmp eq i64 %t4126, %t4127
  br label %logic.end862
logic.end862:
  %t4129 = phi i1 [ 0, %int.end860 ], [ %t4128, %logic.rhs861 ]
  br i1 %t4129, label %logic.rhs863, label %logic.end864
logic.rhs863:
  %t4130 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t3929, i64 15, i64 7)
  %t4131 = load i64, ptr %t3840
  %t4132 = icmp eq i64 %t4130, %t4131
  br label %logic.end864
logic.end864:
  %t4133 = phi i1 [ 0, %logic.end862 ], [ %t4132, %logic.rhs863 ]
  %t4134 = call i64 @ruuf_check(ptr getelementptr ([9 x i8], ptr @.str.32, i64 0, i64 0), i1 %t4133)
  %t4135 = load i64, ptr %t3838
  %t4136 = sext i64 %t4135 to i128
  %t4137 = sext i64 %t4134 to i128
  %t4138 = add i128 %t4136, %t4137
  %t4139 = icmp slt i128 %t4138, -2147483648
  %t4140 = icmp sgt i128 %t4138, 2147483647
  %t4141 = or i1 %t4139, %t4140
  br i1 %t4141, label %int.slow865, label %int.fast866
int.slow865:
  %t4142 = call i64 @ruu_rt_intop(i32 0, i64 %t4135, i64 %t4134, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 59, i32 7)
  br label %int.end867
int.fast866:
  %t4143 = trunc i128 %t4138 to i64
  br label %int.end867
int.end867:
  %t4144 = phi i64 [ %t4142, %int.slow865 ], [ %t4143, %int.fast866 ]
  store i64 %t4144, ptr %t3838
  %t4145 = call ptr @ruuf_gfx_fb$3a$3anew_canvas(i64 41, i64 41)
  store ptr %t4145, ptr %t4146
  %t4147 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4146, i64 %t4147)
  %t4148 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3afill_circle(ptr %t4146, i64 20, i64 20, i64 10, i64 %t4148)
  %t4149 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 20)
  %t4150 = load i64, ptr %t3840
  %t4151 = icmp eq i64 %t4149, %t4150
  br i1 %t4151, label %logic.rhs868, label %logic.end869
logic.rhs868:
  %t4152 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 25, i64 20)
  %t4153 = load i64, ptr %t3840
  %t4154 = icmp eq i64 %t4152, %t4153
  br label %logic.end869
logic.end869:
  %t4155 = phi i1 [ 0, %int.end867 ], [ %t4154, %logic.rhs868 ]
  %t4156 = call i64 @ruuf_check(ptr getelementptr ([14 x i8], ptr @.str.33, i64 0, i64 0), i1 %t4155)
  %t4157 = load i64, ptr %t3838
  %t4158 = sext i64 %t4157 to i128
  %t4159 = sext i64 %t4156 to i128
  %t4160 = add i128 %t4158, %t4159
  %t4161 = icmp slt i128 %t4160, -2147483648
  %t4162 = icmp sgt i128 %t4160, 2147483647
  %t4163 = or i1 %t4161, %t4162
  br i1 %t4163, label %int.slow870, label %int.fast871
int.slow870:
  %t4164 = call i64 @ruu_rt_intop(i32 0, i64 %t4157, i64 %t4156, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 65, i32 7)
  br label %int.end872
int.fast871:
  %t4165 = trunc i128 %t4160 to i64
  br label %int.end872
int.end872:
  %t4166 = phi i64 [ %t4164, %int.slow870 ], [ %t4165, %int.fast871 ]
  store i64 %t4166, ptr %t3838
  %t4167 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 5)
  %t4168 = load i64, ptr %t3844
  %t4169 = icmp eq i64 %t4167, %t4168
  br i1 %t4169, label %logic.rhs873, label %logic.end874
logic.rhs873:
  %t4170 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 31, i64 31)
  %t4171 = load i64, ptr %t3844
  %t4172 = icmp eq i64 %t4170, %t4171
  br label %logic.end874
logic.end874:
  %t4173 = phi i1 [ 0, %int.end872 ], [ %t4172, %logic.rhs873 ]
  %t4174 = call i64 @ruuf_check(ptr getelementptr ([15 x i8], ptr @.str.34, i64 0, i64 0), i1 %t4173)
  %t4175 = load i64, ptr %t3838
  %t4176 = sext i64 %t4175 to i128
  %t4177 = sext i64 %t4174 to i128
  %t4178 = add i128 %t4176, %t4177
  %t4179 = icmp slt i128 %t4178, -2147483648
  %t4180 = icmp sgt i128 %t4178, 2147483647
  %t4181 = or i1 %t4179, %t4180
  br i1 %t4181, label %int.slow875, label %int.fast876
int.slow875:
  %t4182 = call i64 @ruu_rt_intop(i32 0, i64 %t4175, i64 %t4174, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 66, i32 7)
  br label %int.end877
int.fast876:
  %t4183 = trunc i128 %t4178 to i64
  br label %int.end877
int.end877:
  %t4184 = phi i64 [ %t4182, %int.slow875 ], [ %t4183, %int.fast876 ]
  store i64 %t4184, ptr %t3838
  %t4185 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 30, i64 20)
  store i64 %t4185, ptr %t4186
  %t4187 = load i64, ptr %t4186
  %t4188 = load i64, ptr %t3844
  %t4189 = icmp eq i64 %t4187, %t4188
  %t4190 = xor i1 %t4189, 1
  br i1 %t4190, label %logic.rhs878, label %logic.end879
logic.rhs878:
  %t4191 = load i64, ptr %t4186
  %t4192 = load i64, ptr %t3840
  %t4193 = icmp eq i64 %t4191, %t4192
  %t4194 = xor i1 %t4193, 1
  br label %logic.end879
logic.end879:
  %t4195 = phi i1 [ 0, %int.end877 ], [ %t4194, %logic.rhs878 ]
  %t4196 = call i64 @ruuf_check(ptr getelementptr ([28 x i8], ptr @.str.35, i64 0, i64 0), i1 %t4195)
  %t4197 = load i64, ptr %t3838
  %t4198 = sext i64 %t4197 to i128
  %t4199 = sext i64 %t4196 to i128
  %t4200 = add i128 %t4198, %t4199
  %t4201 = icmp slt i128 %t4200, -2147483648
  %t4202 = icmp sgt i128 %t4200, 2147483647
  %t4203 = or i1 %t4201, %t4202
  br i1 %t4203, label %int.slow880, label %int.fast881
int.slow880:
  %t4204 = call i64 @ruu_rt_intop(i32 0, i64 %t4197, i64 %t4196, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 68, i32 7)
  br label %int.end882
int.fast881:
  %t4205 = trunc i128 %t4200 to i64
  br label %int.end882
int.end882:
  %t4206 = phi i64 [ %t4204, %int.slow880 ], [ %t4205, %int.fast881 ]
  store i64 %t4206, ptr %t3838
  %t4207 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4146, i64 %t4207)
  %t4208 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3aring(ptr %t4146, i64 20, i64 20, i64 10, i64 3, i64 %t4208)
  %t4209 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 20)
  %t4210 = load i64, ptr %t3844
  %t4211 = icmp eq i64 %t4209, %t4210
  br i1 %t4211, label %logic.rhs883, label %logic.end884
logic.rhs883:
  %t4212 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 28, i64 20)
  %t4213 = load i64, ptr %t3840
  %t4214 = icmp eq i64 %t4212, %t4213
  br label %logic.end884
logic.end884:
  %t4215 = phi i1 [ 0, %int.end882 ], [ %t4214, %logic.rhs883 ]
  %t4216 = call i64 @ruuf_check(ptr getelementptr ([16 x i8], ptr @.str.36, i64 0, i64 0), i1 %t4215)
  %t4217 = load i64, ptr %t3838
  %t4218 = sext i64 %t4217 to i128
  %t4219 = sext i64 %t4216 to i128
  %t4220 = add i128 %t4218, %t4219
  %t4221 = icmp slt i128 %t4220, -2147483648
  %t4222 = icmp sgt i128 %t4220, 2147483647
  %t4223 = or i1 %t4221, %t4222
  br i1 %t4223, label %int.slow885, label %int.fast886
int.slow885:
  %t4224 = call i64 @ruu_rt_intop(i32 0, i64 %t4217, i64 %t4216, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 71, i32 7)
  br label %int.end887
int.fast886:
  %t4225 = trunc i128 %t4220 to i64
  br label %int.end887
int.end887:
  %t4226 = phi i64 [ %t4224, %int.slow885 ], [ %t4225, %int.fast886 ]
  store i64 %t4226, ptr %t3838
  %t4227 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4146, i64 %t4227)
  %t4228 = load i64, ptr %t3842
  call void @ruuf_gfx_fb$3a$3afill_round_rect(ptr %t4146, i64 5, i64 5, i64 30, i64 20, i64 8, i64 %t4228)
  %t4229 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 5, i64 5)
  %t4230 = load i64, ptr %t3844
  %t4231 = icmp eq i64 %t4229, %t4230
  %t4232 = call i64 @ruuf_check(ptr getelementptr ([22 x i8], ptr @.str.37, i64 0, i64 0), i1 %t4231)
  %t4233 = load i64, ptr %t3838
  %t4234 = sext i64 %t4233 to i128
  %t4235 = sext i64 %t4232 to i128
  %t4236 = add i128 %t4234, %t4235
  %t4237 = icmp slt i128 %t4236, -2147483648
  %t4238 = icmp sgt i128 %t4236, 2147483647
  %t4239 = or i1 %t4237, %t4238
  br i1 %t4239, label %int.slow888, label %int.fast889
int.slow888:
  %t4240 = call i64 @ruu_rt_intop(i32 0, i64 %t4233, i64 %t4232, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 76, i32 7)
  br label %int.end890
int.fast889:
  %t4241 = trunc i128 %t4236 to i64
  br label %int.end890
int.end890:
  %t4242 = phi i64 [ %t4240, %int.slow888 ], [ %t4241, %int.fast889 ]
  store i64 %t4242, ptr %t3838
  %t4243 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 15)
  %t4244 = load i64, ptr %t3842
  %t4245 = icmp eq i64 %t4243, %t4244
  br i1 %t4245, label %logic.rhs891, label %logic.end892
logic.rhs891:
  %t4246 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 5)
  %t4247 = load i64, ptr %t3842
  %t4248 = icmp eq i64 %t4246, %t4247
  br label %logic.end892
logic.end892:
  %t4249 = phi i1 [ 0, %int.end890 ], [ %t4248, %logic.rhs891 ]
  br i1 %t4249, label %logic.rhs893, label %logic.end894
logic.rhs893:
  %t4250 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 5, i64 15)
  %t4251 = load i64, ptr %t3842
  %t4252 = icmp eq i64 %t4250, %t4251
  br label %logic.end894
logic.end894:
  %t4253 = phi i1 [ 0, %logic.end892 ], [ %t4252, %logic.rhs893 ]
  %t4254 = call i64 @ruuf_check(ptr getelementptr ([27 x i8], ptr @.str.38, i64 0, i64 0), i1 %t4253)
  %t4255 = load i64, ptr %t3838
  %t4256 = sext i64 %t4255 to i128
  %t4257 = sext i64 %t4254 to i128
  %t4258 = add i128 %t4256, %t4257
  %t4259 = icmp slt i128 %t4258, -2147483648
  %t4260 = icmp sgt i128 %t4258, 2147483647
  %t4261 = or i1 %t4259, %t4260
  br i1 %t4261, label %int.slow895, label %int.fast896
int.slow895:
  %t4262 = call i64 @ruu_rt_intop(i32 0, i64 %t4255, i64 %t4254, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 77, i32 7)
  br label %int.end897
int.fast896:
  %t4263 = trunc i128 %t4258 to i64
  br label %int.end897
int.end897:
  %t4264 = phi i64 [ %t4262, %int.slow895 ], [ %t4263, %int.fast896 ]
  store i64 %t4264, ptr %t3838
  %t4265 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4146, i64 %t4265)
  %t4266 = load i64, ptr %t3842
  call void @ruuf_gfx_fb$3a$3astroke_round_rect(ptr %t4146, i64 5, i64 5, i64 30, i64 20, i64 8, i64 2, i64 %t4266)
  %t4267 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 15)
  %t4268 = load i64, ptr %t3844
  %t4269 = icmp eq i64 %t4267, %t4268
  br i1 %t4269, label %logic.rhs898, label %logic.end899
logic.rhs898:
  %t4270 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 5)
  %t4271 = load i64, ptr %t3842
  %t4272 = icmp eq i64 %t4270, %t4271
  br label %logic.end899
logic.end899:
  %t4273 = phi i1 [ 0, %int.end897 ], [ %t4272, %logic.rhs898 ]
  br i1 %t4273, label %logic.rhs900, label %logic.end901
logic.rhs900:
  %t4274 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4146, i64 20, i64 6)
  %t4275 = load i64, ptr %t3842
  %t4276 = icmp eq i64 %t4274, %t4275
  br label %logic.end901
logic.end901:
  %t4277 = phi i1 [ 0, %logic.end899 ], [ %t4276, %logic.rhs900 ]
  %t4278 = call i64 @ruuf_check(ptr getelementptr ([22 x i8], ptr @.str.39, i64 0, i64 0), i1 %t4277)
  %t4279 = load i64, ptr %t3838
  %t4280 = sext i64 %t4279 to i128
  %t4281 = sext i64 %t4278 to i128
  %t4282 = add i128 %t4280, %t4281
  %t4283 = icmp slt i128 %t4282, -2147483648
  %t4284 = icmp sgt i128 %t4282, 2147483647
  %t4285 = or i1 %t4283, %t4284
  br i1 %t4285, label %int.slow902, label %int.fast903
int.slow902:
  %t4286 = call i64 @ruu_rt_intop(i32 0, i64 %t4279, i64 %t4278, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 80, i32 7)
  br label %int.end904
int.fast903:
  %t4287 = trunc i128 %t4282 to i64
  br label %int.end904
int.end904:
  %t4288 = phi i64 [ %t4286, %int.slow902 ], [ %t4287, %int.fast903 ]
  store i64 %t4288, ptr %t3838
  %t4289 = call i64 @ruuf_gfx_fb$3a$3atext_width(ptr getelementptr ([4 x i8], ptr @.str.41, i64 0, i64 0), i64 1)
  %t4290 = icmp eq i64 %t4289, 17
  br i1 %t4290, label %logic.rhs905, label %logic.end906
logic.rhs905:
  %t4291 = call i64 @ruuf_gfx_fb$3a$3atext_width(ptr getelementptr ([4 x i8], ptr @.str.41, i64 0, i64 0), i64 2)
  %t4292 = icmp eq i64 %t4291, 34
  br label %logic.end906
logic.end906:
  %t4293 = phi i1 [ 0, %int.end904 ], [ %t4292, %logic.rhs905 ]
  br i1 %t4293, label %logic.rhs907, label %logic.end908
logic.rhs907:
  %t4294 = call i64 @ruuf_gfx_fb$3a$3atext_width(ptr getelementptr ([1 x i8], ptr @.str.42, i64 0, i64 0), i64 3)
  %t4295 = icmp eq i64 %t4294, 0
  br label %logic.end908
logic.end908:
  %t4296 = phi i1 [ 0, %logic.end906 ], [ %t4295, %logic.rhs907 ]
  %t4297 = call i64 @ruuf_check(ptr getelementptr ([11 x i8], ptr @.str.40, i64 0, i64 0), i1 %t4296)
  %t4298 = load i64, ptr %t3838
  %t4299 = sext i64 %t4298 to i128
  %t4300 = sext i64 %t4297 to i128
  %t4301 = add i128 %t4299, %t4300
  %t4302 = icmp slt i128 %t4301, -2147483648
  %t4303 = icmp sgt i128 %t4301, 2147483647
  %t4304 = or i1 %t4302, %t4303
  br i1 %t4304, label %int.slow909, label %int.fast910
int.slow909:
  %t4305 = call i64 @ruu_rt_intop(i32 0, i64 %t4298, i64 %t4297, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 83, i32 7)
  br label %int.end911
int.fast910:
  %t4306 = trunc i128 %t4301 to i64
  br label %int.end911
int.end911:
  %t4307 = phi i64 [ %t4305, %int.slow909 ], [ %t4306, %int.fast910 ]
  store i64 %t4307, ptr %t3838
  %t4308 = call ptr @ruuf_gfx_fb$3a$3anew_canvas(i64 20, i64 10)
  store ptr %t4308, ptr %t4309
  %t4310 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4309, i64 %t4310)
  %t4311 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t4309, ptr getelementptr ([2 x i8], ptr @.str.12, i64 0, i64 0), i64 0, i64 0, i64 1, i64 %t4311)
  %t4312 = call i64 @ruuf_gfx_fb$3a$3achecksum(ptr %t4309)
  %t4313 = call i64 @ruuf_gfx_fb$3a$3achecksum(ptr %t4309)
  %t4314 = icmp eq i64 %t4312, %t4313
  br i1 %t4314, label %logic.rhs912, label %logic.end913
logic.rhs912:
  %t4315 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 2, i64 3)
  %t4316 = load i64, ptr %t3844
  %t4317 = icmp eq i64 %t4315, %t4316
  br label %logic.end913
logic.end913:
  %t4318 = phi i1 [ 0, %int.end911 ], [ %t4317, %logic.rhs912 ]
  %t4319 = call i64 @ruuf_check(ptr getelementptr ([20 x i8], ptr @.str.43, i64 0, i64 0), i1 %t4318)
  %t4320 = load i64, ptr %t3838
  %t4321 = sext i64 %t4320 to i128
  %t4322 = sext i64 %t4319 to i128
  %t4323 = add i128 %t4321, %t4322
  %t4324 = icmp slt i128 %t4323, -2147483648
  %t4325 = icmp sgt i128 %t4323, 2147483647
  %t4326 = or i1 %t4324, %t4325
  br i1 %t4326, label %int.slow914, label %int.fast915
int.slow914:
  %t4327 = call i64 @ruu_rt_intop(i32 0, i64 %t4320, i64 %t4319, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 87, i32 7)
  br label %int.end916
int.fast915:
  %t4328 = trunc i128 %t4323 to i64
  br label %int.end916
int.end916:
  %t4329 = phi i64 [ %t4327, %int.slow914 ], [ %t4328, %int.fast915 ]
  store i64 %t4329, ptr %t3838
  %t4330 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t4309, ptr getelementptr ([2 x i8], ptr @.str.44, i64 0, i64 0), i64 0, i64 0, i64 1, i64 %t4330)
  store i64 0, ptr %t4331
  store i64 0, ptr %t4332
  br label %while.cond917
while.cond917:
  %t4333 = load i64, ptr %t4332
  %t4334 = icmp slt i64 %t4333, 7
  br i1 %t4334, label %while.body918, label %while.end919
while.body918:
  store i64 0, ptr %t4335
  br label %while.cond920
while.cond920:
  %t4336 = load i64, ptr %t4335
  %t4337 = icmp slt i64 %t4336, 5
  br i1 %t4337, label %while.body921, label %while.end922
while.body921:
  %t4338 = load i64, ptr %t4335
  %t4339 = load i64, ptr %t4332
  %t4340 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 %t4338, i64 %t4339)
  %t4341 = load i64, ptr %t3840
  %t4342 = icmp eq i64 %t4340, %t4341
  br i1 %t4342, label %if.then923, label %if.end924
if.then923:
  %t4343 = load i64, ptr %t4331
  %t4344 = sext i64 %t4343 to i128
  %t4345 = sext i64 1 to i128
  %t4346 = add i128 %t4344, %t4345
  %t4347 = icmp slt i128 %t4346, -2147483648
  %t4348 = icmp sgt i128 %t4346, 2147483647
  %t4349 = or i1 %t4347, %t4348
  br i1 %t4349, label %int.slow925, label %int.fast926
int.slow925:
  %t4350 = call i64 @ruu_rt_intop(i32 0, i64 %t4343, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 94, i32 48)
  br label %int.end927
int.fast926:
  %t4351 = trunc i128 %t4346 to i64
  br label %int.end927
int.end927:
  %t4352 = phi i64 [ %t4350, %int.slow925 ], [ %t4351, %int.fast926 ]
  store i64 %t4352, ptr %t4331
  br label %if.end924
if.end924:
  %t4353 = load i64, ptr %t4335
  %t4354 = sext i64 %t4353 to i128
  %t4355 = sext i64 1 to i128
  %t4356 = add i128 %t4354, %t4355
  %t4357 = icmp slt i128 %t4356, -2147483648
  %t4358 = icmp sgt i128 %t4356, 2147483647
  %t4359 = or i1 %t4357, %t4358
  br i1 %t4359, label %int.slow928, label %int.fast929
int.slow928:
  %t4360 = call i64 @ruu_rt_intop(i32 0, i64 %t4353, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 95, i32 9)
  br label %int.end930
int.fast929:
  %t4361 = trunc i128 %t4356 to i64
  br label %int.end930
int.end930:
  %t4362 = phi i64 [ %t4360, %int.slow928 ], [ %t4361, %int.fast929 ]
  store i64 %t4362, ptr %t4335
  br label %while.cond920
while.end922:
  %t4363 = load i64, ptr %t4332
  %t4364 = sext i64 %t4363 to i128
  %t4365 = sext i64 1 to i128
  %t4366 = add i128 %t4364, %t4365
  %t4367 = icmp slt i128 %t4366, -2147483648
  %t4368 = icmp sgt i128 %t4366, 2147483647
  %t4369 = or i1 %t4367, %t4368
  br i1 %t4369, label %int.slow931, label %int.fast932
int.slow931:
  %t4370 = call i64 @ruu_rt_intop(i32 0, i64 %t4363, i64 1, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 97, i32 7)
  br label %int.end933
int.fast932:
  %t4371 = trunc i128 %t4366 to i64
  br label %int.end933
int.end933:
  %t4372 = phi i64 [ %t4370, %int.slow931 ], [ %t4371, %int.fast932 ]
  store i64 %t4372, ptr %t4332
  br label %while.cond917
while.end919:
  %t4373 = load i64, ptr %t4331
  %t4374 = icmp sge i64 %t4373, 9
  br i1 %t4374, label %logic.rhs934, label %logic.end935
logic.rhs934:
  %t4375 = load i64, ptr %t4331
  %t4376 = icmp sle i64 %t4375, 17
  br label %logic.end935
logic.end935:
  %t4377 = phi i1 [ 0, %while.end919 ], [ %t4376, %logic.rhs934 ]
  br i1 %t4377, label %logic.rhs936, label %logic.end937
logic.rhs936:
  %t4378 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 5, i64 0)
  %t4379 = load i64, ptr %t3844
  %t4380 = icmp eq i64 %t4378, %t4379
  br label %logic.end937
logic.end937:
  %t4381 = phi i1 [ 0, %logic.end935 ], [ %t4380, %logic.rhs936 ]
  br i1 %t4381, label %logic.rhs938, label %logic.end939
logic.rhs938:
  %t4382 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 0, i64 7)
  %t4383 = load i64, ptr %t3844
  %t4384 = icmp eq i64 %t4382, %t4383
  br label %logic.end939
logic.end939:
  %t4385 = phi i1 [ 0, %logic.end937 ], [ %t4384, %logic.rhs938 ]
  %t4386 = call i64 @ruuf_check(ptr getelementptr ([48 x i8], ptr @.str.45, i64 0, i64 0), i1 %t4385)
  %t4387 = load i64, ptr %t3838
  %t4388 = sext i64 %t4387 to i128
  %t4389 = sext i64 %t4386 to i128
  %t4390 = add i128 %t4388, %t4389
  %t4391 = icmp slt i128 %t4390, -2147483648
  %t4392 = icmp sgt i128 %t4390, 2147483647
  %t4393 = or i1 %t4391, %t4392
  br i1 %t4393, label %int.slow940, label %int.fast941
int.slow940:
  %t4394 = call i64 @ruu_rt_intop(i32 0, i64 %t4387, i64 %t4386, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 99, i32 7)
  br label %int.end942
int.fast941:
  %t4395 = trunc i128 %t4390 to i64
  br label %int.end942
int.end942:
  %t4396 = phi i64 [ %t4394, %int.slow940 ], [ %t4395, %int.fast941 ]
  store i64 %t4396, ptr %t3838
  %t4397 = call ptr @ruuf_gfx_fb$3a$3anew_canvas(i64 20, i64 16)
  store ptr %t4397, ptr %t4398
  %t4399 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4398, i64 %t4399)
  %t4400 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t4398, ptr getelementptr ([2 x i8], ptr @.str.44, i64 0, i64 0), i64 0, i64 0, i64 2, i64 %t4400)
  %t4401 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4398, i64 0, i64 0)
  %t4402 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4398, i64 1, i64 1)
  %t4403 = icmp eq i64 %t4401, %t4402
  br i1 %t4403, label %logic.rhs943, label %logic.end944
logic.rhs943:
  %t4404 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4398, i64 9, i64 13)
  %t4405 = load i64, ptr %t3844
  %t4406 = icmp eq i64 %t4404, %t4405
  br label %logic.end944
logic.end944:
  %t4407 = phi i1 [ 0, %int.end942 ], [ %t4406, %logic.rhs943 ]
  br i1 %t4407, label %logic.rhs945, label %logic.end946
logic.rhs945:
  %t4408 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4398, i64 10, i64 0)
  %t4409 = load i64, ptr %t3844
  %t4410 = icmp eq i64 %t4408, %t4409
  br label %logic.end946
logic.end946:
  %t4411 = phi i1 [ 0, %logic.end944 ], [ %t4410, %logic.rhs945 ]
  %t4412 = call i64 @ruuf_check(ptr getelementptr ([26 x i8], ptr @.str.46, i64 0, i64 0), i1 %t4411)
  %t4413 = load i64, ptr %t3838
  %t4414 = sext i64 %t4413 to i128
  %t4415 = sext i64 %t4412 to i128
  %t4416 = add i128 %t4414, %t4415
  %t4417 = icmp slt i128 %t4416, -2147483648
  %t4418 = icmp sgt i128 %t4416, 2147483647
  %t4419 = or i1 %t4417, %t4418
  br i1 %t4419, label %int.slow947, label %int.fast948
int.slow947:
  %t4420 = call i64 @ruu_rt_intop(i32 0, i64 %t4413, i64 %t4412, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 103, i32 7)
  br label %int.end949
int.fast948:
  %t4421 = trunc i128 %t4416 to i64
  br label %int.end949
int.end949:
  %t4422 = phi i64 [ %t4420, %int.slow947 ], [ %t4421, %int.fast948 ]
  store i64 %t4422, ptr %t3838
  %t4423 = load i64, ptr %t3844
  call void @ruuf_gfx_fb$3a$3aclear(ptr %t4309, i64 %t4423)
  %t4424 = load i64, ptr %t3840
  call void @ruuf_gfx_fb$3a$3adraw_text(ptr %t4309, ptr getelementptr ([3 x i8], ptr @.str.47, i64 0, i64 0), i64 0, i64 0, i64 1, i64 %t4424)
  %t4425 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 0, i64 0)
  %t4426 = load i64, ptr %t3840
  %t4427 = icmp eq i64 %t4425, %t4426
  br i1 %t4427, label %logic.rhs950, label %logic.end951
logic.rhs950:
  %t4428 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 4, i64 6)
  %t4429 = load i64, ptr %t3840
  %t4430 = icmp eq i64 %t4428, %t4429
  br label %logic.end951
logic.end951:
  %t4431 = phi i1 [ 0, %int.end949 ], [ %t4430, %logic.rhs950 ]
  br i1 %t4431, label %logic.rhs952, label %logic.end953
logic.rhs952:
  %t4432 = call i64 @ruuf_gfx_fb$3a$3apx_get(ptr %t4309, i64 2, i64 3)
  %t4433 = load i64, ptr %t3844
  %t4434 = icmp eq i64 %t4432, %t4433
  br label %logic.end953
logic.end953:
  %t4435 = phi i1 [ 0, %logic.end951 ], [ %t4434, %logic.rhs952 ]
  %t4436 = call i64 @ruuf_check(ptr getelementptr ([30 x i8], ptr @.str.48, i64 0, i64 0), i1 %t4435)
  %t4437 = load i64, ptr %t3838
  %t4438 = sext i64 %t4437 to i128
  %t4439 = sext i64 %t4436 to i128
  %t4440 = add i128 %t4438, %t4439
  %t4441 = icmp slt i128 %t4440, -2147483648
  %t4442 = icmp sgt i128 %t4440, 2147483647
  %t4443 = or i1 %t4441, %t4442
  br i1 %t4443, label %int.slow954, label %int.fast955
int.slow954:
  %t4444 = call i64 @ruu_rt_intop(i32 0, i64 %t4437, i64 %t4436, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 106, i32 7)
  br label %int.end956
int.fast955:
  %t4445 = trunc i128 %t4440 to i64
  br label %int.end956
int.end956:
  %t4446 = phi i64 [ %t4444, %int.slow954 ], [ %t4445, %int.fast955 ]
  store i64 %t4446, ptr %t3838
  %t4447 = load i64, ptr %t3844
  %t4448 = call ptr @ruuf_gfx_fb$3a$3anew_ui(i64 %t4447)
  store ptr %t4448, ptr %t4449
  %t4450 = load i64, ptr %t3842
  %t4451 = call i64 @ruuf_gfx_fb$3a$3aadd_button(ptr %t4449, i64 10, i64 10, i64 40, i64 20, ptr getelementptr ([2 x i8], ptr @.str.49, i64 0, i64 0), i64 %t4450)
  store i64 %t4451, ptr %t4452
  %t4453 = load i64, ptr %t3840
  %t4454 = call i64 @ruuf_gfx_fb$3a$3aadd_button(ptr %t4449, i64 30, i64 10, i64 40, i64 20, ptr getelementptr ([2 x i8], ptr @.str.50, i64 0, i64 0), i64 %t4453)
  store i64 %t4454, ptr %t4455
  %t4456 = load i64, ptr %t4452
  %t4457 = icmp eq i64 %t4456, 0
  br i1 %t4457, label %logic.rhs957, label %logic.end958
logic.rhs957:
  %t4458 = load i64, ptr %t4455
  %t4459 = icmp eq i64 %t4458, 1
  br label %logic.end958
logic.end958:
  %t4460 = phi i1 [ 0, %int.end956 ], [ %t4459, %logic.rhs957 ]
  %t4461 = call i64 @ruuf_check(ptr getelementptr ([11 x i8], ptr @.str.51, i64 0, i64 0), i1 %t4460)
  %t4462 = load i64, ptr %t3838
  %t4463 = sext i64 %t4462 to i128
  %t4464 = sext i64 %t4461 to i128
  %t4465 = add i128 %t4463, %t4464
  %t4466 = icmp slt i128 %t4465, -2147483648
  %t4467 = icmp sgt i128 %t4465, 2147483647
  %t4468 = or i1 %t4466, %t4467
  br i1 %t4468, label %int.slow959, label %int.fast960
int.slow959:
  %t4469 = call i64 @ruu_rt_intop(i32 0, i64 %t4462, i64 %t4461, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 112, i32 7)
  br label %int.end961
int.fast960:
  %t4470 = trunc i128 %t4465 to i64
  br label %int.end961
int.end961:
  %t4471 = phi i64 [ %t4469, %int.slow959 ], [ %t4470, %int.fast960 ]
  store i64 %t4471, ptr %t3838
  %t4472 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t4449, i64 15, i64 15)
  %t4473 = load i64, ptr %t4452
  %t4474 = icmp eq i64 %t4472, %t4473
  br i1 %t4474, label %logic.rhs962, label %logic.end963
logic.rhs962:
  %t4475 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t4449, i64 35, i64 15)
  %t4476 = load i64, ptr %t4455
  %t4477 = icmp eq i64 %t4475, %t4476
  br label %logic.end963
logic.end963:
  %t4478 = phi i1 [ 0, %int.end961 ], [ %t4477, %logic.rhs962 ]
  br i1 %t4478, label %logic.rhs964, label %logic.end965
logic.rhs964:
  %t4479 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t4449, i64 69, i64 29)
  %t4480 = load i64, ptr %t4455
  %t4481 = icmp eq i64 %t4479, %t4480
  br label %logic.end965
logic.end965:
  %t4482 = phi i1 [ 0, %logic.end963 ], [ %t4481, %logic.rhs964 ]
  br i1 %t4482, label %logic.rhs966, label %logic.end967
logic.rhs966:
  %t4483 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t4449, i64 70, i64 29)
  %t4484 = icmp eq i64 %t4483, -1
  br label %logic.end967
logic.end967:
  %t4485 = phi i1 [ 0, %logic.end965 ], [ %t4484, %logic.rhs966 ]
  br i1 %t4485, label %logic.rhs968, label %logic.end969
logic.rhs968:
  %t4486 = call i64 @ruuf_gfx_fb$3a$3abutton_at(ptr %t4449, i64 9, i64 15)
  %t4487 = icmp eq i64 %t4486, -1
  br label %logic.end969
logic.end969:
  %t4488 = phi i1 [ 0, %logic.end967 ], [ %t4487, %logic.rhs968 ]
  %t4489 = call i64 @ruuf_check(ptr getelementptr ([26 x i8], ptr @.str.52, i64 0, i64 0), i1 %t4488)
  %t4490 = load i64, ptr %t3838
  %t4491 = sext i64 %t4490 to i128
  %t4492 = sext i64 %t4489 to i128
  %t4493 = add i128 %t4491, %t4492
  %t4494 = icmp slt i128 %t4493, -2147483648
  %t4495 = icmp sgt i128 %t4493, 2147483647
  %t4496 = or i1 %t4494, %t4495
  br i1 %t4496, label %int.slow970, label %int.fast971
int.slow970:
  %t4497 = call i64 @ruu_rt_intop(i32 0, i64 %t4490, i64 %t4489, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 113, i32 7)
  br label %int.end972
int.fast971:
  %t4498 = trunc i128 %t4493 to i64
  br label %int.end972
int.end972:
  %t4499 = phi i64 [ %t4497, %int.slow970 ], [ %t4498, %int.fast971 ]
  store i64 %t4499, ptr %t3838
  call void @ruuf_gfx_fb$3a$3apointer_down(ptr %t4449, i64 15, i64 15)
  %t4500 = load ptr, ptr %t4449
  %t4501 = getelementptr i8, ptr %t4500, i64 8
  %t4502 = load ptr, ptr %t4501
  %t4503 = getelementptr i8, ptr %t4502, i64 0
  %t4504 = load i64, ptr %t4503
  %t4505 = icmp ult i64 0, %t4504
  br i1 %t4505, label %idx.ok974, label %idx.trap973
idx.trap973:
  call i64 @ruu_rt_check_index(i64 0, i64 %t4504, ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 115, i32 46)
  br label %idx.ok974
idx.ok974:
  %t4506 = getelementptr i8, ptr %t4502, i64 16
  %t4507 = load ptr, ptr %t4506
  %t4508 = mul i64 0, 8
  %t4509 = getelementptr i8, ptr %t4507, i64 %t4508
  %t4510 = load ptr, ptr %t4509
  %t4511 = getelementptr i8, ptr %t4510, i64 48
  %t4512 = load i1, ptr %t4511
  br i1 %t4512, label %logic.rhs975, label %logic.end976
logic.rhs975:
  %t4513 = load ptr, ptr %t4449
  %t4514 = getelementptr i8, ptr %t4513, i64 16
  %t4515 = load i64, ptr %t4514
  %t4516 = load i64, ptr %t4452
  %t4517 = icmp eq i64 %t4515, %t4516
  br label %logic.end976
logic.end976:
  %t4518 = phi i1 [ 0, %idx.ok974 ], [ %t4517, %logic.rhs975 ]
  %t4519 = call i64 @ruuf_check(ptr getelementptr ([17 x i8], ptr @.str.53, i64 0, i64 0), i1 %t4518)
  %t4520 = load i64, ptr %t3838
  %t4521 = sext i64 %t4520 to i128
  %t4522 = sext i64 %t4519 to i128
  %t4523 = add i128 %t4521, %t4522
  %t4524 = icmp slt i128 %t4523, -2147483648
  %t4525 = icmp sgt i128 %t4523, 2147483647
  %t4526 = or i1 %t4524, %t4525
  br i1 %t4526, label %int.slow977, label %int.fast978
int.slow977:
  %t4527 = call i64 @ruu_rt_intop(i32 0, i64 %t4520, i64 %t4519, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 115, i32 7)
  br label %int.end979
int.fast978:
  %t4528 = trunc i128 %t4523 to i64
  br label %int.end979
int.end979:
  %t4529 = phi i64 [ %t4527, %int.slow977 ], [ %t4528, %int.fast978 ]
  store i64 %t4529, ptr %t3838
  %t4530 = call i64 @ruuf_gfx_fb$3a$3apointer_up(ptr %t4449, i64 15, i64 15)
  store i64 %t4530, ptr %t4531
  %t4532 = load i64, ptr %t4531
  %t4533 = load i64, ptr %t4452
  %t4534 = icmp eq i64 %t4532, %t4533
  br i1 %t4534, label %logic.rhs980, label %logic.end981
logic.rhs980:
  %t4535 = load ptr, ptr %t4449
  %t4536 = getelementptr i8, ptr %t4535, i64 8
  %t4537 = load ptr, ptr %t4536
  %t4538 = getelementptr i8, ptr %t4537, i64 0
  %t4539 = load i64, ptr %t4538
  %t4540 = icmp ult i64 0, %t4539
  br i1 %t4540, label %idx.ok983, label %idx.trap982
idx.trap982:
  call i64 @ruu_rt_check_index(i64 0, i64 %t4539, ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 117, i32 87)
  br label %idx.ok983
idx.ok983:
  %t4541 = getelementptr i8, ptr %t4537, i64 16
  %t4542 = load ptr, ptr %t4541
  %t4543 = mul i64 0, 8
  %t4544 = getelementptr i8, ptr %t4542, i64 %t4543
  %t4545 = load ptr, ptr %t4544
  %t4546 = getelementptr i8, ptr %t4545, i64 48
  %t4547 = load i1, ptr %t4546
  %t4548 = xor i1 %t4547, 1
  br label %logic.end981
logic.end981:
  %t4549 = phi i1 [ 0, %int.end979 ], [ %t4548, %idx.ok983 ]
  br i1 %t4549, label %logic.rhs984, label %logic.end985
logic.rhs984:
  %t4550 = load ptr, ptr %t4449
  %t4551 = getelementptr i8, ptr %t4550, i64 24
  %t4552 = load i64, ptr %t4551
  %t4553 = load i64, ptr %t4452
  %t4554 = icmp eq i64 %t4552, %t4553
  br label %logic.end985
logic.end985:
  %t4555 = phi i1 [ 0, %logic.end981 ], [ %t4554, %logic.rhs984 ]
  %t4556 = call i64 @ruuf_check(ptr getelementptr ([46 x i8], ptr @.str.54, i64 0, i64 0), i1 %t4555)
  %t4557 = load i64, ptr %t3838
  %t4558 = sext i64 %t4557 to i128
  %t4559 = sext i64 %t4556 to i128
  %t4560 = add i128 %t4558, %t4559
  %t4561 = icmp slt i128 %t4560, -2147483648
  %t4562 = icmp sgt i128 %t4560, 2147483647
  %t4563 = or i1 %t4561, %t4562
  br i1 %t4563, label %int.slow986, label %int.fast987
int.slow986:
  %t4564 = call i64 @ruu_rt_intop(i32 0, i64 %t4557, i64 %t4556, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 117, i32 7)
  br label %int.end988
int.fast987:
  %t4565 = trunc i128 %t4560 to i64
  br label %int.end988
int.end988:
  %t4566 = phi i64 [ %t4564, %int.slow986 ], [ %t4565, %int.fast987 ]
  store i64 %t4566, ptr %t3838
  call void @ruuf_gfx_fb$3a$3apointer_down(ptr %t4449, i64 15, i64 15)
  call void @ruuf_gfx_fb$3a$3apointer_move(ptr %t4449, i64 100, i64 100)
  %t4567 = load ptr, ptr %t4449
  %t4568 = getelementptr i8, ptr %t4567, i64 8
  %t4569 = load ptr, ptr %t4568
  %t4570 = getelementptr i8, ptr %t4569, i64 0
  %t4571 = load i64, ptr %t4570
  %t4572 = icmp ult i64 0, %t4571
  br i1 %t4572, label %idx.ok990, label %idx.trap989
idx.trap989:
  call i64 @ruu_rt_check_index(i64 0, i64 %t4571, ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 120, i32 53)
  br label %idx.ok990
idx.ok990:
  %t4573 = getelementptr i8, ptr %t4569, i64 16
  %t4574 = load ptr, ptr %t4573
  %t4575 = mul i64 0, 8
  %t4576 = getelementptr i8, ptr %t4574, i64 %t4575
  %t4577 = load ptr, ptr %t4576
  %t4578 = getelementptr i8, ptr %t4577, i64 48
  %t4579 = load i1, ptr %t4578
  %t4580 = xor i1 %t4579, 1
  %t4581 = call i64 @ruuf_check(ptr getelementptr ([23 x i8], ptr @.str.55, i64 0, i64 0), i1 %t4580)
  %t4582 = load i64, ptr %t3838
  %t4583 = sext i64 %t4582 to i128
  %t4584 = sext i64 %t4581 to i128
  %t4585 = add i128 %t4583, %t4584
  %t4586 = icmp slt i128 %t4585, -2147483648
  %t4587 = icmp sgt i128 %t4585, 2147483647
  %t4588 = or i1 %t4586, %t4587
  br i1 %t4588, label %int.slow991, label %int.fast992
int.slow991:
  %t4589 = call i64 @ruu_rt_intop(i32 0, i64 %t4582, i64 %t4581, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 120, i32 7)
  br label %int.end993
int.fast992:
  %t4590 = trunc i128 %t4585 to i64
  br label %int.end993
int.end993:
  %t4591 = phi i64 [ %t4589, %int.slow991 ], [ %t4590, %int.fast992 ]
  store i64 %t4591, ptr %t3838
  call void @ruuf_gfx_fb$3a$3apointer_move(ptr %t4449, i64 15, i64 15)
  %t4592 = load ptr, ptr %t4449
  %t4593 = getelementptr i8, ptr %t4592, i64 8
  %t4594 = load ptr, ptr %t4593
  %t4595 = getelementptr i8, ptr %t4594, i64 0
  %t4596 = load i64, ptr %t4595
  %t4597 = icmp ult i64 0, %t4596
  br i1 %t4597, label %idx.ok995, label %idx.trap994
idx.trap994:
  call i64 @ruu_rt_check_index(i64 0, i64 %t4596, ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 122, i32 56)
  br label %idx.ok995
idx.ok995:
  %t4598 = getelementptr i8, ptr %t4594, i64 16
  %t4599 = load ptr, ptr %t4598
  %t4600 = mul i64 0, 8
  %t4601 = getelementptr i8, ptr %t4599, i64 %t4600
  %t4602 = load ptr, ptr %t4601
  %t4603 = getelementptr i8, ptr %t4602, i64 48
  %t4604 = load i1, ptr %t4603
  %t4605 = call i64 @ruuf_check(ptr getelementptr ([27 x i8], ptr @.str.56, i64 0, i64 0), i1 %t4604)
  %t4606 = load i64, ptr %t3838
  %t4607 = sext i64 %t4606 to i128
  %t4608 = sext i64 %t4605 to i128
  %t4609 = add i128 %t4607, %t4608
  %t4610 = icmp slt i128 %t4609, -2147483648
  %t4611 = icmp sgt i128 %t4609, 2147483647
  %t4612 = or i1 %t4610, %t4611
  br i1 %t4612, label %int.slow996, label %int.fast997
int.slow996:
  %t4613 = call i64 @ruu_rt_intop(i32 0, i64 %t4606, i64 %t4605, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 122, i32 7)
  br label %int.end998
int.fast997:
  %t4614 = trunc i128 %t4609 to i64
  br label %int.end998
int.end998:
  %t4615 = phi i64 [ %t4613, %int.slow996 ], [ %t4614, %int.fast997 ]
  store i64 %t4615, ptr %t3838
  call void @ruuf_gfx_fb$3a$3apointer_move(ptr %t4449, i64 100, i64 100)
  %t4616 = call i64 @ruuf_gfx_fb$3a$3apointer_up(ptr %t4449, i64 100, i64 100)
  store i64 %t4616, ptr %t4617
  %t4618 = load i64, ptr %t4617
  %t4619 = icmp eq i64 %t4618, -1
  br i1 %t4619, label %logic.rhs999, label %logic.end1000
logic.rhs999:
  %t4620 = load ptr, ptr %t4449
  %t4621 = getelementptr i8, ptr %t4620, i64 24
  %t4622 = load i64, ptr %t4621
  %t4623 = icmp eq i64 %t4622, -1
  br label %logic.end1000
logic.end1000:
  %t4624 = phi i1 [ 0, %int.end998 ], [ %t4623, %logic.rhs999 ]
  %t4625 = call i64 @ruuf_check(ptr getelementptr ([41 x i8], ptr @.str.57, i64 0, i64 0), i1 %t4624)
  %t4626 = load i64, ptr %t3838
  %t4627 = sext i64 %t4626 to i128
  %t4628 = sext i64 %t4625 to i128
  %t4629 = add i128 %t4627, %t4628
  %t4630 = icmp slt i128 %t4629, -2147483648
  %t4631 = icmp sgt i128 %t4629, 2147483647
  %t4632 = or i1 %t4630, %t4631
  br i1 %t4632, label %int.slow1001, label %int.fast1002
int.slow1001:
  %t4633 = call i64 @ruu_rt_intop(i32 0, i64 %t4626, i64 %t4625, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 125, i32 7)
  br label %int.end1003
int.fast1002:
  %t4634 = trunc i128 %t4629 to i64
  br label %int.end1003
int.end1003:
  %t4635 = phi i64 [ %t4633, %int.slow1001 ], [ %t4634, %int.fast1002 ]
  store i64 %t4635, ptr %t3838
  call void @ruuf_gfx_fb$3a$3apointer_down(ptr %t4449, i64 150, i64 150)
  %t4636 = load ptr, ptr %t4449
  %t4637 = getelementptr i8, ptr %t4636, i64 16
  %t4638 = load i64, ptr %t4637
  %t4639 = icmp eq i64 %t4638, -1
  br i1 %t4639, label %logic.rhs1004, label %logic.end1005
logic.rhs1004:
  %t4640 = call i64 @ruuf_gfx_fb$3a$3apointer_up(ptr %t4449, i64 150, i64 150)
  %t4641 = icmp eq i64 %t4640, -1
  br label %logic.end1005
logic.end1005:
  %t4642 = phi i1 [ 0, %int.end1003 ], [ %t4641, %logic.rhs1004 ]
  %t4643 = call i64 @ruuf_check(ptr getelementptr ([17 x i8], ptr @.str.58, i64 0, i64 0), i1 %t4642)
  %t4644 = load i64, ptr %t3838
  %t4645 = sext i64 %t4644 to i128
  %t4646 = sext i64 %t4643 to i128
  %t4647 = add i128 %t4645, %t4646
  %t4648 = icmp slt i128 %t4647, -2147483648
  %t4649 = icmp sgt i128 %t4647, 2147483647
  %t4650 = or i1 %t4648, %t4649
  br i1 %t4650, label %int.slow1006, label %int.fast1007
int.slow1006:
  %t4651 = call i64 @ruu_rt_intop(i32 0, i64 %t4644, i64 %t4643, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 127, i32 7)
  br label %int.end1008
int.fast1007:
  %t4652 = trunc i128 %t4647 to i64
  br label %int.end1008
int.end1008:
  %t4653 = phi i64 [ %t4651, %int.slow1006 ], [ %t4652, %int.fast1007 ]
  store i64 %t4653, ptr %t3838
  %t4654 = load i64, ptr %t3840
  %t4655 = call i64 @ruuf_gfx_fb$3a$3aadd_label(ptr %t4449, i64 0, i64 0, ptr getelementptr ([2 x i8], ptr @.str.59, i64 0, i64 0), i64 1, i64 %t4654)
  store i64 %t4655, ptr %t4656
  %t4657 = load i64, ptr %t4656
  call void @ruuf_gfx_fb$3a$3aset_label(ptr %t4449, i64 %t4657, ptr getelementptr ([6 x i8], ptr @.str.60, i64 0, i64 0))
  %t4658 = load ptr, ptr %t4449
  %t4659 = getelementptr i8, ptr %t4658, i64 0
  %t4660 = load ptr, ptr %t4659
  %t4661 = getelementptr i8, ptr %t4660, i64 0
  %t4662 = load i64, ptr %t4661
  %t4663 = icmp ult i64 0, %t4662
  br i1 %t4663, label %idx.ok1010, label %idx.trap1009
idx.trap1009:
  call i64 @ruu_rt_check_index(i64 0, i64 %t4662, ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 130, i32 38)
  br label %idx.ok1010
idx.ok1010:
  %t4664 = getelementptr i8, ptr %t4660, i64 16
  %t4665 = load ptr, ptr %t4664
  %t4666 = mul i64 0, 8
  %t4667 = getelementptr i8, ptr %t4665, i64 %t4666
  %t4668 = load ptr, ptr %t4667
  %t4669 = getelementptr i8, ptr %t4668, i64 16
  %t4670 = load ptr, ptr %t4669
  %t4671 = call i32 @ruu_rt_streq(ptr %t4670, ptr getelementptr ([6 x i8], ptr @.str.60, i64 0, i64 0))
  %t4672 = icmp ne i32 %t4671, 0
  %t4673 = call i64 @ruuf_check(ptr getelementptr ([10 x i8], ptr @.str.61, i64 0, i64 0), i1 %t4672)
  %t4674 = load i64, ptr %t3838
  %t4675 = sext i64 %t4674 to i128
  %t4676 = sext i64 %t4673 to i128
  %t4677 = add i128 %t4675, %t4676
  %t4678 = icmp slt i128 %t4677, -2147483648
  %t4679 = icmp sgt i128 %t4677, 2147483647
  %t4680 = or i1 %t4678, %t4679
  br i1 %t4680, label %int.slow1011, label %int.fast1012
int.slow1011:
  %t4681 = call i64 @ruu_rt_intop(i32 0, i64 %t4674, i64 %t4673, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0), ptr getelementptr ([20 x i8], ptr @.str.15, i64 0, i64 0), i32 130, i32 7)
  br label %int.end1013
int.fast1012:
  %t4682 = trunc i128 %t4677 to i64
  br label %int.end1013
int.end1013:
  %t4683 = phi i64 [ %t4681, %int.slow1011 ], [ %t4682, %int.fast1012 ]
  store i64 %t4683, ptr %t3838
  %t4684 = load i64, ptr %t3838
  %t4685 = call ptr @ruu_rt_i64_to_string(i64 %t4684, ptr getelementptr ([6 x i8], ptr @.str.1, i64 0, i64 0))
  %t4686 = call ptr @ruu_rt_concat(ptr %t4685, ptr getelementptr ([8 x i8], ptr @.str.62, i64 0, i64 0))
  call void @ruu_rt_free(ptr %t4685)
  call void @ruu_rt_print(ptr %t4686)
  call void @ruu_rt_free(ptr %t4686)
  %t4687 = load i64, ptr %t3838
  %t4688 = load ptr, ptr %t4449
  %t4689 = getelementptr i8, ptr %t4688, i64 0
  %t4690 = load ptr, ptr %t4689
  call void @ruu_rt_vec_free_elems_fields(ptr %t4690, ptr @.elemfields.0, i64 1)
  %t4691 = getelementptr i8, ptr %t4688, i64 8
  %t4692 = load ptr, ptr %t4691
  call void @ruu_rt_vec_free_elems_fields(ptr %t4692, ptr @.elemfields.1, i64 1)
  call void @ruu_rt_free(ptr %t4688)
  %t4693 = load ptr, ptr %t4398
  call void @ruu_rt_free(ptr %t4693)
  %t4694 = load ptr, ptr %t4309
  call void @ruu_rt_free(ptr %t4694)
  %t4695 = load ptr, ptr %t4146
  call void @ruu_rt_free(ptr %t4695)
  %t4696 = load ptr, ptr %t3929
  call void @ruu_rt_free(ptr %t4696)
  %t4697 = load i32, ptr @ruu_call_depth
  %t4698 = sub i32 %t4697, 1
  store i32 %t4698, ptr @ruu_call_depth
  ret i64 %t4687
}
@__main_argc_argv = hidden alias i32 (i32, ptr), ptr @main
define i32 @ruu_prog_main(i32 %argc, ptr %argv) {
entry:
  call void @ruu_rt_set_args(i32 %argc, ptr %argv)
  call void @ruu_init_globals()
  %r = call i64 @ruuf_main()
  %c = trunc i64 %r to i32
  %m = and i32 %c, 255
  ret i32 %m
}
define i32 @main(i32 %argc, ptr %argv) {
entry:
  %rc = call i32 @ruu_rt_main_on_big_stack(ptr @ruu_prog_main, i32 %argc, ptr %argv)
  ret i32 %rc
}
