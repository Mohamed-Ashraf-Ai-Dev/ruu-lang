import io

p = 'docs/STDLIB.md'
s = open(p).read()

old = "function. 374 functions in total across 21 modules (binary 20, collections 51, core 15, ffi 5, float 38, fs 19,"
new = "function. 357 functions in total across 21 modules (binary 20, collections 51, core 15, ffi 5, float 21, fs 19,"
assert s.count(old) == 1
s = s.replace(old, new)

i = s.index("### float\n")
j = s.index("### path\n")
newsec = """### float

`float::` is the exact side of IEEE-754 float64: 21 functions, and every one of them is an
operation that a machine instruction computes exactly. That is why the digits a program prints are
the same on the interpreter, the js backend, native and wasm. Every function is total: nothing
traps and a NaN propagates. `math::` stays the integer and decimal side (plus the float helpers that
stop the program on a non-finite argument); reach for `float::` when the value can be anything.

Constants: `pi`, `e`, `epsilon`, `max_value`, `min_positive`, `infinity`, `nan`.
Classification: `is_nan`, `is_finite`, `is_infinite`, `sign` (NaN in, NaN out; `-0.0` keeps its
sign). Rounding: `abs`, `floor`, `ceil`, `trunc`, `round` (halves away from zero, C's `round`),
`round_half_even` (C's `rint` in the default rounding mode), `fract` (`x - trunc(x)`). Roots:
`sqrt`. Interpolation: `lerp(a, b, t)` and `clamp(x, lo, hi)`, which answers NaN when the bounds are
reversed.

A value out of the domain is the IEEE answer, not an error: `sqrt(-1.0)` is NaN,
`floor(infinity)` is Infinity, `clamp(nan, 1.0, 2.0)` is NaN. Ask `float::is_nan` or
`float::is_finite` before printing one.

**The transcendentals are not here.** `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, `exp`,
`exp2`, `log` (natural), `log2`, `log10`, `pow`, `cbrt`, `hypot`, `deg_to_rad` and `rad_to_deg` live
in the plain-Ruu module `fmath` (`import fmath;`, below). Asking each backend's own libm for them
would make `exp(1.0)` differ in the last bit between the interpreter, the JavaScript engine, the
native build and wasm, and a language that answers the same question two ways is not worth much.
`fmath` is one algorithm written in Ruu, so all four backends agree by construction. The cost is
speed, and it is a deliberate trade: no native fast path goes into the backends for these unless it
can be proven bit-equal to the Ruu one. `sqrt` is the exception, because the hardware instruction
gives the exact answer and every engine returns it.

`tests/stdruu/fmath_pure.ruu` pins the exact bits `fmath` produces, and
`tests/std_llvm/float_math.ruu` does the same for `float::`.

"""
s = s[:i] + newsec + s[j:]

old2 = """`fmath` (float64): `floor`, `ceil`, `trunc`, `round` (halves away from zero), `fract`, `is_nan`,
`is_finite`, `clamp(x, lo, hi)`. NaN and the infinities pass through unchanged (`fract` of an
infinity is NaN); a whole-number float (|x| >= 4e15) is returned as is; the sign of zero is kept.
`clamp` gives NaN when `lo` or `hi` is NaN or `lo > hi`.

`float::` above covers the same ground from the host library with no import; `fmath` stays for the
projects that already import it, and for a program that wants the float helpers as plain Ruu source.
"""
new2 = """`fmath` (float64) is where the transcendental functions live: they are plain Ruu source, one
algorithm that runs on every backend, so `sin(1.0)` and `exp(1.0)` are bit-identical on the
interpreter, the js backend, native and wasm. `float::` does not have them (see "float" above).

Rounding and classification: `floor`, `ceil`, `trunc`, `round` (halves away from zero),
`round_half_even` (ties to even), `fract`, `is_nan`, `is_finite`, `is_infinite`, `is_whole`,
`sign`, `abs`, `copysign`. NaN and the infinities pass through unchanged (`fract` of an infinity is
NaN); a whole-number float (|x| >= 4e15) is returned as is; the sign of zero is kept.
Roots and powers: `sqrt`, `cbrt`, `pow(x, y)` (C99: `pow(1, NaN)` is 1, `pow(-1, +-infinity)` is 1,
and an infinite exponent is decided by |x| alone), `powi(x, n)`, `exp`, `exp2`, `expm1`, `log`
(natural), `log1p`, `log2`, `log10`, `log_base(x, b)`, `hypot`. Trigonometry: `sin`, `cos`, `tan`,
`asin`, `acos`, `atan`, `atan2(y, x)`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`,
`deg_to_rad`, `rad_to_deg`. Interpolation and range helpers: `lerp`, `clamp(x, lo, hi)`,
`saturate`, `step`, `smoothstep`, `inverse_lerp`, `remap`, `wrap`, `wrap_angle`, `angle_delta`,
`min`, `max`, `min3`, `max3`, `fmod`, `round_to(x, places)`, `approx_eq`, `is_close`, `fma`.
Constants: `epsilon()`, `max_value()`, `min_positive()`, `infinity()`, `nan()`, which give exactly
what the `float::` constants of the same name give.

`clamp` gives NaN when `lo` or `hi` is NaN or `lo > hi`; `min`/`max` let a NaN argument lose.
`tests/stdruu/fmath_pure.ruu` pins the exact value of every transcendental above and the domain
answers, so a change of one unit in the last place fails on all four backends.
"""
assert s.count(old2) == 1
s = s.replace(old2, new2)
open(p, 'w').write(s)

p = 'docs/AI-GUIDE.md'
s = open(p).read()
old3 = "| `math` / `float` / `fmath` | `math`: exact integer and decimal maths, `pow`, rounding, `min`/`max`; `float`: the IEEE-754 surface (`sin`, `exp`, `ln`, `hypot`, `round_half_even`, ...), total, NaN in and NaN out; `fmath`: the same idea as plain Ruu source |"
new3 = "| `math` / `float` / `fmath` | `math`: exact integer and decimal maths, `pow`, rounding, `min`/`max`; `float`: the exact side of IEEE-754 (`floor`, `round_half_even`, `sqrt`, `clamp`, the constants, the classification predicates), total, NaN in and NaN out; `fmath`: the transcendentals as plain Ruu source (`sin`, `exp`, `log`, `pow`, `hypot`, `atan2`, ...), bit-identical on every backend, which is why they are not in `float` |"
assert s.count(old3) == 1
s = s.replace(old3, new3)
open(p, 'w').write(s)
print('docs ok')
