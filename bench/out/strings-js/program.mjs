// Compiled from Ruu by the ruu js backend.
import * as R from './ruu-runtime.mjs';

R.setStructFields({"StdError":["code","message"],"JsonArray":["items"],"JsonObject":["keys","vals"],"Map":["keys","values"],"StrMap":["keys","values"],"StrSet":["items"]});
R.setCaps(["args"]);
R.setNetAllow([]);

R.setFsRoot(undefined);

const $w1 = { line: 6, col: 14, file: "strings.ruu" };
const $w2 = { line: 13, col: 34, file: "strings.ruu" };
const $w3 = { line: 14, col: 7, file: "strings.ruu" };
const $w4 = { line: 4, col: 1, file: "strings.ruu" };

function $f_main() {
  R.enterCall($w4);
  const $j1 = R.jenter();
  try {
    let $v_1_n_1 = 200000n;
    let $v_1_args_2 = R.osCall("os::args", [], $w1);
    {
      const $it1 = R.deref($v_1_args_2).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_a_3 = R.clone($el2);
      if (R.deepEq($v_1_a_3, "quick")) {
          $v_1_n_1 = 20000n;
      }
      }
    }
    let $v_1_s_4 = "";
    let $v_1_i_5 = 0n;
    while (($v_1_i_5 < $v_1_n_1)) {
      $v_1_s_4 = ((($v_1_s_4 + "item") + R.to_string(R.remB($v_1_i_5, 1000n, $w2))) + ";");
      $v_1_i_5 = R.addB($v_1_i_5, 1n, 0n, 18446744073709551615n, "uint64", $w3);
    }
    let $v_1_sum_6 = R.len($v_1_s_4);
    R.print(("RESULT " + R.to_string($v_1_sum_6)));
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
