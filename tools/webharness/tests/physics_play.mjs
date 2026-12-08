// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The playable physics demo's windowed path, in a real browser, on the wasm+html target. The
// headless path is asserted in tests/game_physics.test.js on the interpreter and js; nothing there
// can prove a pixel was drawn, which is what this suite is for.
//
// Measured 2026-12-08 on a3e278b + the demo commit, headless Chrome, wasm+html, --cap=args:
//   * the page builds and the program runs: gl::start returns 1 and frame 0 draws, and os::args
//     returns an empty list in the page, so the demo takes its interactive path (a probe that only
//     prints those three facts reports `probe args len 0`, `probe ctx 1`, `probe frame 0 drawn`).
//   * without --cap=args the same page reports `os::args needs the capability ... (os::denied)` and
//     exits 1 before any drawing, so every build here passes the capability.
//   * gl::start appends its own canvas to the page; `#screen` is a hidden 300x150 leftover of the
//     web template and is NOT the drawing surface. Measuring #screen is how this suite first
//     reported a false block.
//   * the drawing surface is 720x480 backing, ~366x244 CSS at this window width, and the pick is
//     visible: green pixels go 28 (pointer parked in the top-left corner) -> 118 (pointer on the
//     stack) with 1242 differing pixels between the two screenshots.
//   * the js backend's html page has no canvas element at all, so only wasm+html can carry a
//     visual claim.
import { strict as assert } from 'node:assert';
import { compare } from '../png.mjs';

const BUILD = { backend: 'wasm', target: 'html', extra: ['--cap=args'] };
const SEL = 'canvas:not(#screen)';

// The canvas is WebGL, so getImageData is not available on it; a compositor screenshot is the
// readback path, and these two counters are the whole assertion surface.
const count = (img) => {
  let lit = 0, green = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3];
    if (a <= 8) continue;
    if ((r + g + b) / 3 > 30) lit++;
    if (g > 180 && r < 160 && b < 200) green++;
  }
  return { lit, green };
};

// The step assist: the character's own, read off the canvas. This is its own scenario - the lip is a
// 20-unit block at x 10..110, taller than the character's 17-unit radius and the shortest kind the
// slide cannot take, and it stands to the LEFT of the spawn at x 120, so this test walks the character
// left into it. Nothing on the right of the spawn (the lift, the one-way platform, the stack) has to
// climb it, which is what keeps this assertion independent of the one-way one.
// Measured 2026-12-08 on the physics lane, wasm+html: the hero rests at y 444.5 on the floor, is at
// y 426 while on the lip, and is back at y 445 after walking right off it, ink 1144-1190 px on every
// sample. The mutation that must flip it is hero.step_up = 0.0: the character then stops at the lip's
// face and never gets higher than its resting y.
const stepTest = {
  name: 'the character steps up a lip taller than its radius and comes back down off it',
  async fn({ page, build }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    await new Promise((r) => setTimeout(r, 900));
    const rest = await heroAt(page);
    await page.ev(key('keydown', 'ArrowLeft'));
    let high = null;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 130));
      const h = await heroAt(page);
      if (!high || h.y < high.y) high = h;
    }
    await page.ev(key('keyup', 'ArrowLeft'));
    assert.ok(high && rest.y - high.y >= 10,
      `the hero rose at least 10 px on the lip walking left: rest y ${rest.y.toFixed(1)} -> ${high ? high.y.toFixed(1) : '-'} at x ${high ? high.x.toFixed(1) : '-'} (the lip is 20 units tall)`);
    await page.ev(key('keydown', 'ArrowRight'));
    let back = high;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 130));
      back = await heroAt(page);
      if (back.x > 160 && Math.abs(back.y - rest.y) < 3) break;
    }
    await page.ev(key('keyup', 'ArrowRight'));
    assert.ok(back.x > 160 && Math.abs(back.y - rest.y) < 3,
      `the hero walked right off the lip and back down to the floor: x ${back.x.toFixed(1)} y ${back.y.toFixed(1)} against a resting y ${rest.y.toFixed(1)}`);
  },
};

