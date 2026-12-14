import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLabel, placeLabel, fold, draw, nearBox, popAlpha, plateText, CELL, CAP, NAME_GAP, HOLD_MS, OUT_MS } from '../js/render.js';
import { ROLE, namedIds } from '../js/roles.js';
import { propsIn } from '../js/pixel/scenery.js';
import { stubContext } from './canvas-stub.mjs';
import { TEAMS } from '../js/ui.js';
import { sprite } from '../js/pixel/sprites.js';
import { drawText } from '../js/pixel/font.js';

// A stub that also records fillRect as [x, y, w, h, fillStyle] in rec.rects and each drawImage's image in rec.images.
const pixelStub = () => {
  const g = stubContext();
  g.rec.rects = []; g.rec.images = [];
  g.fillRect = (x, y, w, h) => g.rec.rects.push([x, y, w, h, g.fillStyle]);
  g.drawImage = (c) => g.rec.images.push(c);
  return g;
};
// a canvas stand-in for the sprite cache
const mk = () => ({ width: 0, height: 0, getContext: () => stubContext(false) });
// Where pixel text was drawn: the index in rects where the fill pass of drawText(text) at scale in color starts, or -1.
const ref = new Map();
function drew(rects, text, scale = 4, color = '#12202b') {
  const key = `${text}|${scale}|${color}`;
  if (!ref.has(key)) { const r = pixelStub(); drawText(r, text, 0, 0, { scale, color }); ref.set(key, r.rec.rects); }
  const want = ref.get(key);
  for (let i = 0; i + want.length <= rects.length; i++) {
    const dx = rects[i][0] - want[0][0], dy = rects[i][1] - want[0][1];
    if (want.every((q, j) => { const o = rects[i + j]; return o[0] - q[0] === dx && o[1] - q[1] === dy && o[2] === q[2] && o[3] === q[3] && o[4] === q[4]; })) return i;
  }
  return -1;
}
// how many of these texts were drawn in pixel text
const drewAll = (rects, texts, scale, color) => texts.filter((t) => drew(rects, t, scale, color) >= 0).length;
// the sprite canvases of a role in its idle pose, every team and facing
const keys = (role) => new Set([0, 1, 2, 3].flatMap((t) => [1, -1].map((f) => sprite(role, 'idle', t, f, mk))));

test('placeLabel: overlapping labels stack by step, clear ones stay put', () => {
  const placed = [];
  assert.equal(placeLabel(placed, 500, 900, 120, 17, -17), 900);
  assert.equal(placeLabel(placed, 510, 900, 100, 17, -17), 883, 'second arrow the same way: one row up');
  assert.equal(placeLabel(placed, 495, 900, 140, 17, -17), 866, 'third: past both');
  assert.equal(placeLabel(placed, 800, 900, 120, 17, -17), 900, 'clear of the others horizontally');
  assert.equal(placed.length, 4);
});

test('nextLabel: a next drop under 1,000 units from the current one lands on the same rooftop', () => {
  const drop = { x: 2010, y: 1990, r: 200 };
  assert.equal(nextLabel(drop, { x: 1930, y: 2090 }), 'Santa lands here again', 'a 128-unit stay');
  assert.equal(nextLabel(drop, { x: 5010, y: 1990 }), "Santa's next rooftop", 'the pad next door, 3,000 along x');
});

const at = (x, y) => ({ x, y });
const hid = (f, n) => [...f.hide.subarray(0, n)];

test('fold: past CAP sprites in one cell, the back plain ones fold into one badge', () => {
  assert.deepEqual([CELL, CAP], [16, 3]);
  const f = fold([at(1, 1), at(3, 2), at(5, 3), at(7, 4), at(9, 5)], [0, 0, 0, 0, 0], 0, 0, 100, 100);
  assert.deepEqual(hid(f, 5), [1, 1, 0, 0, 0], 'the front-most CAP stay');
  assert.equal(f.nb, 1);
  assert.deepEqual([f.bx[0], f.by[0], f.bn[0]], [2, 1.5, 2], 'at the mean of the folded ones');
});

