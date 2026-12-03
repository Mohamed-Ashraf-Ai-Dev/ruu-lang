// Compiled from Ruu by the ruu js backend.
import * as R from './ruu-runtime.mjs';

R.setStructFields({"StdError":["code","message"],"JsonArray":["items"],"JsonObject":["keys","vals"],"Map":["keys","values"],"StrMap":["keys","values"],"StrSet":["items"]});
R.setCaps(["args"]);
R.setNetAllow([]);

R.setFsRoot(undefined);

const $w1 = { line: 9, col: 75, file: "json_roundtrip.ruu" };
const $w2 = { line: 9, col: 114, file: "json_roundtrip.ruu" };
const $w3 = { line: 10, col: 7, file: "json_roundtrip.ruu" };
const $w4 = { line: 4, col: 1, file: "json_roundtrip.ruu" };
const $w5 = { line: 18, col: 14, file: "json_roundtrip.ruu" };
const $w6 = { line: 23, col: 16, file: "json_roundtrip.ruu" };
const $w7 = { line: 28, col: 13, file: "json_roundtrip.ruu" };
const $w8 = { line: 30, col: 37, file: "json_roundtrip.ruu" };
const $w9 = { line: 34, col: 15, file: "json_roundtrip.ruu" };
const $w10 = { line: 36, col: 19, file: "json_roundtrip.ruu" };
const $w11 = { line: 38, col: 23, file: "json_roundtrip.ruu" };
const $w12 = { line: 39, col: 34, file: "json_roundtrip.ruu" };
const $w13 = { line: 40, col: 47, file: "json_roundtrip.ruu" };
const $w14 = { line: 48, col: 11, file: "json_roundtrip.ruu" };
const $w15 = { line: 50, col: 13, file: "json_roundtrip.ruu" };
const $w16 = { line: 52, col: 37, file: "json_roundtrip.ruu" };
const $w17 = { line: 50, col: 7, file: "json_roundtrip.ruu" };
const $w18 = { line: 55, col: 33, file: "json_roundtrip.ruu" };
const $w19 = { line: 24, col: 3, file: "json_roundtrip.ruu" };
const $w20 = { line: 16, col: 1, file: "json_roundtrip.ruu" };

function $f_build_text($v__f_build_text_n) {
  R.enterCall($w4);
  const $j1 = R.jenter();
  try {
    let $v_1_s_1 = "[";
    let $v_1_i_2 = 0n;
    while (($v_1_i_2 < $v__f_build_text_n)) {
      if (($v_1_i_2 > 0n)) {
          $v_1_s_1 = ($v_1_s_1 + ",");
      }
      $v_1_s_1 = ((((((($v_1_s_1 + "{\"id\":") + R.to_string($v_1_i_2)) + ",\"name\":\"item") + R.to_string(R.remB($v_1_i_2, 997n, $w1))) + "\",\"price\":") + R.to_string(R.remB($v_1_i_2, 100n, $w2))) + ".5,\"tags\":[\"a\",\"b\",\"c\"]}");
      $v_1_i_2 = R.addB($v_1_i_2, 1n, 0n, 18446744073709551615n, "uint64", $w3);
    }
    $v_1_s_1 = ($v_1_s_1 + "]");
    return $v_1_s_1;
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.jexit($j1);
    R.leaveCall();
  }
}
function $f_main() {
  R.enterCall($w20);
  const $j2 = R.jenter();
  try {
    let $v_1_n_3 = 20000n;
    let $v_1_args_4 = R.osCall("os::args", [], $w5);
    {
      const $it1 = R.deref($v_1_args_4).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_a_5 = R.clone($el2);
      if (R.deepEq($v_1_a_5, "quick")) {
          $v_1_n_3 = 2000n;
      }
      }
    }
    let $v_1_text_6 = $f_build_text($v_1_n_3);
    let $v_1_parsed_7 = R.jsonCall("json::parse", [$v_1_text_6], $w6);
    {
      const $match3 = R.deref($v_1_parsed_7);
      if (($match3.tag === "Ok" && true)) {
        const $v_1_v_8 = $match3.vals[0];
          let $v_2_sum_9 = 0n;
          let $v_2_count_10 = 0n;
          {
            const $match1 = R.deref(R.jsonCall("json::array_len", [$v_1_v_8], $w7));
            if (($match1.tag === "Ok" && true)) {
              const $v_2_c_11 = R.clone($match1.vals[0]);
                $v_2_count_10 = $v_2_c_11;
            }
            else if (($match1.tag === "Err" && true)) {
              const $v_2_e_12 = R.clone($match1.vals[0]);
                R.print(("ERR " + R.readField($v_2_e_12, "message", $w8)));
            }
          }
          let $v_2_i_13 = 0n;
          while (($v_2_i_13 < $v_2_count_10)) {
            {
              const $match2 = R.deref(R.jsonCall("json::at", [$v_1_v_8, $v_2_i_13], $w9));
              if (($match2 !== null && true)) {
                const $v_2_item_14 = R.clone($match2);
                  {
                    const $match1 = R.deref(R.jsonCall("json::get", [$v_2_item_14, "id"], $w10));
                    if (($match1 !== null && true)) {
                      const $v_3_idv_15 = R.clone($match1);
                        {
                          const $match1 = R.deref(R.jsonCall("json::as_int", [$v_3_idv_15], $w11));
                          if (($match1.tag === "Ok" && true)) {
                            const $v_4_x_16 = R.clone($match1.vals[0]);
                              $v_2_sum_9 = R.addB($v_2_sum_9, $v_4_x_16, -9223372036854775808n, 9223372036854775807n, "int64", $w12);
                          }
                          else if (($match1.tag === "Err" && true)) {
                            const $v_4_e_17 = R.clone($match1.vals[0]);
                              R.print(("ERR " + R.readField($v_4_e_17, "message", $w13)));
                          }
                        }
                    }
                    else if (R.deepEq(null, $match1)) {
                        R.print("ERR missing id");
                    }
                  }
              }
              else if (R.deepEq(null, $match2)) {
                  R.print("ERR missing item");
              }
            }
            $v_2_i_13 = R.addB($v_2_i_13, 1n, 0n, 18446744073709551615n, "uint64", $w14);
          }
          {
            const $match3 = R.deref(R.jsonCall("json::stringify", [$v_1_v_8], $w15));
            if (($match3.tag === "Ok" && true)) {
              const $v_2_out_18 = R.clone($match3.vals[0]);
                R.print(("RESULT " + R.to_string($v_2_sum_9) + ":" + R.to_string(R.len($v_2_out_18))));
            }
            else if (($match3.tag === "Err" && true)) {
              const $v_2_e_19 = R.clone($match3.vals[0]);
                R.print(("ERR " + R.readField($v_2_e_19, "message", $w16)));
            }
            else { R.trap('internal', 'match fell through', $w17); }
          }
      }
      else if (($match3.tag === "Err" && true)) {
        const $v_1_e_20 = $match3.vals[0];
          R.print(("ERR " + R.readField($v_1_e_20, "message", $w18)));
      }
      else { R.trap('internal', 'match fell through', $w19); }
    }
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.jexit($j2);
    R.leaveCall();
  }
}
const $vt = {

};
await R.runEntry($f_main,import.meta.url,false,null);