// A pointer move as the page sees it. The fractions are of the canvas's CSS box, and the numbers
// this suite reports are CSS pixels at the window width the runner uses (366x244 CSS for a 720x480
// backing store). A backing-store coordinate hardcoded here would land somewhere else at another
// window width and fail for a reason that has nothing to do with the physics.
const moveTo = (fx, fy) => `(() => {
  const c = document.querySelector(${JSON.stringify(SEL)});
  const r = c.getBoundingClientRect();
  const x = r.left + r.width * ${fx}, y = r.top + r.height * ${fy};
  const o = { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' };
  c.dispatchEvent(new PointerEvent('pointermove', o));
  c.dispatchEvent(new MouseEvent('mousemove', o));
  return [Math.round(x), Math.round(y)];
})()`;

export const name = 'physics play demo';

export const tests = [
  {
    name: 'the wasm+html build reaches its draw loop and draws the scene',
    async fn({ page, build }) {
      await page.goto(build('examples/game/physics_play.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1500));
      const box = await page.ev(`(() => { const c = document.querySelector(${JSON.stringify(SEL)});
        const r = c.getBoundingClientRect();
        return { w: c.width, h: c.height, css: Math.round(r.width), left: Math.round(r.left) }; })()`);
      assert.equal(box.w, 720, 'the canvas backing width is the program\'s');
      assert.equal(box.h, 480, 'the canvas backing height is the program\'s');
      assert.ok(box.css > 100, `the canvas is laid out and visible: ${box.css} CSS px wide`);
      const img = await page.screenshot({ selector: SEL });
      const { lit } = count(img);
      assert.ok(lit > 5000, `the scene is drawn: ${lit} lit pixels of ${img.width}x${img.height}`);
      const out = await page.ev(`((document.querySelector('#out') || {}).textContent || '')`);
      assert.ok(!/error|denied/i.test(out), `the page reports no runtime error: ${JSON.stringify(out.slice(0, 200))}`);
      const h = page.health();
      assert.deepEqual(h.errors, [], 'no uncaught errors');
      assert.deepEqual(h.consoleErrors, [], 'no console errors');
    },
  },
  {
    name: 'moving the pointer onto a body draws the pick ray and the hit cross',
    async fn({ page, build, shot }) {
      await page.goto(build('examples/game/physics_play.ruu', BUILD));
      await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
      await new Promise((r) => setTimeout(r, 1200));
      // Control: the pointer parked in the canvas's top-left corner picks nothing, so the only
      // green on screen is the player box. Same page, same frame budget, one variable moved.
      await page.ev(moveTo(0.02, 0.02));
      await new Promise((r) => setTimeout(r, 300));
      const before = await page.screenshot({ selector: SEL });
      const b0 = count(before);
      const at = await page.ev(moveTo(0.42, 0.55));
      await new Promise((r) => setTimeout(r, 400));
      const after = await page.screenshot({ selector: SEL });
      const a0 = count(after);
      await shot(after, 'pick-on-a-body');
      assert.ok(a0.green > b0.green + 40, `the pick drew green pixels: ${b0.green} with the pointer parked, ${a0.green} with it at ${JSON.stringify(at)}`);
      const d = compare(before, after);
      assert.ok(d.diff > 200, `the frames differ where the pick drew: ${d.diff} pixels differ, max channel delta ${d.max}`);
    },
  },
];

// The lift carries the crate. The lift is drawn violet and the crate cyan, so the claim is read off
// the canvas the program drew: the lift rises, and the crate keeps its place on it. A crate left
// behind, a crate pushed out of the platform, and a platform that does not move each fail this
// differently. The colours are far from every other colour the demo draws - the contact dots are
// yellow, the player and the chain blue - because the first version of this test measured a centroid
// polluted by contact dots and reported a crate moving faster than the platform it rode.
const centroid = (img, want) => {
  let n = 0, sy = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3];
    if (a <= 8) continue;
    if (!want(r, g, b)) continue;
    n++;
    sy += Math.floor(i / 4 / img.width);
  }
  return n === 0 ? null : { n, y: sy / n };
};
const isLift = (r, g, b) => r > 120 && r < 190 && g < 110 && b > 235;   // the 6 x 6 marker at the lift's centre
const isCrate = (r, g, b) => r < 140 && g > 200 && b > 220;

