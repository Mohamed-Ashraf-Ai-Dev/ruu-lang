// Compiled from Ruu by the ruu js backend.
import * as R from './ruu-runtime.mjs';

R.setStructFields({"StdError":["code","message"],"JsonArray":["items"],"JsonObject":["keys","vals"],"Map":["keys","values"],"StrMap":["keys","values"],"StrSet":["items"]});
R.setCaps(["args"]);
R.setNetAllow([]);

R.setFsRoot(undefined);

const $w1 = { line: 6, col: 14, file: "sort_int.ruu" };
const $w2 = { line: 16, col: 12, file: "sort_int.ruu" };
const $w3 = { line: 16, col: 21, file: "sort_int.ruu" };
const $w4 = { line: 17, col: 14, file: "sort_int.ruu" };
const $w5 = { line: 18, col: 7, file: "sort_int.ruu" };
const $w6 = { line: 20, col: 16, file: "sort_int.ruu" };
const $w7 = { line: 24, col: 24, file: "sort_int.ruu" };
const $w8 = { line: 24, col: 28, file: "sort_int.ruu" };
const $w9 = { line: 24, col: 16, file: "sort_int.ruu" };
const $w10 = { line: 24, col: 39, file: "sort_int.ruu" };
const $w11 = { line: 25, col: 7, file: "sort_int.ruu" };
const $w12 = { line: 4, col: 1, file: "sort_int.ruu" };

function $f_main() {
  R.enterCall($w12);
  const $j1 = R.jenter();
  try {
    let $v_1_n_1 = 300000n;
    let $v_1_args_2 = R.osCall("os::args", [], $w1);
    {
      const $it1 = R.deref($v_1_args_2).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_a_3 = R.clone($el2);
      if (R.deepEq($v_1_a_3, "quick")) {
          $v_1_n_1 = 30000n;
      }
      }
    }
    let $v_1_v_4 = R.vec_new();
    let $v_1_x_5 = 123456789n;
    let $v_1_i_6 = 0n;
    while (($v_1_i_6 < $v_1_n_1)) {
      $v_1_x_5 = R.remB(R.mulB($v_1_x_5, 48271n, 0n, 18446744073709551615n, "uint64", $w2), 2147483647n, $w3);
      R.vec_push(R.ref(() => $v_1_v_4, ($x) => { $v_1_v_4 = $x; }), R.fit($v_1_x_5, "int64", $w4));
      $v_1_i_6 = R.addB($v_1_i_6, 1n, 0n, 18446744073709551615n, "uint64", $w5);
    }
    let $v_1_sorted_7 = R.collCall("collections::sort_int", [$v_1_v_4], $w6);
    let $v_1_sum_8 = 0n;
    let $v_1_j_9 = 0n;
    while (($v_1_j_9 < $v_1_n_1)) {
      $v_1_sum_8 = R.remB(R.addB($v_1_sum_8, R.remB(R.indexGet($v_1_sorted_7, $v_1_j_9, $w7), 1000003n, $w8), -9223372036854775808n, 9223372036854775807n, "int64", $w9), 1000003n, $w10);
      $v_1_j_9 = R.addB($v_1_j_9, 1n, 0n, 18446744073709551615n, "uint64", $w11);
    }
    R.print(("RESULT " + R.to_string($v_1_sum_8)));
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.jexit($j1);
    R.leaveCall();
  }
}
const $vt = {

};
await R.runEntry($f_main,import.meta.url,false,null);
