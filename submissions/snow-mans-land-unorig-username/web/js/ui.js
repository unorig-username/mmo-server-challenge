// Title screen (spec 5.4, 7.4) and small DOM helpers. Colours and names are the palette of record.
// The title is a pixel TV: canvas art behind real DOM inputs (kept for keyboard and screen reader use) styled to look pixel.
import { ROLE, roleName } from './roles.js';
import { drawText, measure, wrap } from './pixel/font.js';
import { bindPad, drawCabinet, drawController, tvLayout } from './pixel/tv.js';

// palette.js's INK. palette.js and sprites.js read TEAMS as they load, so a static import of either here is a cycle.
const INK = '#12202b';
export const TEAMS = [
  { name: 'Team Candy Cane', color: '#D55E00', blurb: 'Sweet, sharp, striped.' },
  { name: 'The Evergreens', color: '#009E73', blurb: 'Never lose their colour.' },
  { name: 'Team Yellow Snow', color: '#D99A00', blurb: 'You were warned.' },
  { name: 'The Frostbites', color: '#2F5BD3', blurb: 'They bite back.' },
];

const STRIP = 'Queen freezes Elf, Elf wraps Yeti, Yeti topples Queen';
const WAYS = [
  ['Four ways to win a round', '#ffd447'],
  ['Snowdown: your Yetis topple enemy Queens 3 times.'],
  ['Stuffed Stocking: carry presents from Santa\'s ring to your Queen.'],
  ['Sleigh Ride: most paint in Santa\'s ring when he lifts off, 3 times in a row.'],
  ['Snow Day: most snow painted when time runs out.'],
  ['Everyone starts as an Elf. A present buys a Yeti suit at the Yeti Pass.', '#a8eaff'],
];
const KEYS = 'WASD or arrows: move. The mouse aims. Click or Space: throw. C: crown. M: sound. 1-4: quick pings to everyone near you.';
const label = (lines) => lines.map(([t]) => t).join(' ');

const HEAD = '#ffd447';
// Paragraphs [text, colour] as wrapped pixel-text lines {text, color, y, head}: 10 px a line and 4 more between
// paragraphs, so a wrapped line never reads as a new item. heads: a paragraph's 'NAME:' lead is its head, drawn in HEAD.
export function blockLines(paras, maxW, heads = false) {
  const out = [];
  let y = 0;
  for (const [t, color = '#ffffff'] of paras) {
    wrap(t.toUpperCase(), maxW).forEach((text, i) => { out.push({ text, color, y, head: (heads && i === 0 && /^[^:.]+:/.exec(text)?.[0]) || null }); y += 10; });
    y += 4;
  }
  return out;
}

// CSS px per art pixel for the screen's pixel text, so it fills the screen without overflowing it.
const artPx = (sr) => Math.max(1, Math.min(3, Math.floor(Math.min(sr.w / 540, sr.h / 300))));

// The pixel-art pieces of the screen, drawn once at art resolution; CSS scales them up by whole pixels.
const painted = new WeakSet();
function art(cv, w, h, draw) { cv.width = w; cv.height = h; draw(cv.getContext('2d')); painted.add(cv); }
async function paintArt(root) {
  const { sprite } = await import('./pixel/sprites.js'), mk = () => document.createElement('canvas');
  art(root.querySelector('.logo'), measure("SNOW MAN'S LAND", 3) + 12, 7 * 3 + 12, (g) =>
    drawText(g, "SNOW MAN'S LAND", 4, 4, { scale: 3, color: '#ffffff', outline: INK, shadow: '#2F5BD3' }));
  // Queen, freezes, Elf, wraps, Yeti, topples, Queen: sprites named underneath, verbs over an arrow
  const cells = [ROLE.QUEEN, 'FREEZES', ROLE.ELF, 'WRAPS', ROLE.YETI, 'TOPPLES', ROLE.QUEEN].map((c) => (typeof c === 'string'
    ? { verb: c, w: measure(c) } : { spr: sprite(c, 'idle', 3, 1, mk), name: roleName(c).toUpperCase(), w: Math.max(measure(roleName(c)), 18) }));
  art(root.querySelector('.strip'), cells.reduce((n, c) => n + c.w + 4, 0), 31, (g) => {
    let x = 0;
    for (const c of cells) {
      const mid = x + c.w / 2;
      if (c.spr) {
        g.drawImage(c.spr, Math.round(mid - c.spr.width / 2), 20 - c.spr.height);
        drawText(g, c.name, Math.round(mid), 23, { color: INK, align: 'center' });
      } else {
        drawText(g, c.verb, x, 6, { color: '#2b4a6b' });
        g.fillStyle = INK; g.fillRect(x, 16, c.w - 2, 1); // the arrow
        for (let i = 0; i < 3; i++) g.fillRect(x + c.w - 3 - i, 16 - i, 1, 1 + 2 * i);
      }
      x += c.w + 4;
    }
  });
  const block = (cv, paras, maxW, heads) => {
    const lines = blockLines(paras, maxW, heads), h = lines.length ? lines.at(-1).y + 8 : 1;
    art(cv, maxW + 2, h, (g) => lines.forEach(({ text, color, y, head }) => {
      drawText(g, text, 0, y, { color, shadow: INK });
      if (head) drawText(g, head, 0, y, { color: HEAD, shadow: INK }); // the win's name over its own white glyphs
    }));
  };
  block(root.querySelector('.ways'), WAYS, 250, true);
  block(root.querySelector('.keys'), [[KEYS, '#ffffff']], 250);
}