tests.push({
  name: 'the lift rises and the crate keeps its place on it, read off the canvas',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    const fps = await page.ev(`new Promise((res) => { let n = 0; const t0 = performance.now();
      const f = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(f); else res(n * 1000 / (performance.now() - t0)); };
      requestAnimationFrame(f); })`);
    // Sample until the lift has actually risen 8 px of canvas, then compare the crate's offset from it
    // across that step. Wall-clock sampling was the first version and it was wrong: the page animates
    // at whatever rate headless Chrome manages (measured below), so two samples 0.9 s apart can bracket
    // almost no motion, and the assertion then measures noise.
    const sample = async () => {
      const img = await page.screenshot({ selector: SEL });
      return { img, lift: centroid(img, isLift), crate: centroid(img, isCrate) };
    };
    let prev = await sample();
    assert.ok(prev.lift && prev.crate,
      `both colours are on screen at the start: lift marker ${prev.lift && prev.lift.n} px, crate ${prev.crate && prev.crate.n} px (page animation frames ${fps.toFixed(1)}/s)`);
    let first = prev, last = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const cur = await sample();
      if (!cur.lift || !cur.crate) { prev = cur; continue; }
      if (cur.lift.y - first.lift.y <= -8) { last = cur; break; }
      prev = cur;
    }
    assert.ok(last, `the lift rose 8 px within 9 s: last lift mean y ${prev.lift ? prev.lift.y.toFixed(1) : 'none'} from ${first.lift.y.toFixed(1)} (page animation frames ${fps.toFixed(1)}/s)`);
    await shot(last.img, 'lift-and-crate');
    const gapA = prev.crate.y - prev.lift.y, gapB = last.crate.y - last.lift.y;
    console.log(`lift-crate: fps ${fps.toFixed(1)}/s, lift ${prev.lift.y.toFixed(1)} -> ${last.lift.y.toFixed(1)} px, crate ${prev.crate.y.toFixed(1)} -> ${last.crate.y.toFixed(1)} px, offset ${gapA.toFixed(1)} -> ${gapB.toFixed(1)} px, marker ${last.lift.n} px, crate ink ${last.crate.n} px`);
    const dl = last.lift.y - prev.lift.y, dc = last.crate.y - prev.crate.y;
    assert.ok(Math.abs(gapB - gapA) <= 3,
      `the crate kept its place on the lift: ${gapA.toFixed(1)} px above it, then ${gapB.toFixed(1)} px, while the lift moved ${dl.toFixed(1)} px and the crate ${dc.toFixed(1)} px (page animation frames ${fps.toFixed(1)}/s)`);
  },
});

// ---- the character: the step and the one-way platform ----
//
// The player is a query-based character drawn as a solid green box. Both claims are read off the
// canvas. A marker colour is only a marker if it is unique: each measurement counts the pixels that
// match its predicate and fails if the count is not the expected ink, so a future prop sharing the
// colour fails loudly instead of blending into the centroid.
const isHero = (r, g, b) => r < 60 && g > 200 && b < 90;

const marker = (img, pred, name, lo, hi) => {
  let n = 0, sx = 0, sy = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2], a = img.data[i + 3];
    if (a <= 8 || !pred(r, g, b)) continue;
    const p = i / 4; n++; sx += p % img.width; sy += Math.floor(p / img.width);
  }
  assert.ok(n >= lo && n <= hi,
    `the ${name} marker is unique and the expected size: ${n} px, expected ${lo}..${hi} (a colour that is not unique is not a marker)`);
  return { n, x: sx / n, y: sy / n };
};

