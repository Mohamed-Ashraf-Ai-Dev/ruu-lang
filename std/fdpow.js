// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// x ** y by the fdlibm e_pow.c algorithm, written out here so that the result does not depend on
// the JavaScript engine's own Math.pow (which differs between engine versions). The C code the
// llvm and wasm backends use (fp_pow in compiler/backend/llvm.js) is the same algorithm step for
// step; tests/pow_float.test.js compares them. No fused multiply-add anywhere.
const fdBuf = new DataView(new ArrayBuffer(8));
const fdHi = (x) => { fdBuf.setFloat64(0, x); return fdBuf.getInt32(0); };
const fdLo = (x) => { fdBuf.setFloat64(0, x); return fdBuf.getUint32(4); };
const fdSetHi = (x, h) => { fdBuf.setFloat64(0, x); fdBuf.setInt32(0, h | 0); return fdBuf.getFloat64(0); };
const fdSetLo = (x, l) => { fdBuf.setFloat64(0, x); fdBuf.setUint32(4, l >>> 0); return fdBuf.getFloat64(0); };
// z * 2^n for a z in [0.5, 2): the fdlibm scalbn, one rounding when the result is subnormal.
function fdScalbn(z, n) {
  let hx = fdHi(z);
  let k = (hx & 0x7ff00000) >> 20;
  k += n;
  if (k > 0x7fe) return Infinity * (hx < 0 ? -1 : 1);
  if (k > 0) return fdSetHi(z, (hx & 0x800fffff) | (k << 20));
  if (k <= -54) return 1.0e-300 * 1.0e-300 * (hx < 0 ? -1 : 1);
  k += 54;
  return fdSetHi(z, (hx & 0x800fffff) | (k << 20)) * 5.55111512312578270212e-17;
}
export function fdPow(x, y) {
  const bp = [1.0, 1.5], dpH = [0.0, 5.84962487220764160156e-01], dpL = [0.0, 1.35003920212974897128e-08];
  const zero = 0.0, one = 1.0, two = 2.0, two53 = 9007199254740992.0, huge = 1.0e300, tiny = 1.0e-300;
  const L1 = 5.99999999999994648725e-01, L2 = 4.28571428578550184252e-01, L3 = 3.33333329818377432918e-01,
    L4 = 2.72728123808534006489e-01, L5 = 2.30660745775561754067e-01, L6 = 2.06975017800338417784e-01,
    P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05,
    P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08,
    lg2 = 6.93147180559945286227e-01, lg2H = 6.93147182464599609375e-01, lg2L = -1.90465429995776804525e-09,
    ovt = 8.0085662595372944372e-17, cp = 9.61796693925975554329e-01, cpH = 9.61796700954437255859e-01,
    cpL = -7.02846165095275826516e-09, ivln2 = 1.44269504088896338700e+00, ivln2H = 1.44269502162933349609e+00,
    ivln2L = 1.92596299112661746887e-08;
  let z, ax, zH, zL, pH, pL, y1, t1, t2, r, s, t, u, v, w;
  let i, j, k, yisint, n;
  const hx = fdHi(x), lx = fdLo(x), hy = fdHi(y), ly = fdLo(y);
  let ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;
  if ((iy | ly) === 0) return one;
  if (ix > 0x7ff00000 || (ix === 0x7ff00000 && lx !== 0) || iy > 0x7ff00000 || (iy === 0x7ff00000 && ly !== 0)) return x + y;
  yisint = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) yisint = 2;
    else if (iy >= 0x3ff00000) {
      k = (iy >> 20) - 0x3ff;
      if (k > 20) { j = ly >>> (52 - k); if (((j << (52 - k)) >>> 0) === ly) yisint = 2 - (j & 1); }
      else if (ly === 0) { j = iy >> (20 - k); if ((j << (20 - k)) === iy) yisint = 2 - (j & 1); }
    }
  }
  if (ly === 0) {
    if (iy === 0x7ff00000) {
      if (((ix - 0x3ff00000) | lx) === 0) return y - y;
      else if (ix >= 0x3ff00000) return hy >= 0 ? y : zero;
      else return hy < 0 ? -y : zero;
    }
    if (iy === 0x3ff00000) { if (hy < 0) return one / x; else return x; }
    if (hy === 0x40000000) return x * x;
    if (hy === 0x3fe00000) { if (hx >= 0) return Math.sqrt(x); }
  }
  ax = Math.abs(x);
  if (lx === 0) {
    if (ix === 0x7ff00000 || ix === 0 || ix === 0x3ff00000) {
      z = ax;
      if (hy < 0) z = one / z;
      if (hx < 0) {
        if (((ix - 0x3ff00000) | yisint) === 0) z = (z - z) / (z - z);
        else if (yisint === 1) z = -z;
      }
      return z;
    }
  }
  n = ((hx >>> 31) - 1) | 0;
  if ((n | yisint) === 0) return (x - x) / (x - x);
  s = one;
  if ((n | (yisint - 1)) === 0) s = -one;
  if (iy > 0x41e00000) {
    if (iy > 0x43f00000) {
      if (ix <= 0x3fefffff) return hy < 0 ? huge * huge : tiny * tiny;
      if (ix >= 0x3ff00000) return hy > 0 ? huge * huge : tiny * tiny;
    }
    if (ix < 0x3fefffff) return hy < 0 ? s * huge * huge : s * tiny * tiny;
    if (ix > 0x3ff00000) return hy > 0 ? s * huge * huge : s * tiny * tiny;
    t = ax - one;
    w = (t * t) * (0.5 - t * (0.3333333333333333333333 - t * 0.25));
    u = ivln2H * t;
    v = t * ivln2L - w * ivln2;
    t1 = u + v;
    t1 = fdSetLo(t1, 0);
    t2 = v - (t1 - u);
  } else {
    let ss, s2, sH, sL, tH, tL;
    n = 0;
    if (ix < 0x00100000) { ax *= two53; n -= 53; ix = fdHi(ax); }
    n += (ix >> 20) - 0x3ff;
    j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    if (j <= 0x3988E) k = 0;
    else if (j < 0xBB67A) k = 1;
    else { k = 0; n += 1; ix -= 0x00100000; }
    ax = fdSetHi(ax, ix);
    u = ax - bp[k];
    v = one / (ax + bp[k]);
    ss = u * v;
    sH = fdSetLo(ss, 0);
    tH = fdSetHi(zero, ((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18));
    tL = ax - (tH - bp[k]);
    sL = v * ((u - sH * tH) - sH * tL);
    s2 = ss * ss;
    r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r += sL * (sH + ss);
    s2 = sH * sH;
    tH = 3.0 + s2 + r;
    tH = fdSetLo(tH, 0);
    tL = r - ((tH - 3.0) - s2);
    u = sH * tH;
    v = sL * tH + tL * ss;
    pH = u + v;
    pH = fdSetLo(pH, 0);
    pL = v - (pH - u);
    zH = cpH * pH;
    zL = cpL * pH + pL * cp + dpL[k];
    t = n;
    t1 = ((zH + zL) + dpH[k]) + t;
    t1 = fdSetLo(t1, 0);
    t2 = zL - (((t1 - t) - dpH[k]) - zH);
  }
  y1 = fdSetLo(y, 0);
  pL = (y - y1) * t1 + y * t2;
  pH = y1 * t1;
  z = pL + pH;
  j = fdHi(z);
  i = fdLo(z) | 0;
  if (j >= 0x40900000) {
    if (((j - 0x40900000) | i) !== 0) return s * huge * huge;
    else if (pL + ovt > z - pH) return s * huge * huge;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    if (((j - 0xc090cc00) | i) !== 0) return s * tiny * tiny;
    else if (pL <= z - pH) return s * tiny * tiny;
  }
  i = j & 0x7fffffff;
  k = (i >> 20) - 0x3ff;
  n = 0;
  if (i > 0x3fe00000) {
    n = j + (0x00100000 >> (k + 1));
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    t = fdSetHi(zero, n & ~(0x000fffff >> k));
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    pH -= t;
  }
  t = pL + pH;
  t = fdSetLo(t, 0);
  u = t * lg2H;
  v = (pL - (t - pH)) * lg2 + t * lg2L;
  z = u + v;
  w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  r = (z * t1) / (t1 - two) - (w + z * w);
  z = one - (r - z);
  j = fdHi(z);
  j += n << 20;
  if ((j >> 20) <= 0) z = fdScalbn(z, n);
  else z = fdSetHi(z, fdHi(z) + (n << 20));
  return s * z;
}
