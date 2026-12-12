import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLabel, placeLabel, fold, draw, nearBox, popAlpha, plateText, CELL, CAP, NAME_GAP, HOLD_MS, OUT_MS } from '../js/render.js';
import { ROLE, namedIds } from '../js/roles.js';
import { stubContext } from './canvas-stub.mjs';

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
const frame = (me, ents) => {
  const g = stubContext();
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents, drop: null, next: null, overlays: [] });
  assert.equal(g.globalAlpha, 1);
  return g.rec;
};
const count = (list, v) => list.filter((t) => (v instanceof RegExp ? v.test(t) : t === v)).length;
const RING = 'stroke #fff 3.5', PIP = 'fill #fff', RED_RING = 'stroke #ff2a2a 5', RED_PIP = 'fill #ff2a2a', SPRITE = 'fill rgba(0,0,0,0.15)'; // at 1080p

test('draw: at a packed ring, plain sprites fold into +N, the 6 nearest named are all too close to your label to draw, and one in front of you fades', () => {
  const me = p(1, 5001, 5002, 0), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4950 + (i % 20) * 5, 4950 + Math.floor(i / 20) * 5, 1 + (i % 3)));
  ents[42].flashAt = 990; // (4960, 4960): at the back of a packed cell, just hit
  const { texts, alphas, ops } = frame(me, ents);
  assert.ok(texts.includes('YOU') && texts.includes('p1'));
  assert.equal(count(ops, 'fill #fff'), 2, 'the fresh hit never folds: its white body and hat');
  assert.ok(texts.filter((t) => /^\+\d+$/.test(t)).length > 10, 'badges');
  assert.equal(namedIds(me, ents, 6, true).size, 7, 'you and the 6 nearest within 70 are named');
  assert.equal(texts.filter((t) => /^p\d{3}$/.test(t)).length, 0, `all 6 within ${NAME_GAP} px of YOU and your name: none drawn`);
  assert.ok(alphas.includes(0.35), 'the sprite at (5000, 5005) is drawn over you, faded');
});

test('draw: over 60 on screen is a crowd until under 50: names thin and all prey but the nearest pip; off screen never counts', () => {
  const me = p(1, 4840, 5000, 0); // an Elf left of enemy Yetis (prey), one per cell, none near your label; Yeti 9999 is below the view
  const yetis = (n) => [p(9999, 5000, 5250, 1, ROLE.YETI), ...Array.from({ length: n }, (_, i) => p(100 + i, 4905 + (i % 10) * 20, 4935 + Math.floor(i / 10) * 20, 1 + (i % 3), ROLE.YETI))];
  for (const [n, crowd] of [[49, false], [60, false], [61, true], [50, true], [49, false]]) {
    const { texts, ops } = frame(me, yetis(n));
    assert.deepEqual([count(texts, /^p\d{3,4}$/), count(ops, RING), count(ops, PIP)], crowd ? [3, 1, n - 1] : [n, n, 0], `${n} on screen (3 within 70)`);
  }
});

test('draw: as a Yeti in a packed crowd only the nearest threat keeps the red ring, the rest pip and fold; Queens never fold', () => {
  const me = p(1, 5001, 5002, 0, ROLE.YETI), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4960 + (i % 20) * 4, 4960 + Math.floor(i / 20) * 4, 1 + (i % 3))); // all threats
  ents.push(p(900, 5006, 5005, 1, ROLE.QUEEN), p(901, 4970, 4960.5, 2, ROLE.QUEEN)); // prey: the nearest, and one at the back of a packed cell
  const { texts, ops } = frame(me, ents);
  assert.equal(count(ops, RED_RING), 1);
  assert.equal(count(ops, RED_PIP), count(ops, SPRITE) - 4, 'a pip on every threat drawn (you and 2 Queens aside), none on a folded one');
  assert.deepEqual([count(ops, RING), count(ops, PIP), count(ops, 'fill #ffd23f')], [1, 1, 2], 'Queen 901 in a packed cell: drawn, with a pip');
  assert.ok(count(texts, /^\+\d+$/) > 10, 'threats fold');
  assert.ok(count(ops, SPRITE) < 100, `${count(ops, SPRITE)} sprites drawn`);
});