test('fold: keepers always draw and take a shown slot', () => {
  const es = [at(1, 1), at(3, 2), at(5, 3), at(7, 4), at(9, 5)];
  let f = fold(es, [0, 1, 0, 0, 0], 0, 0, 100, 100);
  assert.deepEqual(hid(f, 5), [1, 0, 1, 0, 0]);
  assert.deepEqual([f.nb, f.bn[0]], [1, 2]);
  f = fold([...es, at(11, 6)], [1, 1, 1, 1, 0, 0], 0, 0, 100, 100);
  assert.deepEqual(hid(f, 6), [0, 0, 0, 0, 1, 1], 'a cell full of keepers folds every plain one');
});

test('fold: CAP or fewer per cell, world-aligned cells and sprites off the grid never fold', () => {
  let f = fold([at(1, 1), at(2, 2), at(3, 3)], [0, 0, 0], 0, 0, 100, 100);
  assert.deepEqual([f.nb, ...hid(f, 3)], [0, 0, 0, 0], 'nothing left over from the last call');
  f = fold([at(1, 1), at(2, 2), at(3, 3), at(4, 4)], [0, 0, 0, 0], 0, 0, 100, 100);
  assert.deepEqual([f.nb, ...hid(f, 4)], [0, 0, 0, 0, 0], 'CAP + 1: a +1 badge would hide nothing');
  f = fold([at(15.9, 1), at(16.1, 1), at(15, 2), at(17, 2), at(14, 3), at(18, 3)], [0, 0, 0, 0, 0, 0], -7, -7, 100, 100);
  assert.equal(f.nb, 0, 'three either side of x = 16, wherever the view starts');
  f = fold([at(-50, 1), at(-50, 2), at(-50, 3), at(-50, 4)], [0, 0, 0, 0], 0, 0, 100, 100);
  assert.deepEqual([f.nb, ...hid(f, 4)], [0, 0, 0, 0, 0], 'off the grid');
});

const p = (id, x, y, team, role = ROLE.ELF) => ({ id, name: `p${id}`, team, role, out: false, x, y, flashAt: -Infinity });
const frame = (me, ents, poses) => {
  const g = pixelStub();
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents, drop: null, next: null, overlays: [], makeCanvas: mk, poses });
  assert.equal(g.globalAlpha, 1);
  return g.rec;
};
const count = (list, v) => list.filter((t) => (v instanceof RegExp ? v.test(t) : t === v)).length;
// at 1080p: a prey's chevron and pip, a threat's ring at the feet, a threat's marker (its diamond or pip), one shadow per sprite
const CHEV = 'fill #3ddc84', PIP = 'fill #9cf2c0', RED_RING = 'stroke #ff2a2a 1', RED = 'fill #ff2a2a', SPRITE = 'fill rgba(0,0,0,0.15)';
const names = (n, from = 100) => Array.from({ length: n }, (_, i) => `p${from + i}`);

test('draw: at a packed ring, plain sprites fold into +N, the 6 nearest named are all too close to your label to draw, and one in front of you fades', () => {
  const me = p(1, 5001, 5002, 0), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4950 + (i % 20) * 5, 4950 + Math.floor(i / 20) * 5, 1 + (i % 3)));
  ents[42].flashAt = 990; // (4960, 4960): at the back of a packed cell, just hit
  const { texts, alphas, ops, rects, images } = frame(me, ents);
  assert.ok(drew(rects, 'YOU', 4, '#fff') >= 0 && drew(rects, 'p1') >= 0, 'YOU and your name in pixel text');
  assert.equal(images.length, count(ops, SPRITE) + 1, 'the fresh hit never folds: its sprite and its white flash');
  assert.ok(texts.filter((t) => /^\+\d+$/.test(t)).length > 10, 'badges');
  assert.equal(namedIds(me, ents, 6, true).size, 7, 'you and the 6 nearest within 70 are named');
  assert.equal(drewAll(rects, names(400)), 0, `all 6 within ${NAME_GAP} px of YOU and your name: none drawn`);
  assert.ok(alphas.includes(0.35), 'the sprite at (5000, 5005) is drawn over you, faded');
});