const key = (type, code) => `(() => {
  const o = { code: ${JSON.stringify(code)}, key: ${JSON.stringify(code)}, bubbles: true, cancelable: true };
  window.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  document.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  return true; })()`;
const key2 = (type, code, ch) => `(() => {
  const o = { code: ${JSON.stringify(code)}, key: ${JSON.stringify(ch)}, bubbles: true, cancelable: true };
  window.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  document.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, o));
  return true; })()`;

const heroAt = async (page) => marker(await page.screenshot({ selector: SEL }), isHero, 'character', 800, 1600);

tests.push({
  name: 'the one-way platform is passed from below and landed on from above',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    await new Promise((r) => setTimeout(r, 700));
    const start = await heroAt(page);
    await page.ev(key('keydown', 'ArrowRight'));
    let under = null, last = start;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 120));
      last = await heroAt(page);
      if (last.x > 360) { under = last; break; }
    }
    await page.ev(key('keyup', 'ArrowRight'));
    assert.ok(under, `the character walked right under the platform: x ${start.x.toFixed(1)} -> ${last.x.toFixed(1)}`);
    await page.ev(key2('keydown', 'Space', ' '));
    await new Promise((r) => setTimeout(r, 120));
    await page.ev(key2('keyup', 'Space', ' '));
    let onTop = null, now = under;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 120));
      now = await heroAt(page);
      if (now.y < under.y - 20) { onTop = now; break; }
    }
    assert.ok(onTop, `the character rose above where it jumped from: y ${under.y.toFixed(1)} -> ${now.y.toFixed(1)} (the platform's top face is 48 px above the floor)`);
    // wait for it to settle: two consecutive samples within 2 px of each other
    let settled = now, prev = now;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 150));
      prev = settled;
      settled = await heroAt(page);
      if (Math.abs(settled.y - prev.y) < 2) break;
    }
    await shot(await page.screenshot({ selector: SEL }), 'one-way-landed');
    assert.ok(settled.y < under.y - 20, `the character settled above where it jumped from, on the platform: ${under.y.toFixed(1)} -> ${settled.y.toFixed(1)} (a character standing on the platform's top face sits at 391)`);
  },
});
tests.push(stepTest);

// ---- the chain ----
//
// Four dynamic circles hang from a static hook on distance joints of 46 units each, so the tip link
// sits 184 units below the hook while the chain hangs. That span is the claim: it is what a distance
// joint is for, and a joint that does not hold lets the chain drop to the floor and stretch. The demo
// draws a red marker at the hook and a magenta one at the tip so the span can be read off the canvas
// with no assumption about where the hook is; both colours are used nowhere else, and `marker` fails
// if either ink count is not the size of one 6 x 6 square.
// The mutation that must flip it is deleting the add_distance_joint call inside the link loop: the
// four links then fall to the floor and the span grows past 300 units.
//
// The sample is taken as early as the canvas allows, and the log carries the lift marker's y so the
// report can show the lift was still at rest. The reason is measured, not assumed: the lift's right
// edge is at x 620 and the chain hangs at x 620, so once the lift starts travelling (at t = 1.0 s in
// simulated time, which the demo counts in frames, not wall clock) it reaches the tip link and pushes
// it. Two mutations that had nothing to do with the chain - static stack boxes, then 20-unit stack
// boxes - moved this span to 206.7 and 213.3 px against 187.0 at rest, because a later sample
// measures the lift's phase as much as the chain's joints.
const H_REST_LIFT = 330;   // the lift's rest centre y in world units: H - 150, before it travels
const isChainHook = (r, g, b) => r > 200 && g < 90 && b < 90;
const isChainTip = (r, g, b) => r > 200 && g < 100 && b > 140 && b < 230;   // g < 100, not 130: an antialiased edge of the pink stack marker (255,140,229) blended toward the background lands at (231,128,208), which matched g < 130 and dragged the tip's centroid 6.8 px right and 19.6 px down

