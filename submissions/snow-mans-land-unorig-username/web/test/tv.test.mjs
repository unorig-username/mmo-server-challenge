import { test } from 'node:test';
import assert from 'node:assert/strict';
import { press, padState, bindPad, tvLayout, drawCabinet, drawController } from '../js/pixel/tv.js';
import { stubContext } from './canvas-stub.mjs';
import { measure } from '../js/pixel/font.js';

test('press maps keys and mouse buttons to the controller, and key up clears', () => {
  const s = padState();
  press(s, 'KeyA', true); assert.equal(s.left, 1);
  press(s, 'Space', true); assert.equal(s.a, 1);
  press(s, 'Mouse2', true); assert.equal(s.b, 1);
  press(s, 'KeyC', true); assert.equal(s.x, 1);
  press(s, 'KeyM', true); assert.equal(s.y, 1);
  press(s, 'ArrowUp', true); assert.equal(s.up, 1);
  press(s, 'Mouse0', true); assert.equal(s.a, 1);
  press(s, 'KeyA', false); assert.equal(s.left, 0);
  press(s, 'KeyQ', true); // not on the pad
  assert.deepEqual(Object.keys(s).sort(), ['a', 'b', 'down', 'left', 'right', 'up', 'x', 'y']);
});

test('bindPad mirrors key and mouse events, and a lost focus lets go of everything', () => {
  const on = {};
  const s = bindPad({ addEventListener: (type, fn) => { on[type] = fn; } });
  on.keydown({ code: 'KeyD' }); on.mousedown({ button: 2 });
  assert.equal(s.right, 1); assert.equal(s.b, 1);
  on.keyup({ code: 'KeyD' }); assert.equal(s.right, 0);
  on.blur(); assert.equal(s.b, 0);
});

test('the layout keeps the screen inside the cabinet and rests the controller on its front lip', () => {
  for (const [w, h] of [[1280, 800], [800, 600], [1920, 1080]]) {
    const { cab, screen, pad } = tvLayout(w, h);
    assert.ok(cab.x >= 0 && cab.y >= 0 && cab.x + cab.w <= w && cab.y + cab.h <= h);
    assert.ok(screen.x > cab.x && screen.y > cab.y && screen.x + screen.w < cab.x + cab.w && screen.y + screen.h < cab.y + cab.h);
    const top = pad.y - 66 * pad.k; // the body's top edge
    assert.ok(top < cab.y + cab.h && top > screen.y + screen.h, `${w}x${h}: the pad overlaps the lip, not the screen`);
  }
});

test('cabinet and controller draw without throwing, pressed or not', () => {
  const g = stubContext();
  const { cab, screen, pad, port } = tvLayout(1280, 800);
  drawCabinet(g, cab, screen, 1234);
  drawController(g, pad.x, pad.y, pad.k, padState(), port);
  drawController(g, pad.x, pad.y, pad.k, { ...padState(), a: 1, left: 0.5 }, port);
  assert.ok(g.rec.ops.length > 20);
});

test('pad labels draw at a whole-number scale on whole pixels and never overlap each other', () => {
  for (const [w, h] of [[1280, 800], [1920, 1080], [2560, 1600]]) {
    const { pad } = tvLayout(w, h), g = stubContext(true, true);
    drawController(g, pad.x, pad.y, pad.k, padState());
    // the button letters ride the buttons as they sink; every word on the pad is a label
    const boxes = g.rec.texts.map((t, i) => [t, g.rec.at[i]]).filter(([t]) => t.length > 1).map(([t, [x, y, s]]) => {
      assert.ok(Number.isInteger(s) && s >= 1 && Number.isInteger(x) && Number.isInteger(y), `${w}x${h} ${t}: scale ${s} at ${x},${y}`);
      return { t, x, y, r: x + measure(t, s), b: y + 7 * s };
    });
    for (const want of ['CROWN', 'SOUND', 'THROW', 'PING', 'SELECT', 'START']) assert.ok(boxes.some((b) => b.t === want), `${w}x${h}: ${want} drawn`);
    for (const p of boxes) for (const q of boxes) {
      if (p !== q) assert.ok(p.r <= q.x || q.r <= p.x || p.b <= q.y || q.b <= p.y, `${w}x${h}: ${p.t} overlaps ${q.t}`);
    }
  }
});