test('draw: as a Queen in a packed Elf crowd, enemy Yetis at the back of packed cells never fold', () => {
  const me = p(1, 5001, 5002, 0, ROLE.QUEEN), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4960 + (i % 20) * 4, 4960 + Math.floor(i / 20) * 4, 1 + (i % 3))); // prey
  for (let i = 0; i < 25; i++) ents.push(p(600 + i, 4962 + (i % 5) * 16, 4960.5 + Math.floor(i / 5) * 16, 1 + (i % 3), ROLE.YETI)); // threats
  const { texts, ops } = frame(me, ents);
  assert.ok(count(texts, /^\+\d+$/) > 10, 'prey folds');
  assert.deepEqual([count(ops, 'fill #f3f7fa'), count(ops, RED_RING), count(ops, RED_PIP)], [25, 1, 24]);
});

test('draw: only what is in front of you fades over you: a sprite, its prey mark (not a threat mark), and a badge on you', () => {
  const me = p(1, 5000, 5000, 0, ROLE.QUEEN); // prey in front, prey behind, a threat in front
  const ents = [p(10, 5000, 5006, 1), p(11, 5002, 4994, 2), p(12, 5003, 5010, 3, ROLE.YETI), p(13, 5017, 5006, 1), p(14, 5000, 5025, 2)];
  assert.equal(count(frame(me, ents).alphas, 0.35), 3, 'prey 10 and its mark, threat 12; not prey 13 off to the side or 14 far in front');
  assert.deepEqual(frame(me, [{ ...p(15, 5000, 5006, 1, ROLE.QUEEN), out: true }]).alphas, [0.35, 0.35 * 0.6, 0.35, 1], 'a melted Queen over you');
  const team = Array.from({ length: 12 }, (_, i) => p(20 + i, 4993 + (i % 6) * 2.5, 5009 + Math.floor(i / 6) * 3, 0)); // in your cell, behind you
  const back = Array.from({ length: 12 }, (_, i) => p(40 + i, 4993 + (i % 6) * 2.5, 4980 + Math.floor(i / 6) * 3, 0)); // a pile 30 behind you
  const { texts, alphas } = frame(p(1, 5004, 5014, 0), [...team, ...back]);
  assert.deepEqual([count(texts, '+6'), count(texts, '+9'), count(alphas, 0.35)], [1, 1, 1], 'the 6 unnamed fold into a badge on you; the pile behind into one off you');
});

test("draw: Santa's ring is white dashes on an ink band, no amber, so it reads on every team's paint", () => {
  const g = stubContext(), me = p(1, 5000, 5000, 0);
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 5100, y: 5000, r: 200 }, next: null, overlays: [] });
  const { ops } = g.rec, at = ops.indexOf('stroke #12202b 8');
  assert.ok(at >= 0 && ops[at + 1] === 'stroke #fff 4', ops.join(' | '));
  assert.ok(!ops.some((o) => /e0a800|224,168,0/i.test(o)), 'no amber left on the ring');
  const far = stubContext(); // off screen, not the goal: its faint arrow is ink like the ring's band
  draw(far, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [], drop: { x: 6000, y: 5000, r: 200 }, next: null, overlays: [], labels: { ring: { text: "Santa's ring: 10 s", k: 0, w: 0 } } });
  assert.ok(far.rec.texts.includes("Santa's ring: 10 s") && far.rec.ops.includes('fill #12202b'), far.rec.ops.join(' | '));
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
  const g = stubContext();
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents: [p(10, 5005, 5003, 1), p(11, 5060, 5000, 2), p(12, 5000, 4990, 3)], drop: null, next: null, overlays: [(g, v) => { seen = v; }] });
  const { texts, ops } = g.rec;
  assert.deepEqual(['p10', 'p11', 'p12', 'p1'].map((t) => texts.includes(t)), [false, true, false, true], 'p11, 60 units off, is the only other name');
  assert.ok(texts.at(-1) === 'YOU' && ops.slice(-2).join() === 'fill rgba(18,32,43,0.35),fill #12202b', 'YOU last, on its plate');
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
  assert.deepEqual([count(q, /^stroke #12202b 15\.3/), count(q, /^stroke #D55E00 8\.9/)], [1, 1], 'only your own Queen');
  assert.equal(count(frame(p(1, 5000, 5000, 0), queens).ops, /^stroke #12202b 15\.3/), 0, 'not without a present');
});