test('draw: over 60 on screen is a crowd until under 50: names thin and all prey but the nearest pip; off screen never counts; the nearest says wrap!', () => {
  const me = p(1, 4840, 5000, 0); // an Elf left of enemy Yetis (prey), one per cell, none near your label; Yeti 9999 is below the view
  const yetis = (n) => [p(9999, 5000, 5250, 1, ROLE.YETI), ...Array.from({ length: n }, (_, i) => p(100 + i, 4905 + (i % 10) * 20, 4935 + Math.floor(i / 10) * 20, 1 + (i % 3), ROLE.YETI))];
  for (const [n, crowd] of [[49, false], [60, false], [61, true], [50, true], [49, false]]) {
    const { ops, rects } = frame(me, yetis(n));
    assert.deepEqual([drewAll(rects, [...names(n), 'p9999']), count(ops, CHEV), count(ops, PIP)], crowd ? [3, 1, n - 1] : [n, n, 0], `${n} on screen (3 within 70)`);
    assert.deepEqual(['wrap!', 'freeze!', 'topple!'].map((t) => drew(rects, t, 4, '#3ddc84') >= 0), [true, false, false], 'an Elf wraps');
  }
});

test('draw: in a crowd only you keep the snow cap; outside one every idle player shows it', () => {
  const CAP_OP = /^stroke #8fa6b5 /, me = { ...p(1, 4840, 5000, 0), snowman: true };
  const idle = (n) => Array.from({ length: n }, (_, i) => ({ ...p(100 + i, 4905 + (i % 10) * 20, 4935 + Math.floor(i / 10) * 20, 1 + (i % 3)), snowman: true }));
  for (const [n, caps] of [[49, 50], [61, 1]]) assert.equal(count(frame(me, idle(n)).ops, CAP_OP), caps, `${n} idle on screen`);
  assert.equal(count(frame({ ...me, snowman: false }, idle(61)).ops, CAP_OP), 0, 'nobody else\'s in a crowd');
  assert.equal(count(frame(me, idle(49)).ops, CAP_OP), 50, 'under 50 the crowd is over: every cap is back');
});

test('draw: as a Yeti in a packed crowd only the nearest threat keeps the red ring, the rest pip and fold; Queens never fold', () => {
  const me = p(1, 5001, 5002, 0, ROLE.YETI), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4960 + (i % 20) * 4, 4960 + Math.floor(i / 20) * 4, 1 + (i % 3))); // all threats
  ents.push(p(900, 5006, 5005, 1, ROLE.QUEEN), p(901, 4970, 4960.5, 2, ROLE.QUEEN)); // prey: the nearest, and one at the back of a packed cell
  const { texts, ops, rects, images } = frame(me, ents);
  assert.equal(count(ops, RED_RING), 1);
  assert.equal(count(ops, RED), count(ops, SPRITE) - 3, 'a marker on every threat drawn (you and 2 Queens aside), none on a folded one');
  const queens = keys(ROLE.QUEEN);
  assert.deepEqual([count(ops, CHEV), count(ops, PIP), images.filter((c) => queens.has(c)).length], [1, 1, 2], 'Queen 901 in a packed cell: drawn, with a pip');
  assert.ok(drew(rects, 'topple!', 4, '#3ddc84') >= 0, 'a Yeti topples');
  assert.ok(count(texts, /^\+\d+$/) > 10, 'threats fold');
  assert.ok(count(ops, SPRITE) < 100, `${count(ops, SPRITE)} sprites drawn`);
});

test('draw: as a Queen in a packed Elf crowd, enemy Yetis at the back of packed cells never fold', () => {
  const me = p(1, 5001, 5002, 0, ROLE.QUEEN), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4960 + (i % 20) * 4, 4960 + Math.floor(i / 20) * 4, 1 + (i % 3))); // no presents: not her prey
  for (let i = 0; i < 25; i++) ents.push(p(600 + i, 4962 + (i % 5) * 16, 4960.5 + Math.floor(i / 5) * 16, 1 + (i % 3), ROLE.YETI)); // threats
  const { texts, ops, images } = frame(me, ents), yetis = keys(ROLE.YETI);
  assert.ok(count(texts, /^\+\d+$/) > 10, 'the Elves fold');
  assert.deepEqual([images.filter((c) => yetis.has(c)).length, count(ops, RED_RING), count(ops, RED)], [25, 1, 25], 'every Yeti drawn, one ringed, the rest pip');
});

