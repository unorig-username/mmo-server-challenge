import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleScreen, TEAMS } from '../js/ui.js';

// Just enough DOM for titleScreen. Hiding the title never moves focus here, as in Firefox (bug 570835): only blur() does.
function dom() {
  const doc = { createElement: (tag) => el(tag.toUpperCase()) };
  const el = (tagName) => ({
    tagName, value: '', textContent: '', style: {}, children: [],
    append(...c) { this.children.push(...c); }, setAttribute() {},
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

test('title: the Queen > Elf > Yeti > Queen strip, the move, throw and crown pills, and no team patterns', () => {
  const { root } = dom();
  titleScreen(root);
  const strip = root.innerHTML.match(/<div class="strip"[^]*?<\/div>/)?.[0] ?? '';
  assert.deepEqual([...strip.matchAll(/<b>(\w+)<\/b>/g)].map((m) => m[1]), ['Queen', 'Elf', 'Yeti', 'Queen']);
  assert.equal((strip.match(/<svg/g) || []).length, 4, 'an icon for each');
  assert.deepEqual([...root.innerHTML.matchAll(/class="pill">.*?(\w+)<\/span>/g)].map((m) => m[1]), ['move', 'throw', 'crown']);
  // The paint is flat colour: a team button shows its name and blurb, never a pattern the game doesn't draw.
  const blurbs = root.querySelector('.teams').children.map((b) => b.children[1].textContent);
  assert.deepEqual(blurbs, TEAMS.map((t) => t.blurb));
  assert.doesNotMatch(root.innerHTML + blurbs, /stripes|chevrons|dots|rings/);
});

test('title: the remembered name and team start filled in, and the shelf shows under Play', async () => {
  const { root } = dom();
  const pick = titleScreen(root, { name: 'Lee88', team: 2, shelf: '<div class="shelf">S</div>' });
  assert.match(root.innerHTML, /class="play">Play<\/button><div class="shelf">S<\/div>/);
  root.querySelector('#nm').onkeydown({ key: 'Enter' });
  assert.deepEqual(await pick, { name: 'Lee88', team: 2 });
});
