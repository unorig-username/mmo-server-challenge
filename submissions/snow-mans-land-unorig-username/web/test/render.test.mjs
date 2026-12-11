import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabel, fold, draw, CELL, CAP } from '../js/render.js';
import { ROLE } from '../js/roles.js';
import { stubContext } from './canvas-stub.mjs';

test('placeLabel: overlapping labels stack by step, clear ones stay put', () => {
  const placed = [];
  assert.equal(placeLabel(placed, 500, 900, 120, 17, -17), 900);
  assert.equal(placeLabel(placed, 510, 900, 100, 17, -17), 883, 'second arrow the same way: one row up');
  assert.equal(placeLabel(placed, 495, 900, 140, 17, -17), 866, 'third: past both');
  assert.equal(placeLabel(placed, 800, 900, 120, 17, -17), 900, 'clear of the others horizontally');
  assert.equal(placed.length, 4);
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

test('draw: at a packed ring, plain sprites fold into +N, names thin to the 6 nearest, and one in front of you fades', () => {
  const p = (id, x, y, team) => ({ id, name: `p${id}`, team, role: ROLE.ELF, out: false, x, y, flashAt: -Infinity });
  const me = p(1, 5001, 5002, 0), ents = [];
  for (let i = 0; i < 400; i++) ents.push(p(100 + i, 4950 + (i % 20) * 5, 4950 + Math.floor(i / 20) * 5, 1 + (i % 3)));
  const g = stubContext();
  draw(g, { w: 1920, h: 1080, cam: [me.x, me.y], time: 1000, self: me, ents, drop: null, next: null, overlays: [] });
  const { texts, alphas } = g.rec;
  assert.ok(texts.includes('YOU') && texts.includes('p1'));
  assert.ok(texts.filter((t) => /^\+\d+$/.test(t)).length > 10, 'badges');
  assert.equal(texts.filter((t) => /^p\d{3}$/.test(t)).length, 6, 'names: the 6 nearest within 70');
  assert.ok(alphas.includes(0.35), 'the sprite at (5000, 5005) is drawn over you, faded');
  assert.equal(g.globalAlpha, 1);
});