test('draw: only what is in front of you fades over you: a sprite, its prey mark (not a threat mark), and a badge on you', () => {
  const me = p(1, 5000, 5000, 0); // an Elf: prey (Yetis) in front, behind, to the side and far in front, a threat (a Queen) in front
  const ents = [p(10, 5000, 5006, 1, ROLE.YETI), p(11, 5002, 4994, 2, ROLE.YETI), p(12, 5003, 5010, 3, ROLE.QUEEN), p(13, 5024, 5006, 1, ROLE.YETI), p(14, 5000, 5036, 2, ROLE.YETI)]; // a Yeti is 1.6x as wide
  assert.equal(count(frame(me, ents).alphas, 0.35), 3, 'prey 10 and its mark, threat 12; not prey 13 off to the side or 14 far in front');
  assert.deepEqual(frame(me, [{ ...p(15, 5000, 5006, 1, ROLE.QUEEN), out: true }]).alphas, [0.35, 1], 'a melted Queen over you');
  const team = Array.from({ length: 12 }, (_, i) => p(20 + i, 4993 + (i % 6) * 2.5, 5009 + Math.floor(i / 6) * 3, 0)); // in your cell, behind you
  const back = Array.from({ length: 12 }, (_, i) => p(40 + i, 4993 + (i % 6) * 2.5, 4980 + Math.floor(i / 6) * 3, 0)); // a pile 30 behind you
  const { texts, alphas } = frame(p(1, 5004, 5014, 0), [...team, ...back]);
  assert.deepEqual([count(texts, '+6'), count(texts, '+9'), count(alphas, 0.35)], [1, 1, 1], 'the 6 unnamed fold into a badge on you; the pile behind into one off you');
});

test("draw: Santa's ring is chasing red, green and lit bulbs on an ink band, no amber, so it reads on every team's paint", () => {
  const g = stubContext(), me = p(1, 5000, 5000, 0);
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 5100, y: 5000, r: 200 }, next: null, overlays: [] });
  const { ops } = g.rec, at = ops.findIndex((o) => o.startsWith('stroke #12202b'));
  assert.ok(at >= 0 && ops.slice(at + 1, at + 4).sort().join() === ['fill #2fa84f', 'fill #d7303f', 'fill #fff4b0'].join(), ops.join(' | '));
  assert.ok(!ops.some((o) => /e0a800|224,168,0/i.test(o)), 'no amber left on the ring');
  const far = pixelStub(); // off screen, not the goal: its faint arrow is ink like the ring's band
  draw(far, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 6000, y: 5000, r: 200 }, next: null, overlays: [], labels: { ring: { text: "Santa's ring: 10 s", k: 0, w: 0 } } });
  assert.ok(drew(far.rec.rects, "Santa's ring: 10 s") >= 0 && far.rec.ops.includes('fill #12202b'), far.rec.ops.join(' | '));
  assert.ok(!far.rec.ops.some((o) => /e0a800/i.test(o)), 'no amber arrow');
});

test('placeLabel: a taller label placed first keeps a shorter one off its whole height', () => {
  const placed = [{ x: 500, y: 900, w: 120, h: 21 }]; // a goal label: 16-px font with its halo
  assert.equal(placeLabel(placed, 500, 884, 100, 16, -17), 867, '884 would sit on its top 5 px');
  assert.equal(placeLabel(placed, 500, 917, 100, 16, 17), 917, 'right under it: clear');
  assert.deepEqual(placed.map((p) => p.h), [21, 16, 16]);
});

test('nearBox, popAlpha and plateText', () => {
  const a = { x0: 100, y0: 100, x1: 150, y1: 140 };
  assert.deepEqual([nearBox(a, 189, 100, 250, 140, 40), nearBox(a, 190, 100, 250, 140, 40), nearBox(a, 120, 181, 130, 200, 40)], [true, false, false]);
  assert.deepEqual([0, HOLD_MS - 1, HOLD_MS + OUT_MS / 2, HOLD_MS + OUT_MS, 1e9].map(popAlpha), [1, 1, 0.5, 0, 0]);
  const g = stubContext();
  assert.equal(plateText(g, 'Boulder!', 50, 50, 20, 1, '#12202b', '#fff', '#b'), 7 * 8 + 24, 'text width and 0.6 px padding a side');
  assert.deepEqual([g.rec.ops, g.rec.texts], [['fill rgba(18,32,43,0.35)', 'fill #12202b', 'stroke #b 2.5'], ['Boulder!']], 'shadow, plate, edge, then the text');
});

