import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLYPH_H, measure, drawText, wrap, wrapTo } from '../js/pixel/font.js';
import { shade, teamRamp, INK, SNOW } from '../js/pixel/palette.js';
import { TEAMS } from '../js/ui.js';
import { stubContext } from './canvas-stub.mjs';

// a stub context that also records fillRect calls as [x, y, w, h, fillStyle]
const rectContext = () => {
  const g = stubContext();
  g.rects = [];
  g.fillRect = (x, y, w, h) => g.rects.push([x, y, w, h, g.fillStyle]);
  return g;
};
const bounds = (rects) => {
  const xs = rects.flatMap(([x, , w]) => [x, x + w]), ys = rects.flatMap(([, y, , h]) => [y, y + h]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('measure: 5 px glyphs with 1 px gaps, times scale', () => {
  assert.equal(GLYPH_H, 7);
  assert.equal(measure('AB'), 11);
  assert.equal(measure('AB', 2), 22);
  assert.equal(measure(''), 0);
  assert.equal(measure('ab'), measure('AB'));
});

test('drawText draws with fillRect only, inside the measured box', () => {
  const g = rectContext();
  const w = drawText(g, 'Hi 42!', 10, 20, { scale: 2, color: '#abcdef' });
  assert.equal(w, measure('Hi 42!', 2));
  assert.deepEqual(g.rec.texts, []);
  assert.ok(g.rects.length > 0);
  assert.ok(g.rects.every((r) => r[4] === '#abcdef'));
  const b = bounds(g.rects);
  assert.ok(b.x0 >= 10 && b.x1 <= 10 + w && b.y0 >= 20 && b.y1 <= 20 + GLYPH_H * 2);
});

test('lowercase draws as caps', () => {
  const lo = rectContext(), up = rectContext();
  drawText(lo, 'snow', 0, 0); drawText(up, 'SNOW', 0, 0);
  assert.deepEqual(lo.rects, up.rects);
});

test('every listed character has a glyph', () => {
  for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?:'-+/%()#·x") {
    const g = rectContext();
    drawText(g, ch, 0, 0);
    assert.ok(g.rects.length > 0, ch);
    assert.equal(measure(ch), 5, ch);
  }
});

// Every character that can reach pixel text: player names (the server keeps A-Z, a-z, 0-9, space, _ - . and nothing
// else; crates/server/src/names.rs sanitize) and the HUD's own strings (digits, punctuation, the · separator).
const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-.';
const HUD_CHARS = ".,!?:'-+/%()#·";
test('every name and HUD character has a real glyph, not the unknown fallback', () => {
  for (const ch of NAME_CHARS + HUD_CHARS) {
    const g = rectContext();
    drawText(g, ch, 0, 0);
    assert.ok(g.rects.length > 0, ch);
    assert.equal(measure(ch), 5, ch);
  }
  const g = rectContext();
  drawText(g, 'LUCKY_RAY8', 0, 0);
  assert.ok(g.rects.some(([x, y, w, h]) => x === 30 && y === 6 && w === 5 && h === 1), 'the underscore is a full-width bottom bar');
});

test('an unknown char draws a narrow blank, not a box', () => {
  const g = rectContext();
  assert.equal(drawText(g, '@', 0, 0), 3);
  assert.deepEqual(g.rects, []);
});

test('align, outline and shadow', () => {
  const r = rectContext();
  drawText(r, 'A', 100, 0, { align: 'right' });
  assert.equal(bounds(r.rects).x1, 100);
  const c = rectContext();
  drawText(c, 'AB', 100, 0, { align: 'center' });
  assert.equal(bounds(c.rects).x0, 100 - 5); // 11 wide, starts at 100 - floor(11 / 2)
  const o = rectContext();
  drawText(o, 'A', 0, 0, { color: '#fff', outline: '#000', shadow: '#123' });
  const styles = o.rects.map((q) => q[4]);
  assert.deepEqual([...new Set(styles)], ['#123', '#000', '#fff']); // shadow under outline under fill
});

test('palette: shade, team ramps, ink and snow', () => {
  const dark = rgb(shade('#2F5BD3', 0.5)), base = rgb('#2F5BD3'), light = rgb(shade('#2F5BD3', 1.5));
  dark.forEach((c, i) => assert.ok(c < base[i]));
  light.forEach((c, i) => assert.ok(c > base[i]));
  assert.equal(shade('#ffffff', 3), '#ffffff');
  assert.equal(shade('#000000', 0), '#000000');
  assert.equal(teamRamp(1).base, TEAMS[1].color);
  const t = teamRamp(3);
  rgb(t.dark).forEach((c, i) => assert.ok(c < rgb(t.base)[i]));
  rgb(t.light).forEach((c, i) => assert.ok(c > rgb(t.base)[i]));
  assert.equal(INK, '#12202b');
  assert.deepEqual(SNOW, ['#f4f8fb', '#e2ebf2', '#c8d6e2']);
});

test('wrap breaks at spaces so every line fits, and keeps a word too long for any line whole', () => {
  const lines = wrap('Carry presents from Santa\'s ring to your Queen.', 60);
  assert.ok(lines.length > 1);
  for (const l of lines) assert.ok(measure(l) <= 60, l);
  assert.equal(lines.join(' '), 'Carry presents from Santa\'s ring to your Queen.');
  assert.deepEqual(wrap('SUPERCALIFRAGILISTIC', 30), ['SUPERCALIFRAGILISTIC']);
});

test('wrapTo: n balanced lines, never n + 1 with a word left over', () => {
  const t = "Lift-off 0:01: splat Santa's ring! Candy Cane 5% vs Frostbites 46%";
  assert.equal(wrap(t, Math.ceil(measure(t) / 3)).length, 4, 'the old even split leaves a 4th line');
  for (const n of [1, 2, 3, 4]) {
    const ls = wrapTo(t, n), w = Math.max(...ls.map((l) => measure(l)));
    assert.ok(ls.length <= n, `${n}: ${ls.join(' / ')}`);
    assert.equal(ls.join(' '), t, 'every word kept, in order');
    assert.ok(wrap(t, w - 1).length > n, `${n}: the narrowest width that fits`);
  }
  assert.deepEqual(wrapTo('one', 3), ['one']);
  assert.deepEqual(wrapTo('a verylongword b', 2), wrap('a verylongword b', measure('a verylongword')));
});