tests.push({
  name: 'the four-link chain hangs at its joint length',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    await new Promise((r) => setTimeout(r, 120));
    const img = await page.screenshot({ selector: SEL });
    await shot(img, 'chain');
    const scale = img.width / 720;   // the screenshot is the 720 x 480 backing store, rescaled to CSS px
    const hook = marker(img, isChainHook, 'chain hook', 28, 33);
    const tip = marker(img, isChainTip, 'chain tip', 28, 33);
    const lift = marker(img, isLift, 'lift', 20, 44);
    const dx = tip.x - hook.x, dy = tip.y - hook.y;
    const span = Math.hypot(dx, dy);
    const want = 184 * scale;
    console.log(`chain: screenshot ${img.width}x${img.height} px for a 720x480 backing, scale ${scale.toFixed(3)}, hook at ${hook.x.toFixed(1)},${hook.y.toFixed(1)}, tip at ${tip.x.toFixed(1)},${tip.y.toFixed(1)}, span ${span.toFixed(1)} px, want ${want.toFixed(1)} px (184 units), ink ${hook.n} and ${tip.n} px, lift marker at y ${lift.y.toFixed(1)} (rest ${(H_REST_LIFT * scale).toFixed(1)})`);
    assert.ok(dy > 100 * scale,
      `the tip hangs below the hook: hook y ${hook.y.toFixed(1)}, tip y ${tip.y.toFixed(1)} (184 units is ${want.toFixed(1)} px at this scale)`);
    assert.ok(Math.abs(span - want) <= 6,
      `the chain holds its joint length: the tip is ${span.toFixed(1)} px from the hook, 184 units is ${want.toFixed(1)} px at scale ${scale.toFixed(3)} (four 46-unit joints)`);
    assert.ok(Math.abs(dx) <= 12,
      `the chain hangs near vertical: the tip is ${dx.toFixed(1)} px across from the hook`);
  },
});

// ---- the stack ----
//
// Three 30-unit boxes at x 660 are spawned 34 units apart, so they fall 4 units each and the contacts
// have to stop them at exactly one box height - 30 units between centres, 60 between the bottom box's
// centre and the top box's. That is the claim: gravity closes the spawn gap and contact resolution
// holds the column at one box height instead of letting it sink into itself or squeeze out.
// The demo marks the bottom box's centre lime and the top box's pink; both colours are used nowhere
// else in the canvas, and `marker` fails if either ink count is not the size of one 6 x 6 square. The
// band is the measured 30 px plus three, not a guess: a marker whose predicate also catches an
// antialiased edge somewhere else in the canvas reports 36 and fails here instead of dragging a
// centroid.
const isStackBottom = (r, g, b) => r > 110 && r < 180 && g > 220 && b < 110;
const isStackTop = (r, g, b) => r > 230 && g > 110 && g < 180 && b > 200;

const stackAt = async (page) => {
  const img = await page.screenshot({ selector: SEL });
  const scale = img.width / 720;
  return {
    img, scale,
    bottom: marker(img, isStackBottom, 'stack bottom', 28, 33),
    top: marker(img, isStackTop, 'stack top', 28, 33),
  };
};