test('draw: no other name within NAME_GAP px of your label; YOU on a plate on top; your label is the first placed label', () => {
  const me = p(1, 5000, 5000, 0);
  let seen = null;
  const g = pixelStub();
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [p(10, 5005, 5003, 1), p(11, 5060, 5000, 2), p(12, 5000, 4990, 3)], drop: null, next: null, overlays: [(g, v) => { seen = v; }] });
  const { rects } = g.rec, at = ['p10', 'p11', 'p12', 'p1'].map((t) => drew(rects, t));
  assert.deepEqual(at.map((i) => i >= 0), [false, true, false, true], 'p11, 60 units off, is the only other name');
  const you = drew(rects, 'YOU', 4, '#fff');
  assert.ok(you > Math.max(...at), 'YOU after every name');
  assert.equal(rects[you - 1][4], TEAMS[0].color, 'on a plate in your colour');
  assert.ok(seen.you && seen.you.y0 < seen.you.y1);
  assert.deepEqual(seen.placed, [{ x: 960, y: seen.you.y1, w: seen.you.x1 - seen.you.x0, h: seen.you.y1 - seen.you.y0 }]);
});

test("draw: a Queen's own carriers never fold and glow in her colour, enemy carriers' boxes dim; a carrier's own Queen gets a heavy ring", () => {
  const me = p(1, 5001, 5002, 0, ROLE.QUEEN), ents = [];
  for (let i = 0; i < 400; i++) ents.push({ ...p(100 + i, 4960 + (i % 20) * 4, 4960 + Math.floor(i / 20) * 4, i % 4), gift: true });
  const { texts, alphas } = frame(me, ents);
  assert.equal(count(alphas, 0.45) + count(alphas, 0.35 * 0.45), 100, 'all 100 of her team drawn, each box on a glow (faded over you)');
  assert.ok(count(texts, /^\+\d+$/) > 10, 'enemies still fold');
  const far = [0, 1, 2].map((i) => ({ ...p(20 + i, 5100, 4950 + 50 * i, 1 + i), gift: true }));
  assert.deepEqual(frame(me, far).alphas, [0.35, 1, 0.35, 1, 0.35, 1], 'each enemy box at 35%');
  const carrier = { ...p(1, 5000, 5000, 0), gift: true }, queens = [p(2, 5030, 5000, 0, ROLE.QUEEN), p(3, 4900, 5000, 1, ROLE.QUEEN)];
  const q = frame(carrier, queens).ops;
  const GOLD = /^stroke rgba\(255,200,40,/;
  assert.deepEqual([count(q, /^stroke #12202b 15\.3/), count(q, /^stroke #D55E00 8\.9/), count(q, GOLD)], [1, 2, 1], 'only your own Queen: the ring, and her halo in your colour; the enemy halo gold');
  const plain = frame(p(1, 5000, 5000, 0), queens).ops;
  assert.deepEqual([count(plain, /^stroke #12202b 15\.3/), count(plain, /^stroke #D55E00 8\.9/), count(plain, GOLD)], [0, 1, 1], 'not without a present; the halos stay');
});

test('placeLabel: a triangle placed first pushes a label off it', () => {
  const placed = [{ x: 500, y: 916, w: 32, h: 32 }]; // a triangle's box around its tip at (500, 900)
  assert.equal(placeLabel(placed, 500, 905, 100, 21, -17), 871, 'up past its top edge');
  assert.equal(placeLabel(placed, 620, 905, 100, 21, -17), 905, 'clear of it to the side');
});

// One frame with arrows (labels from hud.js), returning its text and what it placed (your label, triangles, labels).
const arrows = (o) => {
  const g = pixelStub(), me = p(1, 5000, 5000, 0);
  let placed = null;
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: null, next: null, overlays: [(g, v) => { placed = v.placed; }], ...o });
  const scale = Math.round((o.h ?? 1080) / 270), all = [...new Set(Object.values(o.labels ?? {}).filter(Boolean).map((l) => l.text))];
  return { texts: [...g.rec.texts, ...all.filter((t) => drew(g.rec.rects, t, scale) >= 0)], placed }; // arrow labels are pixel text
};
const lab = (text) => ({ text, k: 0, w: 0 });

test("draw: one arrow per place: a faint arrow within 300 units of the goal's target is left out", () => {
  const drop = { x: 6000, y: 5000, r: 200 }, labels = { ring: lab("Santa's ring: 10 s (lands again 0:08)"), next: lab("Santa's next rooftop: 13 s (lands 0:08)"), queen: lab('Your Queen: 11 s'), pass: lab('Yeti Pass: 10 s') };
  const pass = { x: 5000, y: 6000, suits: 3, from: null, to: drop };
  const ring = arrows({ drop, next: { x: 6300, y: 5100 }, queen: { x: 6100, y: 5000 }, pass, goal: 'ring', labels }).texts;
  assert.deepEqual([labels.ring, labels.next, labels.queen, labels.pass].map((l) => count(ring, l.text)), [1, 0, 0, 1], 'the ring and the next drop on one pad, the Queen at the ring: one arrow there; the pass is elsewhere');
  const queen = arrows({ drop, queen: { x: 5000, y: 3000 }, pass, goal: 'queen', labels: { ...labels, ring: lab("Santa's ring: 10 s") } }).texts;
  assert.deepEqual([count(queen, "Santa's ring: 10 s"), count(queen, 'Your Queen: 11 s')], [1, 1], 'a goal elsewhere keeps the faint ring arrow');
  const near = arrows({ drop, queen: { x: 6100, y: 5000 }, goal: 'queen', labels }).texts;
  assert.deepEqual([count(near, labels.ring.text), count(near, 'Your Queen: 11 s')], [0, 1], 'the Queen goal at the ring hides the ring arrow');
});

test('draw: the Yeti Pass label says when an empty pass refills', () => {
  const pass = (suits) => ({ x: 5000, y: 5050, suits, refill: '0:12', from: null, to: { x: 6000, y: 5000 } });
  assert.equal(count(arrows({ pass: pass(0) }).texts, 'Yeti Pass: 0 suits · refills 0:12'), 1);
  assert.equal(count(arrows({ pass: pass(1) }).texts, 'Yeti Pass: 1 suit'), 1, 'suits left: no refill clock');
});

test('draw: an arrow label sits clear of its own triangle, whichever way it points', () => {
  const sc = 1.6, rad = 1080 * 0.42; // the goal arrow's scale at time 1000 (the pulse's low point), the arrow circle
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.6, 0.8], [-0.8, -0.6]]) {
    const { placed } = arrows({ drop: { x: 5000 + 1000 * dx, y: 5000 + 1000 * dy, r: 200 }, goal: 'ring', labels: { ring: lab("Santa's ring: 88 s (lands again 0:08)") } });
    const l = placed.at(-1), tx = 960 + dx * rad, ty = 540 + dy * rad, hw = 16 * sc;
    const over = l.x - l.w / 2 < tx + hw && tx - hw < l.x + l.w / 2 && l.y - l.h < ty + hw && ty - hw < l.y;
    assert.ok(!over, `pointing (${dx}, ${dy}): label ${JSON.stringify(l)}, tip (${tx}, ${ty})`);
  }
});

test('draw: at 1280x800 the goal label holds still through the pulse and clears its triangle at the peak', () => {
  const rad = 800 * 0.42, hw = 16 * 1.76; // the arrow circle; the goal triangle at the pulse's peak (time 1500)
  for (let deg = 0; deg < 360; deg += 2) {
    const dx = Math.cos((deg * Math.PI) / 180), dy = Math.sin((deg * Math.PI) / 180), tx = 640 + dx * rad, ty = 400 + dy * rad;
    const [lo, hi] = [1000, 1500].map((time) => arrows({ w: 1280, h: 800, time, drop: { x: 5000 + 1000 * dx, y: 5000 + 1000 * dy, r: 200 }, goal: 'ring', labels: { ring: lab("Santa's ring: 88 s (lands again 0:08)") } }).placed.at(-1));
    assert.equal(hi.y, lo.y, `${deg} deg: the label moves with the pulse`);
    const over = lo.x - lo.w / 2 < tx + hw && tx - hw < lo.x + lo.w / 2 && lo.y - lo.h < ty + hw && ty - hw < lo.y;
    assert.ok(!over, `${deg} deg: label ${JSON.stringify(lo)}, tip (${tx}, ${ty})`);
    if (deg % 180 === 0) assert.ok(Math.abs(lo.y - lo.h / 2 - ty) < 10, `${deg} deg: beside its arrow, not under it`);
  }
});

test('draw: the lift-off label stays below the team panel', () => {
  const at = (dx, dy, text = 'Santa lifts off 0:42') => { // 1280x800: font scale 0.8; Santa's ring 200 units across, on screen
    const g = stubContext(), me = p(1, 5000, 5000, 0);
    draw(g, { w: 1280, h: 800, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 5000 + dx, y: 5000 + dy, r: 200 }, next: null, overlays: [], ring: { share: [1, 1, 1, 1], label: lab(text) } });
    return g.rec.at[g.rec.texts.indexOf(text)];
  };
  assert.deepEqual(at(-200, -120).slice(0, 2), [320, 184 * 0.8], 'upper left: under the panel (16 + 144 + margin)');
  assert.deepEqual(at(200, -120).slice(0, 2), [960, 40 * 0.8], 'upper right: clear of the panel, held at the top');
  // at x 569 the bar (90 units each side) clears the panel's 572-unit edge, but this label's half width (147 px) does not
  assert.deepEqual([at(-30, -120)[1], at(-30, -120, 'Santa lifts off 0:20 (no sleigh this time)')[1]], [40 * 0.8, 184 * 0.8], 'a wide label goes under the panel');
});

test('draw: with s.top the lift-off label waits for the full-resolution pass, at the size it has there', () => {
  const me = p(1, 5000, 5000, 0), buf = stubContext(), top = [], ring = { share: [1, 1, 1, 1], label: lab('Santa lifts off 0:42') };
  draw(buf, { w: 427, h: 267, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 4800, y: 4880, r: 200 }, next: null, overlays: [], ring, top });
  assert.ok(!buf.rec.texts.includes('Santa lifts off 0:42') && top.length === 1, 'nothing drawn into the buffer');
  const full = stubContext();
  top[0](full, 3); // 1281 x 801 device px
  const at = full.rec.at[full.rec.texts.indexOf('Santa lifts off 0:42')];
  assert.equal(at[2], '700 14px system-ui, sans-serif', 'the font of an 801-px-tall window, not of the 267-px buffer');
  assert.deepEqual(at.slice(0, 2), [1281 * 0.25, 184 * 0.8], 'placed in device px, under the team panel');
});

