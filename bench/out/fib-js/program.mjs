// Compiled from Ruu by the ruu js backend.
import * as R from './ruu-runtime.mjs';

R.setStructFields({"StdError":["code","message"],"JsonArray":["items"],"JsonObject":["keys","vals"],"Map":["keys","values"],"StrMap":["keys","values"],"StrSet":["items"]});
R.setCaps(["args"]);
R.setNetAllow([]);

R.setFsRoot(undefined);

const $w1 = { line: 6, col: 16, file: "fib.ruu" };
const $w2 = { line: 6, col: 29, file: "fib.ruu" };
const $w3 = { line: 6, col: 21, file: "fib.ruu" };
const $w4 = { line: 4, col: 1, file: "fib.ruu" };
const $w5 = { line: 11, col: 14, file: "fib.ruu" };
const $w6 = { line: 9, col: 1, file: "fib.ruu" };

function $f_fib($v__f_fib_n) {
  R.enterCall($w4);
  const $j1 = R.jenter();
  try {
    if (($v__f_fib_n < 2n)) {
        return $v__f_fib_n;
    }
    return R.addB($f_fib(R.subB($v__f_fib_n, 1n, -2147483648n, 2147483647n, "int32", $w1)), $f_fib(R.subB($v__f_fib_n, 2n, -2147483648n, 2147483647n, "int32", $w2)), -2147483648n, 2147483647n, "int32", $w3);
  } catch ($return) {
    if ($return instanceof R.RuuReturn) return $return.value;
    throw $return;
  } finally {
    R.jexit($j1);
    R.leaveCall();
  }
}
function $f_main() {
  R.enterCall($w6);
  const $j2 = R.jenter();
  try {
    let $v_1_n_1 = 32;
    let $v_1_args_2 = R.osCall("os::args", [], $w5);
    {
      const $it1 = R.deref($v_1_args_2).$vec.slice();
      for (const $el2 of $it1) {
        const $v_1_a_3 = R.clone($el2);
      if (R.deepEq($v_1_a_3, "quick")) {
          $v_1_n_1 = 22;
      }
      }
    }
    let $v_1_r_4 = Number($f_fib(BigInt($v_1_n_1)));
    R.print(("RESULT " + R.to_string(BigInt($v_1_r_4))));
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
