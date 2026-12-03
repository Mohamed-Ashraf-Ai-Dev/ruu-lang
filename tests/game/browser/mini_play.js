(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const px = () => { const c = document.querySelector('#ui canvas'); const d = c.getContext('2d').getImageData(0, 0, 320, 200).data; let mn = 999, mx = -1, my = -1; for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) { const i = (y * 320 + x) * 4; if (d[i] === 0x88 && d[i+1] === 0xc0 && d[i+2] === 0xd0) { if (x < mn) mn = x; if (x > mx) mx = x; if (y > my) my = y; } } return mn < 999 ? 'x=' + mn + '..' + mx + ' bottom y=' + my : 'none'; };
  const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
  const txt = () => 0;
  // 1. keyboard right
  out.push('start ' + px()); key('keydown', 'ArrowRight'); await sleep(700); key('keyup', 'ArrowRight'); out.push('after keyboard right ' + px());
  // 2. fake gamepad: stick left, button 0 pressed
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ connected: true, id: 'stub', mapping: 'standard', axes: [-0.9, 0], buttons: [{ pressed: false, value: 0 }] }] });
  await sleep(900); out.push('after pad stick left ' + px());
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [{ connected: true, id: 'stub', mapping: 'standard', axes: [0, 0], buttons: [{ pressed: true, value: 1 }] }] });
  await sleep(120); out.push('pad jump (mid air) ' + px()); await sleep(40);
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
  // 3. touch: hold the > button
  const b = [...document.querySelectorAll('#ui button')];
  b[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await sleep(600); b[1].dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); out.push('after touch > ' + px());
  b[2].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await sleep(100); b[2].dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  return out.join(' ; ');
})()