test("draw: your team's share of the painted ring, in your colour, right of the share bar", () => {
  const share = (team, counts) => {
    const g = stubContext(), me = p(1, 5000, 5000, team), ops = [];
    g.strokeText = (t) => ops.push(`halo ${t} ${g.strokeStyle}`);
    draw(g, { w: 1280, h: 800, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 5200, y: 5000, r: 200 }, next: null, overlays: [], ring: { share: counts, label: lab('Santa lifts off 0:08') } });
    const lx = g.rec.at[g.rec.texts.indexOf('Santa lifts off 0:08')][0], i = g.rec.texts.findIndex((t) => t.endsWith('%'));
    return i < 0 ? null : { text: g.rec.texts[i], right: g.rec.at[i][0] >= lx + 90 * 0.8, color: g.rec.at[i][3], halo: ops.includes(`halo ${g.rec.texts[i]} #fff`) };
  };
  assert.deepEqual(share(3, [25, 31, 18, 26]), { text: '26%', right: true, color: TEAMS[3].color, halo: true }, 'as the rush line rounds it');
  assert.deepEqual(share(1, [0, 0, 0, 0]).text, '0%', 'all snow');
  const g = stubContext();
  draw(g, { w: 1280, h: 800, cam: [5000, 5000], time: 1000, self: null, ents: [], drop: { x: 5200, y: 5000, r: 200 }, next: null, overlays: [], ring: { share: [1, 0, 0, 0], label: lab('Santa lifts off 0:08') } });
  assert.ok(!g.rec.texts.some((t) => t.endsWith('%')), 'no team, no share');
});