// The cabinet, the snow picture and the pad, redrawn every frame until signal aborts; the screen's DOM sits on the
// picture. Only in a browser: tests drive the DOM part alone.
function runTv(root, signal) {
  const cv = root.querySelector('.tv'), g = cv.getContext('2d'), scr = root.querySelector('.screen');
  const want = bindPad(window, signal), at = { ...want };
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  cv.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
  let lay = null, key = '';
  // sized now: the next frame scales them. A failure (say, sprites.js not loading) hides what it left unpainted rather
  // than leaving 300x150 blanks.
  paintArt(root).catch((e) => {
    console.warn('title art failed', e);
    for (const a of root.querySelectorAll('.screen canvas')) a.hidden ||= !painted.has(a);
  }).then(() => { key = ''; });
  const frame = (now) => {
    if (signal.aborted) return;
    const dpr = devicePixelRatio || 1, w = innerWidth, h = innerHeight;
    if (key !== `${w}x${h}@${dpr}`) { // a resize or a DPR change: new boxes, and the screen's DOM follows the tube
      key = `${w}x${h}@${dpr}`; lay = tvLayout(w, h);
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      const sr = lay.screen, px = artPx(sr);
      Object.assign(scr.style, { left: `${sr.x}px`, top: `${sr.y}px`, width: `${sr.w}px`, height: `${sr.h}px` });
      for (const a of root.querySelectorAll('.screen canvas')) a.style.width = `${a.width * px}px`;
    }
    for (const k in want) at[k] += (want[k] - at[k]) * 0.45; // presses have travel
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    drawCabinet(g, lay.cab, lay.screen, still ? 0 : now);
    drawController(g, lay.pad.x, lay.pad.y, lay.pad.k, at, lay.port);
    requestAnimationFrame(frame);
  };
  frame(performance.now());
}

// Resolves with {name, team} (team is null when the player picks nothing: the server assigns one).
// mem: {name, team, shelf} remembered in this browser (stamps.js): the name and team to start from, the shelf's HTML.
export function titleScreen(root, mem = {}) {
  return new Promise((resolve) => {
    let team = mem.team ?? null;
    root.innerHTML = `<canvas class="tv" aria-hidden="true"></canvas><div class="screen"><div class="col">
      <h1><canvas class="logo" role="img" aria-label="Snow Man's Land"></canvas></h1>
      <p class="tag">No man's land? Snow man's land.</p>
      <canvas class="strip" role="img" aria-label="${STRIP}"></canvas>
      <canvas class="ways" role="img" aria-label="${label(WAYS)}"></canvas>
      <canvas class="keys" role="img" aria-label="${KEYS}"></canvas></div>
      <div class="col"><input id="nm" type="text" maxlength="16" placeholder="Your name" autocomplete="off" aria-label="Your name">
      <div class="teams"></div>
      <button class="play">Play</button>${mem.shelf ?? ''}
      <p class="tip">Never eat the yellow snow.</p></div></div>`;
    const grid = root.querySelector('.teams');
    const btns = TEAMS.map((t, i) => {
      const b = document.createElement('button');
      b.className = 'team';
      b.setAttribute('aria-pressed', String(i === team));
      const sw = document.createElement('span');
      sw.className = 'sw';
      sw.style.background = t.color;
      const nm = document.createElement('b');
      nm.append(sw, t.name);
      const sm = document.createElement('small');
      sm.textContent = t.blurb;
      b.append(nm, sm);
      b.onclick = () => {
        team = team === i ? null : i; // click again to leave it to the server
        btns.forEach((x, j) => x.setAttribute('aria-pressed', String(j === team)));
      };
      grid.append(b);
      return b;
    });
    // Blur first: a focused input that is hidden keeps the keys in Firefox, and typing() in main.js then drops them all.
    const stop = new AbortController();
    const go = () => { document.activeElement?.blur(); root.hidden = true; stop.abort(); resolve({ name: root.querySelector('#nm').value.trim(), team }); };
    root.querySelector('.play').onclick = go;
    root.querySelector('#nm').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    root.querySelector('#nm').value = mem.name ?? '';
    root.querySelector('#nm').focus();
    if (globalThis.window) runTv(root, stop.signal);
  });
}

// The toast: hud.js draws toastText() in pixel text on a HUD plate; #toast (index.html) is its visually hidden
// aria-live copy for screen readers.
let toastTimer = 0, toastMsg = '';
export const toastText = () => toastMsg;
export function toast(text, ms = 3500) {
  const el = globalThis.document?.getElementById('toast');
  toastMsg = text;
  if (el) el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastMsg = ''; if (el) el.textContent = ''; }, ms);
}