tests.push({
  name: 'the three-box stack settles at one box height per box and holds it',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    await new Promise((r) => setTimeout(r, 1200));
    const a = await stackAt(page);
    await new Promise((r) => setTimeout(r, 500));
    const b = await stackAt(page);
    await shot(b.img, 'stack');
    const want = 60 * b.scale;   // two box heights between the bottom and top box centres
    const gapA = a.bottom.y - a.top.y, gapB = b.bottom.y - b.top.y;
    console.log(`stack: scale ${b.scale.toFixed(3)}, bottom marker y ${a.bottom.y.toFixed(1)} -> ${b.bottom.y.toFixed(1)}, top marker y ${a.top.y.toFixed(1)} -> ${b.top.y.toFixed(1)}, column ${gapA.toFixed(1)} -> ${gapB.toFixed(1)} px, want ${want.toFixed(1)} px (60 units), ink ${b.bottom.n} and ${b.top.n} px`);
    assert.ok(Math.abs(gapB - want) <= 3,
      `the column is two box heights tall: ${gapB.toFixed(1)} px between the bottom and top box centres, 60 units is ${want.toFixed(1)} px at scale ${b.scale.toFixed(3)} (30-unit boxes)`);
    assert.ok(Math.abs(gapB - gapA) <= 1.5,
      `the stack holds its height between samples: ${gapA.toFixed(1)} px then ${gapB.toFixed(1)} px, 0.5 s apart`);
  },
});

// ---- the hinged arm ----
//
// A static post at (96, 96) and a 14 x 108 bar whose top end is welded to it by a revolute joint. A
// revolute joint lets the bar rotate about the pin and does not let it translate away from it, so the
// claim is the distance: the bar's centre sits 54 units from the pin - half the bar's height - and
// stays there however the bar is oriented. The demo marks the pin deep blue and the bar's centre gold;
// both colours are used nowhere else in the canvas and both ink counts are checked first.
// The mutation that must flip it is moving the joint's anchor to (96, 120): the bar then hangs 24
// units higher and the measured distance is 30 units instead of 54.
const isArmPin = (r, g, b) => r < 40 && g > 20 && g < 90 && b > 240;   // deep blue (0,51,255); teal was 59 px because the cyan crate's antialiased edges matched it
const isArmBar = (r, g, b) => r > 150 && r < 210 && g > 60 && g < 120 && b < 40;

tests.push({
  name: 'the hinged bar stays 54 units from its pin',
  async fn({ page, build, shot }) {
    await page.goto(build('examples/game/physics_play.ruu', BUILD));
    await page.waitFor(`document.querySelector(${JSON.stringify(SEL)})`);
    await new Promise((r) => setTimeout(r, 1200));
    const img = await page.screenshot({ selector: SEL });
    await shot(img, 'arm');
    const scale = img.width / 720;
    const pin = marker(img, isArmPin, 'arm pin', 22, 28);
    const bar = marker(img, isArmBar, 'arm bar', 22, 28);
    const dx = bar.x - pin.x, dy = bar.y - pin.y;
    const dist = Math.hypot(dx, dy);
    const want = 54 * scale;
    console.log(`arm: scale ${scale.toFixed(3)}, pin at ${pin.x.toFixed(1)},${pin.y.toFixed(1)}, bar centre at ${bar.x.toFixed(1)},${bar.y.toFixed(1)}, distance ${dist.toFixed(1)} px, want ${want.toFixed(1)} px (54 units = half the bar's height), ink ${pin.n} and ${bar.n} px`);
    assert.ok(dy > 20 * scale,
      `the bar hangs below its pin: pin y ${pin.y.toFixed(1)}, bar centre y ${bar.y.toFixed(1)}`);
    assert.ok(Math.abs(dist - want) <= 3,
      `the revolute joint holds the bar at its pin: ${dist.toFixed(1)} px from pin to bar centre, 54 units is ${want.toFixed(1)} px at scale ${scale.toFixed(3)}`);
    await new Promise((r) => setTimeout(r, 700));
    const later = await page.screenshot({ selector: SEL });
    const pin2 = marker(later, isArmPin, 'arm pin', 22, 28);
    const bar2 = marker(later, isArmBar, 'arm bar', 22, 28);
    const dist2 = Math.hypot(bar2.x - pin2.x, bar2.y - pin2.y);
    assert.ok(Math.abs(dist2 - dist) <= 1.5,
      `the distance holds between samples: ${dist.toFixed(1)} px then ${dist2.toFixed(1)} px, 0.7 s apart`);
  },
});