test('draw: a tall prop over a visible player draws see-through, and none fades with no one near', () => {
  const pine = propsIn(0, 0, 10000, 10000).find((q) => q.kind === 'pine');
  const me = p(1, pine.x, pine.y - 4, 0), near = stubContext(), alone = stubContext();
  draw(near, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: null, next: null, overlays: [] });
  assert.ok(near.rec.alphas.includes(0.4), 'the pine over you fades');
  draw(alone, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: null, ents: [], drop: null, next: null, overlays: [] });
  assert.ok(!alone.rec.alphas.includes(0.4));
});

test("draw: Santa's sleigh parks on the pad under the crowd and flies over it in the last 2 s before the jump", () => {
  const me = p(1, 5000, 5000, 0);
  const order = (lift) => {
    const g = stubContext();
    g.fillRect = () => { if (g.fillStyle === '#ffd447') g.rec.ops.push('harness'); }; // the sleigh's harness
    draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 5000, y: 5000, r: 200 }, next: null, overlays: [], lift });
    const ops = g.rec.ops;
    return [ops.includes('harness'), ops.indexOf('harness') < ops.indexOf('stroke #fff 5')];
  };
  assert.deepEqual(order(30000), [true, true], 'parked: drawn before your ring and sprite');
  assert.deepEqual(order(1000), [true, false], 'lifting: drawn after you');
});

