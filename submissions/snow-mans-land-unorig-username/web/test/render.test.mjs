import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLabel, placeLabel } from '../js/render.js';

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
