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
@.str.0 = private unnamed_addr constant [9 x i8] c"lit9.ruu\00"
@.str.1 = private unnamed_addr constant [4 x i8] c"lit\00"
@.str.2 = private unnamed_addr constant [7 x i8] c"uint64\00"
@.str.3 = private unnamed_addr constant [6 x i8] c"int64\00"
@.elemfields.0 = private unnamed_addr constant [2 x i64] [i64 0, i64 0]
@.str.4 = private unnamed_addr constant [5 x i8] c"acc \00"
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
define ptr @ruuf_main() {
entry:
  %t12 = alloca ptr
  %t29 = alloca i64
  %t30 = alloca i64
  %t31 = alloca i64
  %t38 = alloca ptr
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
  call void @ruu_rt_stack_trap(ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 3, i32 1)
  unreachable
stk.ok4:
  %t3 = add i32 %t2, 1
  store i32 %t3, ptr @ruu_call_depth
  %t11 = call ptr @ruu_std_os_args(ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 4, i32 11)
  store ptr %t11, ptr %t12
  %t13 = load ptr, ptr %t12
  %t14 = getelementptr i8, ptr %t13, i64 0
  %t15 = load i64, ptr %t14
  %t16 = icmp ult i64 0, %t15
  br i1 %t16, label %idx.ok6, label %idx.trap5
idx.trap5:
  call i64 @ruu_rt_check_index(i64 0, i64 %t15, ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 5, i32 30)
  br label %idx.ok6
idx.ok6:
  %t17 = getelementptr i8, ptr %t13, i64 16
  %t18 = load ptr, ptr %t17
  %t19 = mul i64 0, 8
  %t20 = getelementptr i8, ptr %t18, i64 %t19
  %t21 = load ptr, ptr %t20
  %t22 = call ptr @ruu_std_str_parse_int(ptr %t21)
  %t23 = load i64, ptr %t22
  %t24 = icmp eq i64 %t23, 0
  br i1 %t24, label %try.ok7, label %try.err8
try.err8:
  %t25 = load i32, ptr @ruu_call_depth
  %t26 = sub i32 %t25, 1
  store i32 %t26, ptr @ruu_call_depth
  ret ptr %t22
try.ok7:
  %t27 = getelementptr i8, ptr %t22, i64 8
  %t28 = load i64, ptr %t27
  br label %try.join9
try.join9:
  store i64 %t28, ptr %t29
  store i64 0, ptr %t30
  store i64 0, ptr %t31
  br label %while.cond10
while.cond10:
  %t32 = load i64, ptr %t30
  %t33 = load i64, ptr %t29
  %t34 = icmp slt i64 %t32, %t33
  br i1 %t34, label %while.body11, label %while.end12
while.body11:
  %t35 = call ptr @ruu_rt_alloc(i64 8)
  %t36 = call ptr @ruu_rt_vec_new()
  %t37 = getelementptr i8, ptr %t35, i64 0
  store ptr %t36, ptr %t37
  store ptr %t35, ptr %t38
  %t39 = load ptr, ptr %t38
  %t40 = getelementptr i8, ptr %t39, i64 0
  %t41 = load ptr, ptr %t40
  %t42 = call ptr @ruu_rt_alloc(i64 16)
  %t43 = getelementptr i8, ptr %t42, i64 0
  store ptr getelementptr ([4 x i8], ptr @.str.1, i64 0, i64 0), ptr %t43
  %t44 = load i64, ptr %t30
  %t45 = getelementptr i8, ptr %t42, i64 8
  store i64 %t44, ptr %t45
  %t46 = getelementptr i8, ptr %t42, i64 0
  %t47 = load ptr, ptr %t46
  %t48 = call ptr @ruu_rt_str_dup(ptr %t47)
  store ptr %t48, ptr %t46
  %t49 = call ptr @ruu_rt_vec_push_slot(ptr %t41)
  store ptr %t42, ptr %t49
  %t50 = load i64, ptr %t31
  %t51 = load ptr, ptr %t38
  %t52 = getelementptr i8, ptr %t51, i64 0
  %t53 = load ptr, ptr %t52
  %t54 = getelementptr i8, ptr %t53, i64 0
  %t55 = load i64, ptr %t54
  %t56 = icmp ult i64 0, %t55
  br i1 %t56, label %idx.ok14, label %idx.trap13
idx.trap13:
  call i64 @ruu_rt_check_index(i64 0, i64 %t55, ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 11, i32 31)
  br label %idx.ok14
idx.ok14:
  %t57 = getelementptr i8, ptr %t53, i64 16
  %t58 = load ptr, ptr %t57
  %t59 = mul i64 0, 8
  %t60 = getelementptr i8, ptr %t58, i64 %t59
  %t61 = load ptr, ptr %t60
  %t62 = getelementptr i8, ptr %t61, i64 0
  %t63 = load ptr, ptr %t62
  %t64 = call i64 @ruu_rt_len(ptr %t63)
  %t65 = icmp ugt i64 %t64, 9223372036854775807
  br i1 %t65, label %cast.slow15, label %cast.fast16
cast.slow15:
  %t66 = call i64 @ruu_rt_cast(i64 %t64, ptr getelementptr ([7 x i8], ptr @.str.2, i64 0, i64 0), ptr getelementptr ([6 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 11, i32 51)
  br label %cast.end17
cast.fast16:
  br label %cast.end17
cast.end17:
  %t67 = phi i64 [ %t66, %cast.slow15 ], [ %t64, %cast.fast16 ]
  %t68 = sext i64 %t50 to i128
  %t69 = sext i64 %t67 to i128
  %t70 = add i128 %t68, %t69
  %t71 = icmp slt i128 %t70, -9223372036854775808
  %t72 = icmp sgt i128 %t70, 9223372036854775807
  %t73 = or i1 %t71, %t72
  br i1 %t73, label %int.slow18, label %int.fast19
int.slow18:
  %t74 = call i64 @ruu_rt_intop(i32 0, i64 %t50, i64 %t67, ptr getelementptr ([6 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 11, i32 15)
  br label %int.end20
int.fast19:
  %t75 = trunc i128 %t70 to i64
  br label %int.end20
int.end20:
  %t76 = phi i64 [ %t74, %int.slow18 ], [ %t75, %int.fast19 ]
  store i64 %t76, ptr %t31
  %t77 = load i64, ptr %t30
  %t78 = sext i64 %t77 to i128
  %t79 = sext i64 1 to i128
  %t80 = add i128 %t78, %t79
  %t81 = icmp slt i128 %t80, -9223372036854775808
  %t82 = icmp sgt i128 %t80, 9223372036854775807
  %t83 = or i1 %t81, %t82
  br i1 %t83, label %int.slow21, label %int.fast22
int.slow21:
  %t84 = call i64 @ruu_rt_intop(i32 0, i64 %t77, i64 1, ptr getelementptr ([6 x i8], ptr @.str.3, i64 0, i64 0), ptr getelementptr ([9 x i8], ptr @.str.0, i64 0, i64 0), i32 12, i32 11)
  br label %int.end23
int.fast22:
  %t85 = trunc i128 %t80 to i64
  br label %int.end23
int.end23:
  %t86 = phi i64 [ %t84, %int.slow21 ], [ %t85, %int.fast22 ]
  store i64 %t86, ptr %t30
  %t87 = load ptr, ptr %t38
  %t88 = getelementptr i8, ptr %t87, i64 0
  %t89 = load ptr, ptr %t88
  call void @ruu_rt_vec_free_elems_fields(ptr %t89, ptr @.elemfields.0, i64 1)
  call void @ruu_rt_free(ptr %t87)
  br label %while.cond10
while.end12:
  %t90 = load i64, ptr %t31
  %t91 = call ptr @ruu_rt_i64_to_string(i64 %t90, ptr getelementptr ([6 x i8], ptr @.str.3, i64 0, i64 0))
  %t92 = call ptr @ruu_rt_concat(ptr getelementptr ([5 x i8], ptr @.str.4, i64 0, i64 0), ptr %t91)
  call void @ruu_rt_free(ptr %t91)
  call void @ruu_rt_print(ptr %t92)
  call void @ruu_rt_free(ptr %t92)
  %t93 = call ptr @ruu_rt_alloc(i64 16)
  store i64 0, ptr %t93
  %t94 = load i32, ptr @ruu_call_depth
  %t95 = sub i32 %t94, 1
  store i32 %t95, ptr @ruu_call_depth
  ret ptr %t93
}
@__main_argc_argv = hidden alias i32 (i32, ptr), ptr @main
define i32 @ruu_prog_main(i32 %argc, ptr %argv) {
entry:
  call void @ruu_rt_set_args(i32 %argc, ptr %argv)
  call void @ruu_init_globals()
  %r = call ptr @ruuf_main()
  %c = call i32 @ruu_rt_main_result(ptr %r)
  ret i32 %c
}
define i32 @main(i32 %argc, ptr %argv) {
entry:
  %rc = call i32 @ruu_rt_main_on_big_stack(ptr @ruu_prog_main, i32 %argc, ptr %argv)
  ret i32 %rc
}