test('draw: each player is its cached sprite in the pose s.poses gives, and the out pose without one', () => {
  const me = p(1, 5000, 5000, 0), q = p(2, 5050, 5000, 1, ROLE.QUEEN), frozen = { ...p(3, 4950, 5000, 2), out: true };
  const poses = new Map([[2, { pose: 'walk1', facing: -1, bob: 0 }]]);
  const { images } = frame(me, [q, frozen], poses);
  assert.ok(images.includes(sprite(ROLE.QUEEN, 'walk1', 1, -1, mk)), 'the Queen walking left');
  assert.ok(images.includes(sprite(ROLE.ELF, 'out', 2, 1, mk)), 'a frozen Elf in the ice block');
  assert.ok(images.includes(sprite(ROLE.ELF, 'idle', 0, 1, mk)), 'you, idle with no pose');
});

test('draw: a threat in view gets a red diamond and a red ring at its feet, the ring pulsing', () => {
  const me = p(1, 5000, 5000, 0), q = p(2, 5050, 5000, 1, ROLE.QUEEN);
  const at = (time) => {
    const g = pixelStub();
    let r = null;
    g.ellipse = (x, y, rx) => { r = rx; };
    draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time, self: me, ents: [q], drop: null, next: null, overlays: [], makeCanvas: mk });
    return { ops: g.rec.ops, r };
  };
  const a = at(1000), b = at(1250);
  assert.deepEqual([count(a.ops, RED), count(a.ops, RED_RING)], [1, 1]);
  assert.notEqual(a.r, b.r, 'the ring steps in and out');
});

test("draw: a marked player's name sits over its marker, not on it", () => {
  const me = p(1, 5000, 5000, 0), ents = [p(2, 5100, 5000, 1, ROLE.YETI), p(3, 4900, 5000, 2, ROLE.QUEEN)]; // prey, then a threat
  const g = pixelStub(), marks = [];
  g.rect = (x, y) => marks.push([x, y, g.rec.ops.length]);
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents, drop: null, next: null, overlays: [], makeCanvas: mk });
  for (const [name, x] of [['p2', 960 + 100 * 3.2], ['p3', 960 - 100 * 3.2]]) {
    const i = drew(g.rec.rects, name), n = ref.get(`${name}|4|#12202b`).length;
    const bottom = Math.max(...g.rec.rects.slice(i, i + n).map(([, y, , h]) => y + h));
    const top = Math.min(...marks.filter(([mx]) => Math.abs(mx - x) < 40).map(([, y]) => y));
    assert.ok(i >= 0 && bottom <= top, `${name}: name bottom ${bottom}, marker top ${top}`);
  }
});
