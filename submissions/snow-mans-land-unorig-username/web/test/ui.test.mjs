import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleScreen, TEAMS, blockLines, toast, toastText, cardLines, CARD_W, CARD_H, globeLines, GLOBE_W } from '../js/ui.js';
import { STAMPS } from '../js/stamps.js';
import { measure, GLYPH_H } from '../js/pixel/font.js';

// Just enough DOM for titleScreen. Hiding the title never moves focus here, as in Firefox (bug 570835): only blur() does.
function dom() {
  const doc = { createElement: (tag) => el(tag.toUpperCase()) };
  const el = (tagName) => ({
    tagName, value: '', textContent: '', style: {}, children: [], attrs: {},
    append(...c) { this.children.push(...c); }, setAttribute(k, v) { this.attrs[k] = v; },
    focus() { doc.activeElement = this; }, blur() { if (doc.activeElement === this) doc.activeElement = doc.body; },
  });
  doc.body = doc.activeElement = el('BODY');
  const found = {};
  const root = { hidden: false, innerHTML: '', querySelector: (s) => (found[s] ??= el(s === '#nm' ? 'INPUT' : 'DIV')) };
  globalThis.document = doc;
  return { doc, root };
}

test('title: Enter in the name field starts the game and leaves no input focused to swallow game keys', async () => {
  const { doc, root } = dom();
  const pick = titleScreen(root);
  const nm = root.querySelector('#nm');
  assert.equal(doc.activeElement, nm, 'the name field has focus on the title screen');
  nm.value = ' Lee88 ';
  nm.onkeydown({ key: 'Enter' });
  assert.deepEqual(await pick, { name: 'Lee88', team: null });
  assert.equal(root.hidden, true);
  assert.equal(doc.activeElement, doc.body);
});

test('title: the strip, the four ways and the keys are labelled for screen readers, and no team patterns', () => {
  const { root } = dom();
  titleScreen(root);
  assert.match(root.innerHTML, /class="strip"[^>]*aria-label="Queen freezes Elf, Elf wraps Yeti, Yeti topples Queen"/);
  for (const w of ['Snowdown', 'Stuffed Stocking', 'Sleigh Ride', 'Snow Day']) assert.match(root.innerHTML, new RegExp(`aria-label="[^"]*${w}:`));
  assert.match(root.innerHTML, /aria-label="[^"]*WASD[^"]*Space[^"]*C: crown[^"]*M: sound[^"]*1-4/);
  assert.match(root.innerHTML, /class="tag" role="img" aria-label="No man's land\? Snow man's land\."/);
  assert.match(root.innerHTML, /class="tip" role="img" aria-label="Never eat the yellow snow\."/);
  // The paint is flat colour: a team button shows its name and blurb, never a pattern the game doesn't draw.
  const blurbs = root.querySelector('.teams').children.map((b) => b.children[1].textContent);
  assert.deepEqual(blurbs, TEAMS.map((t) => `${t.name}. ${t.blurb}`));
  assert.doesNotMatch(root.innerHTML + blurbs, /stripes|chevrons|dots|rings/);
});

test('title: a team card is a button with its pixel art hidden from screen readers, its words in hidden text, its border in team colour', () => {
  const { root } = dom();
  titleScreen(root);
  for (const [i, b] of root.querySelector('.teams').children.entries()) {
    assert.equal(b.tagName, 'BUTTON');
    const [cv, sr] = b.children;
    assert.equal(cv.tagName, 'CANVAS');
    assert.equal(cv.attrs['aria-hidden'], 'true');
    assert.equal(sr.className, 'sr');
    assert.equal(b.style.borderColor, TEAMS[i].color);
  }
  assert.match(root.innerHTML, /<button class="play"><canvas aria-hidden="true"><\/canvas><span class="sr">Play<\/span><\/button>/);
});

test('cardLines: every team name and blurb fits the card, and every card is the same height', () => {
  for (const t of TEAMS) {
    const lines = cardLines(t);
    assert.equal(lines[0].text, t.name.toUpperCase());
    assert.equal(lines.slice(1).map((l) => l.text).join(' '), t.blurb.toUpperCase());
    for (const l of lines) assert.ok(l.x + measure(l.text) <= CARD_W, `${l.text} fits`);
    assert.ok(lines.at(-1).y + GLYPH_H < CARD_H);
  }
});

test('globeLines: every snow globe label fits its cell in two lines at most', () => {
  for (const [, label] of STAMPS) {
    const lines = globeLines(label);
    assert.ok(lines.length <= 2, label);
    for (const l of lines) assert.ok(measure(l) <= GLOBE_W, l);
  }
});

test('title: picking a team presses its card only, and picking it again leaves it to the server', async () => {
  const { root } = dom();
  const pick = titleScreen(root, { team: 0 });
  const cards = root.querySelector('.teams').children;
  assert.deepEqual(cards.map((b) => b.attrs['aria-pressed']), ['true', 'false', 'false', 'false']);
  cards[3].onclick();
  assert.deepEqual(cards.map((b) => b.attrs['aria-pressed']), ['false', 'false', 'false', 'true']);
  cards[3].onclick();
  assert.deepEqual(cards.map((b) => b.attrs['aria-pressed']), ['false', 'false', 'false', 'false']);
  root.querySelector('.play').onclick();
  assert.deepEqual(await pick, { name: '', team: null });
});

test('title: the remembered name and team start filled in, and the shelf shows under Play', async () => {
  const { root } = dom();
  const pick = titleScreen(root, { name: 'Lee88', team: 2, shelf: '<div class="shelf">S</div>' });
  assert.match(root.innerHTML, /Play<\/span><\/button><div class="shelf">S<\/div>/);
  assert.equal(root.querySelector('#nm').value, 'Lee88');
  root.querySelector('#nm').onkeydown({ key: 'Enter' });
  assert.deepEqual(await pick, { name: 'Lee88', team: 2 });
});

test('blockLines: each win name is a head, and paragraphs get a gap so a wrapped line does not read as a new item', () => {
  const lines = blockLines([['Four ways to win', '#ffd447'], ['Snowdown: your Yetis topple enemy Queens 3 times.'], ['Snow Day: most snow painted.']], 120, true);
  assert.deepEqual(lines.map((l) => l.head), [null, 'SNOWDOWN:', null, null, 'SNOW DAY:', null]);
  assert.deepEqual(lines.map((l) => l.y), [0, 14, 24, 34, 48, 58], 'a wrapped line 10 px down, a new paragraph 14');
  assert.deepEqual(blockLines([['WASD or arrows: move.']], 250).map((l) => l.head), [null], 'no heads unless asked');
});

test('toast: sets the message for the HUD and the screen-reader node, and both clear when it expires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const live = { textContent: '' };
  globalThis.document = { getElementById: (id) => (id === 'toast' ? live : null) };
  toast('Sound off (M)', 1500);
  assert.equal(toastText(), 'Sound off (M)');
  assert.equal(live.textContent, 'Sound off (M)', 'the aria-live node says it too');
  toast('Reconnected.');
  t.mock.timers.tick(1500);
  assert.equal(toastText(), 'Reconnected.', 'a newer toast restarts the timer');
  t.mock.timers.tick(2000);
  assert.equal(toastText(), '');
  assert.equal(live.textContent, '');
  delete globalThis.document;
  toast('No DOM', 10); // no document (tests, workers): no throw
  assert.equal(toastText(), 'No DOM');
  t.mock.timers.tick(10);
});
