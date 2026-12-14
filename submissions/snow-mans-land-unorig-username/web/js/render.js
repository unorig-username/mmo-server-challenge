// Canvas2D renderer: snow ground, the nine rooftops, players by role, drop rings, the Yeti Pass, blizzard fog. Reads state, owns none.
import { TEAMS } from './ui.js';
import { ROLE, RULES, CROWD, markFor, namedIds, nearest, carryLook, sameRoof } from './roles.js';
import { ROOFTOPS } from './forecast.js';
import { propsIn, propSize, drawProp, drawGate, drawSleigh, sleighLift, sleighSpot, snowTile, TALL } from './pixel/scenery.js';
import { SNOW } from './pixel/palette.js';

const PX_PER_UNIT = 3.2; // at 1080p (spec 7.4): the 150-unit fog circle fills the screen height
export const pxPerUnit = (h) => PX_PER_UNIT * (h / 1080);
const FOG_NEAR = 120, FOG_FAR = 150; // units
const SIZE = 10000;
const R = 8; // player radius in units
const FLASH_MS = 80; // a victim of your hit fills white this long (main.js sets flashAt)
const PASS_COLOR = '#7b4fc9'; // purple: no team, ring or threat colour is near it
const SHAG = Array.from({ length: 18 }, (_, i) => { const a = (i / 18) * 2 * Math.PI, m = i % 2 ? 0.8 : 1; return [Math.cos(a) * m, Math.sin(a) * m]; });
const size = (e) => R * (e.role === ROLE.YETI ? 1.6 : 1);
const overYou = (e, me) => Math.abs(e.x - me.x) < size(e) + size(me) && e.y - me.y < 2 * size(e) + size(me); // e in front: its hat reaches your feet
export const CELL = 16, CAP = 3; // units, one Elf across: a cell with over CAP sprites folds its plain ones into '+N'
const FADE = 0.35, PROP_FADE = 0.4, MARGIN = 40; // alpha of a sprite drawn over you; units past the screen edge still drawn (gift box, name)
const CALM = 50; // a crowd (over CROWD on screen) lasts until under CALM, so a count near CROWD doesn't flicker names and pips
const INK = '#12202b';
export const NAME_GAP = 40; // px at 1080p: no other name comes this close to your label

// Text on a solid plate, so it reads on any crowd and paint (pop-ups, throw tiers, YOU, the ping wait): a rounded pill
// in fill under a short ink shadow, with text in color, centred at x on baseline y, px tall (weight 800); edge: an
// outline colour or null. u: the font scale. Returns the pill's width.
export function plateText(g, text, x, y, px, u, fill = INK, color = '#fff', edge = null) {
  g.font = `800 ${Math.round(px)}px system-ui, sans-serif`; g.textAlign = 'center';
  const w = g.measureText(text).width + px * 1.2, h = px * 1.45, top = y - px * 1.05;
  g.fillStyle = 'rgba(18,32,43,0.35)'; pill(g, x - w / 2, top + 3 * u, w, h); g.fill();
  g.fillStyle = fill; pill(g, x - w / 2, top, w, h); g.fill();
  if (edge) { g.strokeStyle = edge; g.lineWidth = 2.5 * u; g.stroke(); }
  g.fillStyle = color; g.fillText(text, x, y);
  return w;
}
const pill = (g, x, y, w, h) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, h / 2); else g.rect(x, y, w, h); };
// A pop-up's or tier label's alpha t ms after it shows: full for HOLD_MS, then gone over OUT_MS.
export const HOLD_MS = 1200, OUT_MS = 400;
export const popAlpha = (t) => (t < HOLD_MS ? 1 : Math.max(0, 1 - (t - HOLD_MS) / OUT_MS));
// Whether box (x0, y0)-(x1, y1) comes within gap of box a {x0, y0, x1, y1}.
export const nearBox = (a, x0, y0, x1, y1, gap) => x0 < a.x1 + gap && a.x0 - gap < x1 && y0 < a.y1 + gap && a.y0 - gap < y1;

// Per-frame buffers, reused so draw's own code allocates nothing per player (sort's work array aside).
const order = [], marks = [], looks = [], named = new Set(), plus = [], byY = (a, b) => a.y - b.y;
const nameT = [], nameX = [], nameY = []; // this frame's names (text, x, baseline), drawn over everyone after the sprites
let tile = null, pat = null, patFor = null; // the snow tile and its pattern for the context it was made on
let crowd = false, meRef = null; // meRef: this frame's you, for person()
let kept = new Uint8Array(0), ci = new Int32Array(0), cn = ci, ck = ci, cs = ci, sumX = new Float64Array(0), sumY = sumX;
const F = { hide: new Uint8Array(0), nb: 0, bx: sumX, by: sumX, bn: ci };

// Heavy overlap: es in depth order (y ascending), keep[i] set for one that always draws (you, named, a threat outside a
// crowd or a Yeti one in it, a Queen, a fresh hit). In each world-aligned CELL x CELL cell over [x0, x1] x [y0, y1]
// with more than CAP sprites, the plain ones at the back fold until CAP show (keepers count, and never fold), unless
// that folds just one (a '+1' hides nothing). Returns F (buffers reused by the next call): hide[i] for a folded
// sprite, and nb badges, badge j at (bx[j], by[j]), the mean of its bn[j] folded sprites.
// shortcut: a pile on a cell edge splits across cells and folds late (16 on a corner never fold), upgrade to overlap
// clustering if ring screenshots show it.
export function fold(es, keep, x0, y0, x1, y1) {
  const c0 = Math.floor(x0 / CELL), r0 = Math.floor(y0 / CELL), cols = Math.floor(x1 / CELL) - c0 + 1;
  const rows = Math.floor(y1 / CELL) - r0 + 1, cells = cols * rows, n = es.length;
  if (cn.length < cells) {
    [cn, ck, cs] = [0, 0, 0].map(() => new Int32Array(cells));
    [sumX, sumY, F.bx, F.by] = [0, 0, 0, 0].map(() => new Float64Array(cells)); F.bn = new Int32Array(cells);
  }
  if (ci.length < n) { ci = new Int32Array(n * 2); F.hide = new Uint8Array(n * 2); }
  cn.fill(0, 0, cells); ck.fill(0, 0, cells); cs.fill(0, 0, cells); sumX.fill(0, 0, cells); sumY.fill(0, 0, cells);
  for (let i = 0; i < n; i++) {
    const c = Math.floor(es[i].x / CELL) - c0, r = Math.floor(es[i].y / CELL) - r0;
    ci[i] = c >= 0 && c < cols && r >= 0 && r < rows ? r * cols + c : -1;
    if (ci[i] >= 0) { cn[ci[i]]++; ck[ci[i]] += keep[i] ? 1 : 0; }
  }
  F.nb = 0;
  for (let i = 0; i < n; i++) {
    const c = ci[i];
    F.hide[i] = 0;
    if (c < 0 || keep[i]) continue;
    const folds = cn[c] - Math.max(CAP, ck[c]); // plain ones beyond what CAP leaves after the keepers
    if (folds < 2 || cs[c] >= folds) continue;
    F.hide[i] = 1; sumX[c] += es[i].x; sumY[c] += es[i].y;
    if (++cs[c] === folds) { F.bx[F.nb] = sumX[c] / folds; F.by[F.nb] = sumY[c] / folds; F.bn[F.nb++] = folds; }
  }
  return F;
}

// The rooftops Santa lands on, as snowy landing pads: a snow slab under the paint (under = true), then over it a dark
// eave with a snow lip, a dashed landing square and a ring of lights chasing round it, so a roof reads through any
// paint. z: px per art pixel; now (ms) drives the chase.
function rooftops(g, sx, sy, k, under, now, z) {
  for (const r of ROOFTOPS) {
    const X = Math.round(sx(r.x)), Y = Math.round(sy(r.y)), W = Math.round(r.w * k), i = Math.round(25 * k), e = 2 * z;
    if (under) { g.fillStyle = '#d8e2ea'; g.fillRect(X, Y, W, W); continue; }
    g.fillStyle = '#7f95a5'; g.fillRect(X, Y, W, e); g.fillRect(X, Y + W - e, W, e); g.fillRect(X, Y, e, W); g.fillRect(X + W - e, Y, e, W);
    g.fillStyle = SNOW[0]; g.fillRect(X + e, Y + e, W - 2 * e, z); // the snow lip under the top eave
    g.fillStyle = '#9fb2c0';
    const a = X + i, b = Y + i, s = W - 2 * i, step = 6 * z;
    for (let d = 0; d < s; d += step) { const l = Math.min(3 * z, s - d); g.fillRect(a + d, b, l, z); g.fillRect(a + d, b + s - z, l, z); g.fillRect(a, b + d, z, l); g.fillRect(a + s - z, b + d, z, l); }
    const n = 16, chase = Math.floor(now / 140); // lights evenly round the square, one in four lit, moving clockwise
    for (let j = 0; j < n; j++) {
      const t = (j / n) * 4, side = Math.floor(t), f = t - side, q = Math.round(f * s);
      const [lx, ly] = side === 0 ? [a + q, b] : side === 1 ? [a + s, b + q] : side === 2 ? [a + s - q, b + s] : [a, b + s - q];
      g.fillStyle = (j + n - (chase % n)) % 4 === 0 ? '#fff4b0' : '#f2b632';
      g.fillRect(lx - z, ly - z, 2 * z, 2 * z);
    }
  }
}

// Bulbs round a ring at (X, Y), Rp px across, z px each side of an art pixel. chase: Santa's ring, red and green with one
// in four lit and moving; otherwise all unlit grey (his next rooftop). One path per colour, so a few fills a frame.
function bulbs(g, X, Y, Rp, z, now, chase) {
  const n = Math.max(12, Math.round((2 * Math.PI * Rp) / (6 * z))), lit = Math.floor(now / 110);
  const colours = chase ? ['#d7303f', '#2fa84f', '#fff4b0'] : ['#7a8fa0'];
  colours.forEach((col, c) => {
    g.beginPath();
    for (let i = 0; i < n; i++) {
      if (chase && ((i + lit) % 4 === 0 ? 2 : i % 2) !== c) continue;
      const a = (i / n) * 2 * Math.PI;
      g.rect(Math.round(X + Math.cos(a) * Rp) - z, Math.round(Y + Math.sin(a) * Rp) - z, 2 * z, 2 * z);
    }
    g.fillStyle = col; g.fill();
  });
}

const flakes = Array.from({ length: 90 }, (_, i) => ({ a: (i * 97) % 360, d: 20 + ((i * 53) % 140), s: 0.5 + (i % 5) * 0.25 }));

// Headgear on a head of radius r whose top is at y; each returns the top of what it drew.
function hat(g, x, y, r, color) {
  const b = y + r * 0.35, t = b - r * 1.5;
  g.fillStyle = color; g.strokeStyle = '#fff';
  g.beginPath(); g.moveTo(x - r * 0.8, b); g.lineTo(x + r * 0.8, b); g.lineTo(x + r * 0.45, t); g.closePath(); g.fill(); g.stroke();
  return t;
}
function crown(g, x, y, r) {
  const w = r * 0.8, b = y + r * 0.25, t = b - r;
  g.fillStyle = '#ffd23f'; g.strokeStyle = '#6b4a00';
  g.beginPath(); g.moveTo(x - w, b); g.lineTo(x - w, t); g.lineTo(x - w / 2, b - r * 0.45); g.lineTo(x, t - r * 0.15);
  g.lineTo(x + w / 2, b - r * 0.45); g.lineTo(x + w, t); g.lineTo(x + w, b); g.closePath(); g.fill(); g.stroke();
  return t - r * 0.15;
}

// One player at screen (x, y), k px per unit. Looks (spec 14.7): Elf hat, Queen crown, Yeti 1.6x shaggy with a team
// scarf, gift box over a carrier, ice block over a frozen Elf, a puddle for a melted Queen, a snow cap on an idle player.
// named: its name goes in nameT/X/Y, for draw() to place; flash: your hit just landed on them, so the team colour turns
// white; look: carryLook's, for the gift box. Up on the roof (layer 1), a fainter shadow falls further below. Returns
// the top of what it drew.
function person(g, x, y, k, e, named, flash = false, look = null) {
  const team = flash ? '#fff' : TEAMS[e.team & 3].color, r = size(e) * k, lw = Math.max(1.5, k * 0.6);
  g.fillStyle = e.roof ? 'rgba(0,0,0,0.09)' : 'rgba(0,0,0,0.15)';
  g.beginPath(); g.ellipse(x, y + r * (e.roof ? 1.7 : 0.8), r * (e.roof ? 1.2 : 1), r * 0.45, 0, 0, 7); g.fill();
  let top = y - r; // top of the look so far: headgear, then the gift box and the name go above it
  g.lineWidth = lw;
  if (e.out && e.role === ROLE.QUEEN) { // melted
    const a = g.globalAlpha; // FADE when drawn over you
    g.globalAlpha = a * 0.6; g.fillStyle = team;
    g.beginPath(); g.ellipse(x, y + r * 0.5, r * 1.5, r * 0.5, 0, 0, 7); g.fill();
    g.globalAlpha = a; g.strokeStyle = '#fff'; g.stroke();
    top = crown(g, x, y, r * 0.55);
  } else {
    if (e.role === ROLE.YETI) {
      g.fillStyle = '#f3f7fa'; g.strokeStyle = '#6b8394';
      g.beginPath(); for (const [u, v] of SHAG) g.lineTo(x + u * r, y + v * r); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = team;
      g.fillRect(x - r * 0.75, y - r * 0.3, r * 1.5, r * 0.32); g.fillRect(x + r * 0.25, y - r * 0.3, r * 0.3, r * 0.8);
    } else {
      g.fillStyle = team; g.strokeStyle = '#fff';
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
    }
    if (e.role === ROLE.QUEEN) top = crown(g, x, top, r);
    else if (e.role !== ROLE.YETI) top = hat(g, x, top, r, team);
    if (e.snowman && (!crowd || e === meRef)) { // idle: a snow cap on the usual look (a full snowman was 2.6x tall and walled off the ring); in a crowd only yours
      g.fillStyle = '#fff'; g.strokeStyle = '#8fa6b5';
      g.beginPath(); g.ellipse(x, top, r * 0.75, r * 0.32, 0, 0, 7); g.fill(); g.stroke();
      top -= r * 0.32;
    }
    if (e.out) { // frozen
      g.fillStyle = 'rgba(170,215,240,0.6)'; g.strokeStyle = '#eaf7ff';
      g.fillRect(x - r * 1.2, top, r * 2.4, y + r - top); g.strokeRect(x - r * 1.2, top, r * 2.4, y + r - top);
    }
  }
  if (e.gift) { // white box, team ribbon; to a Queen her carriers' boxes are big, glowing in her colour, and enemies' dim
    const mine = look === 'mine', b = r * (mine ? 1.3 : 0.9), gx = x - b / 2, gy = top - b - r * 0.15, a = g.globalAlpha;
    if (mine) { g.globalAlpha = a * 0.45; g.fillStyle = team; g.beginPath(); g.arc(x, gy + b / 2, b, 0, 7); g.fill(); g.globalAlpha = a; }
    else if (look === 'dim') g.globalAlpha = a * 0.35;
    g.fillStyle = '#fff'; g.fillRect(gx, gy, b, b);
    g.fillStyle = team; g.fillRect(x - b * 0.12, gy, b * 0.24, b); g.fillRect(gx, gy + b * 0.38, b, b * 0.24);
    if (mine) { g.strokeStyle = team; g.lineWidth = 2 * lw; g.strokeRect(gx - lw, gy - lw, b + 2 * lw, b + 2 * lw); }
    g.strokeStyle = '#12202b'; g.lineWidth = 1.5; g.strokeRect(gx, gy, b, b);
    g.globalAlpha = a;
    top = gy;
  }
  if (named && e.name) { nameT.push(e.name); nameX.push(x); nameY.push(top - r * 0.3); }
  return top;
}

// Prey: a white ring. Threat: a heavier red ring. In a crowd only your nearest prey and threat keep the ring, the rest
// get a pip in the same colour (as an Elf every enemy Yeti is prey, as a Yeti most of the crowd is a threat). Each sits on a
// dark band and is drawn over everyone, so the matchup reads before the team colour, on any team or on snow (no team is
// white or this red). u: px scale.
function mark(g, x, y, r, m, u, pip) {
  const t = m === 'threat';
  g.beginPath();
  if (pip) { g.arc(x, y, Math.max(3, r * 0.28), 0, 7); g.fillStyle = t ? '#ff2a2a' : '#fff'; g.fill(); g.strokeStyle = '#12202b'; g.lineWidth = 1.5; g.stroke(); return; }
  g.arc(x, y, r + (t ? 5 : 4) * u, 0, 7);
  g.strokeStyle = '#12202b'; g.lineWidth = (t ? 9 : 7) * u; g.stroke();
  g.strokeStyle = t ? '#ff2a2a' : '#fff'; g.lineWidth = (t ? 5 : 3.5) * u; g.stroke();
}

// A label (centre x, baseline y, width w, lh tall above its baseline) moves by step until it is clear of every placed
// one {x, y, w, h}; it is then placed. Returns its y. Arrow labels, your label and ping labels share one list a frame.
export function placeLabel(placed, x, y, w, lh, step) {
  while (placed.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 && y - lh < p.y && p.y - p.h < y)) y += step;
  placed.push({ x, y, w, h: lh });
  return y;
}

// Arrow on a circle around the screen centre, pointing at (tx, ty) screen coordinates. lab: its label {text, k, w} from
// hud.js, measured again only when its text or size changes. goal: the one goal arrow (spec 14.9), 1.6x in white with a
// 3-px ink edge, pulsing 1.0-1.1 at 1 Hz, with a 16-px haloed label; any other arrow is 0.7x at alpha 0.55. placed: this
// frame's triangles and labels, so arrows pointing the same way stack their labels instead of overprinting, and no label
// covers a triangle placed before it.
function arrow(g, w, h, tx, ty, color, lab, placed, goal, time) {
  const cx = w / 2, cy = h / 2, dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy) || 1, u = Math.max(0.8, h / 1080); // font scale as in hud.js
  const rad = Math.min(w, h) * 0.42, x = cx + (dx / d) * rad, y = cy + (dy / d) * rad;
  const sc = goal ? 1.6 * (1.05 - 0.05 * Math.cos((time / 1000) * 2 * Math.PI)) : 0.7, px = Math.round((goal ? 16 : 13) * u);
  const box = 16 * (goal ? 1.76 : 0.7); // the triangle's half-size at the pulse's peak, so its label never moves with the pulse
  g.save();
  g.globalAlpha = goal ? 1 : 0.55;
  g.save(); g.translate(x, y); g.rotate(Math.atan2(dy, dx)); g.scale(sc, sc);
  g.fillStyle = goal ? '#fff' : color; g.strokeStyle = goal ? '#12202b' : '#fff'; g.lineWidth = (goal ? 3 : 2) / sc;
  g.beginPath(); g.moveTo(16, 0); g.lineTo(-10, -11); g.lineTo(-10, 11); g.closePath(); g.fill(); g.stroke();
  g.restore();
  g.font = `${goal ? 800 : 600} ${px}px system-ui, sans-serif`; g.textAlign = 'center';
  if (lab.k !== px) { lab.k = px; lab.w = g.measureText(lab.text).width; }
  const off = Math.max(30 * u, box + 2 * u) + (lab.w / 2) * Math.abs(dx / d) + 12 * u * Math.abs(dy / d); // inward past the triangle by half the label's width or height
  const lx = x - (dx / d) * off, step = (y > cy ? -17 : 17) * u; // stack toward the centre; clear by 15 so sub-pixel offsets cost no extra row
  placed.push({ x, y: y + box, w: 2 * box, h: 2 * box }); // the triangle
  const ly = placeLabel(placed, lx, y - (dy / d) * off + 4 * u, lab.w, (goal ? 21 : 16) * u, step); // its font and halo
  if (goal) { g.lineJoin = 'round'; g.lineWidth = 3 * u; g.strokeStyle = '#fff'; g.strokeText(lab.text, lx, ly); }
  g.fillStyle = '#12202b'; g.fillText(lab.text, lx, ly);
  g.restore();
}

// Team t's share of Santa's painted ring cells (share: cells by team), in whole percent; 0 with none painted.
export const ringPct = (share, t) => { const sum = share.reduce((a, b) => a + b, 0); return sum ? Math.round((100 * share[t]) / sum) : 0; };
// The lift-off label ("Santa lifts off m:ss", plus "(no sleigh this time)" when the lift loads none; built in hud.js, and
// measured again only when its text changes) and the 4-team paint share bar above the drop ring (X, Y, Rp in px), held on
// screen and below hud.js's team panel (16 + 144 units tall, 556 wide); at the top centre when the ring is off screen.
// team: yours, whose share shows right of the bar in your colour, or null.
function ringLabel(g, w, h, X, Y, Rp, fu, ring, team) {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), vis = Math.hypot(X - clamp(X, 0, w), Y - clamp(Y, 0, h)) < Rp, lab = ring.label;
  g.font = `700 ${Math.round(18 * fu)}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#12202b';
  if (lab.k !== fu) { lab.k = fu; lab.w = g.measureText(lab.text).width; }
  const lx = vis ? clamp(X, w * 0.25, w * 0.75) : w / 2;
  let ly = vis ? clamp(Y - Rp - 30 * fu, 40 * fu, h - 80 * fu) : 40 * fu;
  if (lx - Math.max(90 * fu, lab.w / 2) < 572 * fu) ly = Math.max(ly, 184 * fu); // the text or the bar would reach the panel
  g.fillText(lab.text, lx, ly);
  const bw = 180 * fu, bh = 10 * fu, bx = lx - bw / 2, by = ly + 8 * fu, sum = ring.share.reduce((a, b) => a + b, 0);
  g.fillStyle = '#fff'; g.fillRect(bx, by, bw, bh);
  let at = bx;
  ring.share.forEach((n, i) => { if (sum) { g.fillStyle = TEAMS[i].color; g.fillRect(at, by, (n / sum) * bw, bh); at += (n / sum) * bw; } });
  g.strokeStyle = '#12202b'; g.lineWidth = 1.5; g.strokeRect(bx, by, bw, bh);
  if (team == null) return;
  const pct = `${ringPct(ring.share, team & 3)}%`;
  g.font = `800 ${Math.round(14 * fu)}px system-ui, sans-serif`; g.textAlign = 'left'; g.lineJoin = 'round';
  g.lineWidth = 3 * fu; g.strokeStyle = '#fff'; g.strokeText(pct, bx + bw + 6 * fu, by + bh);
  g.fillStyle = TEAMS[team & 3].color; g.fillText(pct, bx + bw + 6 * fu, by + bh);
}

// The label on Santa's next ring when it is on screen: a repeat rooftop is the one the current ring is on.
export const nextLabel = (drop, next) => (sameRoof(drop, next) ? 'Santa lands here again' : "Santa's next rooftop");

// s: {w, h, cam: [x, y], self (with role, out), ents, drop: {x, y, r} | null, next: {x, y, r} | null, time (ms),
//     ring: {share: [4], label: {text}} | null, pass: {x, y, suits, refill ('m:ss' to its next refill), from (null: no lane), to} | null,
//     queen: {x, y} | null, overlays: [fn(g, view)], top: [] to collect fn(g, S) drawn over the scaled-up picture (optional),
//     lift: ms to Santa's next jump (optional; the sleigh lifts off in the last 2 s), makeCanvas: () => a canvas (optional; the snow tile),
//     goal: 'ring' | 'next' | 'queen' | null, labels: {ring, next, pass, queen} (arrow labels {text, k, w} or null)}
export function draw(g, s) {
  const { w, h } = s, k = PX_PER_UNIT * (h / 1080), [cx, cy] = s.cam, fu = Math.max(0.8, h / 1080); // fu: font scale as in hud.js
  meRef = s.self;
  const sx = (x) => w / 2 + (x - cx) * k, sy = (y) => h / 2 + (y - cy) * k;
  const z = Math.max(1, Math.round(k / 0.8)); // px per art pixel: 1 in the pixel buffer (about 0.8 px per unit)
  g.fillStyle = '#58626b'; g.fillRect(0, 0, w, h); // beyond the world edge
  const x0 = sx(0), y0 = sy(0), x1 = sx(SIZE), y1 = sy(SIZE);
  const gx0 = Math.max(0, x0), gy0 = Math.max(0, y0), gx1 = Math.min(w, x1), gy1 = Math.min(h, y1);
  if (s.makeCanvas && (tile ??= snowTile(s.makeCanvas)) && patFor !== g) { pat = g.createPattern(tile, 'repeat'); patFor = g; }
  if (pat && patFor === g) { // the snow tile pinned to the world, so the ground moves with it
    const ox = Math.round(x0), oy = Math.round(y0);
    g.save(); g.translate(ox, oy); g.scale(z, z); g.fillStyle = pat;
    g.fillRect((gx0 - ox) / z, (gy0 - oy) / z, (gx1 - gx0) / z, (gy1 - gy0) / z); g.restore();
  } else { g.fillStyle = SNOW[0]; g.fillRect(gx0, gy0, gx1 - gx0, gy1 - gy0); }
  rooftops(g, sx, sy, k, true, s.time, z);
  if (s.paint) { // only the visible part of the 400 x 400 canvas (a 32000 px destination is slow to clip), cells as hard blocks
    const u = 25 * k, c0 = Math.max(0, Math.floor((-x0) / u)), r0 = Math.max(0, Math.floor((-y0) / u));
    const c1 = Math.min(400, Math.ceil((w - x0) / u)), r1 = Math.min(400, Math.ceil((h - y0) / u));
    if (c1 > c0 && r1 > r0) { g.imageSmoothingEnabled = false; g.drawImage(s.paint, c0, r0, c1 - c0, r1 - r0, x0 + c0 * u, y0 + r0 * u, (c1 - c0) * u, (r1 - r0) * u); }
  }
  const vx0 = cx - w / 2 / k - MARGIN, vx1 = cx + w / 2 / k + MARGIN, vy0 = cy - h / 2 / k - MARGIN, vy1 = cy + h / 2 / k + MARGIN; // the view in units
  const props = propsIn(vx0 - 40, vy0, vx1 + 40, vy1 + 60); // a cabin's half width past the sides, a pine's height below
  for (const p of props) if (!TALL.has(p.kind)) drawProp(g, p, sx(p.x), sy(p.y), s.time, z); // drifts lie on the paint
  rooftops(g, sx, sy, k, false, s.time, z);

  let sleigh = null;
  if (s.drop) { // Santa's ring: chasing bulbs on an ink band over a faint ink wash, the bulbs' red and green read on every team's paint
    const X = sx(s.drop.x), Y = sy(s.drop.y), Rp = s.drop.r * k;
    g.fillStyle = 'rgba(18,32,43,0.06)'; g.beginPath(); g.arc(X, Y, Rp, 0, 7); g.fill();
    g.lineWidth = 4 * z; g.strokeStyle = '#12202b'; g.stroke();
    bulbs(g, X, Y, Rp, z, s.time, true);
    const [ux, uy] = sleighSpot(s.drop, s.self ? s.self.x : cx, s.self ? s.self.y : cy);
    sleigh = [sx(ux), sy(uy), sleighLift(s.lift)];
    if (!sleigh[2]) drawSleigh(g, sleigh[0], sleigh[1], s.time, 0, z); // parked under the crowd; lifting, it flies over it
  }
  if (s.next) bulbs(g, sx(s.next.x), sy(s.next.y), s.next.r * k, z, s.time, false);
  if (s.pass) { // the stampede lane from the old drop to the new one (none on a repeat rooftop), and the gate on its 50-unit zone
    const p = s.pass, X = sx(p.x), Y = sy(p.y), u = 6 * k;
    if (p.from) {
      g.save(); g.setLineDash([6 * z, 4 * z]); g.lineWidth = z; g.strokeStyle = 'rgba(123,79,201,0.55)';
      g.beginPath(); g.moveTo(sx(p.from.x), sy(p.from.y)); g.lineTo(sx(p.to.x), sy(p.to.y)); g.stroke(); g.restore();
    }
    g.fillStyle = 'rgba(123,79,201,0.12)'; g.strokeStyle = PASS_COLOR; g.lineWidth = z;
    g.beginPath(); g.arc(X, Y, RULES.pass * k, 0, 7); g.fill(); g.stroke();
    drawGate(g, X, Y + u, z);
    g.font = `700 ${Math.round(15 * fu)}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#4a2a8a';
    g.fillText(`Yeti Pass: ${p.suits} suit${p.suits === 1 ? '' : 's'}${p.suits === 0 ? ` · refills ${p.refill}` : ''}`, X, Y + 2 * u + 16 * fu);
  }

  // players on screen in depth order, you among them. In a crowd: fewer names (namedIds), and pips for all but your
  // nearest prey and threat. Heavy overlap folds into '+N' badges (fold), and a sprite in front of you that overlaps you
  // is drawn at FADE (its prey mark too, never a threat; a badge on you too), so the crowd can't hide you.
  const me = s.self;
  order.length = 0;
  for (const e of s.ents) if (e.x > vx0 && e.x < vx1 && e.y > vy0 && e.y < vy1) order.push(e);
  crowd = crowd ? order.length >= CALM : order.length > CROWD;
  if (me) { namedIds(me, order, 6, crowd, named); order.push(me); } else named.clear();
  order.sort(byY);
  if (kept.length < order.length) kept = new Uint8Array(order.length * 2);
  let mi = Infinity; // your place in depth order
  for (let i = 0; i < order.length; i++) { // the mark, then whether the sprite may fold
    const e = order[i], m = me && e !== me ? markFor(me, e, Math.hypot(e.x - me.x, e.y - me.y)) : null;
    if (e === me) mi = i;
    marks[i] = m;
    looks[i] = me && e !== me ? carryLook(me, e) : null;
    // threats never fold, but in a crowd a Yeti's threats are most Elves around: those fold all but the nearest (named);
    // nor do a Queen's own carriers
    kept[i] = e === me || (m === 'threat' && (!crowd || e.role === ROLE.YETI)) || e.role === ROLE.QUEEN || named.has(e.id) || looks[i] === 'mine' || s.time - e.flashAt < FLASH_MS ? 1 : 0;
  }
  const f = fold(order, kept, vx0, vy0, vx1, vy1);
  for (const p of props) { // tall props behind everyone, see-through over any player on screen so none can hide one
    if (!TALL.has(p.kind)) continue;
    const X = sx(p.x), Y = sy(p.y), { w: pw, h: ph } = propSize(p.kind), hw = (pw * z) / 2;
    const over = order.some((e) => { const ex = sx(e.x), ey = sy(e.y), r = size(e) * k; return ex + r > X - hw && ex - r < X + hw && ey + r > Y - ph * z && ey - 2 * r < Y; });
    if (over) g.globalAlpha = PROP_FADE;
    drawProp(g, p, X, Y, s.time, z);
    if (over) g.globalAlpha = 1;
  }
  let youTop = 0;
  nameT.length = nameX.length = nameY.length = 0;
  for (let i = 0; i < order.length; i++) {
    const e = order[i];
    if (f.hide[i]) continue;
    if (e === me) { // a white ring at your feet
      const X = sx(me.x), Y = sy(me.y), r = size(me) * k;
      g.beginPath(); g.ellipse(X, Y + r * 0.8, r * 1.6, r * 0.75, 0, 0, 7);
      g.strokeStyle = '#12202b'; g.lineWidth = 9 * fu; g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = 5 * fu; g.stroke();
      youTop = person(g, X, Y, k, me, false);
      continue;
    }
    const over = i > mi && overYou(e, me);
    if (over) g.globalAlpha = FADE;
    person(g, sx(e.x), sy(e.y), k, e, named.has(e.id), s.time - e.flashAt < FLASH_MS, looks[i]);
    if (over) g.globalAlpha = 1;
  }
  if (sleigh?.[2]) drawSleigh(g, sleigh[0], sleigh[1], s.time, sleigh[2], z);
  if (f.nb) { // ink pills, over the crowd and under the marks
    g.font = `700 ${Math.round(12 * fu)}px system-ui, sans-serif`; g.textAlign = 'center';
    for (let j = 0; j < f.nb; j++) {
      const X = sx(f.bx[j]), Y = sy(f.by[j]), t = (plus[f.bn[j]] ??= `+${f.bn[j]}`), bw = (7 * t.length + 6) * fu;
      const on = me && Math.abs(f.bx[j] - me.x) < 2 * size(me) && Math.abs(f.by[j] - me.y) < 2 * size(me); // on your body
      if (on) g.globalAlpha = FADE;
      g.fillStyle = '#12202b'; g.fillRect(X - bw / 2, Y - 8 * fu, bw, 16 * fu);
      g.fillStyle = '#fff'; g.fillText(t, X, Y + 4 * fu);
      if (on) g.globalAlpha = 1;
    }
  }
  for (let i = 0; i < order.length; i++) { // after everyone, so the crowd can't cover a mark
    const e = order[i], m = marks[i];
    if (!m || f.hide[i]) continue;
    const fade = m === 'prey' && i > mi && overYou(e, me);
    if (fade) g.globalAlpha = FADE;
    mark(g, sx(e.x), sy(e.y), size(e) * k, m, fu, crowd && e.id !== nearest.prey && e.id !== nearest.threat);
    if (fade) g.globalAlpha = 1;
  }
  // names over every sprite and mark, but none within NAME_GAP px of your label (your name under a YOU plate), which
  // goes on top of them all
  const fs = Math.round(Math.max(11, 4 * k));
  g.font = `${fs}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillStyle = INK;
  let you = null, yx = 0, ny = 0, yy = 0;
  if (me) {
    yx = sx(me.x); ny = youTop - size(me) * k * 0.3; yy = ny - fs - 8 * fu;
    const hw = Math.max(g.measureText(me.name || '').width, 52 * fu) / 2; // 52: the YOU plate
    you = { x0: yx - hw, y0: yy - 16 * fu, x1: yx + hw, y1: ny + 0.3 * fs };
  }
  for (let j = 0; j < nameT.length; j++) {
    const hw = g.measureText(nameT[j]).width / 2;
    if (!you || !nearBox(you, nameX[j] - hw, nameY[j] - fs, nameX[j] + hw, nameY[j] + 0.3 * fs, NAME_GAP * fu)) g.fillText(nameT[j], nameX[j], nameY[j]);
  }
  if (me) {
    if (me.name) { g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.lineWidth = 3 * fu; g.strokeText(me.name, yx, ny); g.fillText(me.name, yx, ny); }
    plateText(g, 'YOU', yx, yy, 15 * fu, fu);
  }

  // blizzard: fog from FOG_NEAR to FOG_FAR units around the player, drifting flakes inside it
  const fx = sx(s.self ? s.self.x : cx), fy = sy(s.self ? s.self.y : cy);
  const fog = g.createRadialGradient(fx, fy, FOG_NEAR * k, fx, fy, FOG_FAR * k);
  fog.addColorStop(0, 'rgba(236,243,248,0)'); fog.addColorStop(1, 'rgba(236,243,248,1)');
  g.fillStyle = fog; g.fillRect(0, 0, w, h);
  g.fillStyle = '#ffffff';
  const t = s.time / 1000;
  for (const f of flakes) { // whole art pixels: big flakes 2 x 2, the rest 1
    const a = ((f.a + t * 12 * f.s) * Math.PI) / 180, d = (f.d + ((t * 30 * f.s) % 40)) * k, fz = (f.s > 1 ? 2 : 1) * z;
    g.fillRect(Math.round(fx + Math.cos(a) * d), Math.round(fy + Math.sin(a) * d - ((t * 60 * f.s) % 30)), fz, fz);
  }

  // markers on top of the fog: Queen halos out to the fog's edge, arrows to what is off screen, the ring countdown
  // your label first in this frame's placed labels, so arrow and ping labels keep clear of it
  const placed = you ? [{ x: yx, y: you.y1, w: you.x1 - you.x0, h: you.y1 - you.y0 }] : [];
  const px = s.self ? s.self.x : cx, py = s.self ? s.self.y : cy, view = h / 2 / k, pulse = 0.5 + 0.5 * Math.sin(s.time / 160);
  for (const e of order) {
    if (e.role !== ROLE.QUEEN || e.out || Math.hypot(e.x - px, e.y - py) > FOG_FAR) continue;
    const X = sx(e.x), Y = sy(e.y);
    if (me && carryLook(me, e) === 'queen') { // carrying: your own Queen in a heavy ring of your colour on an ink band
      g.beginPath(); g.arc(X, Y, R * k * (2.6 + 0.3 * pulse), 0, 7);
      g.strokeStyle = INK; g.lineWidth = R * k * 0.6; g.stroke(); g.strokeStyle = TEAMS[e.team & 3].color; g.lineWidth = R * k * 0.35; g.stroke();
    }
    // gold halos are enemy Queens (the Yeti line says so); yours is in your colour
    g.strokeStyle = me && e.team === me.team ? TEAMS[e.team & 3].color : `rgba(255,200,40,${0.45 + 0.4 * pulse})`; g.lineWidth = Math.max(3, R * k * 0.35);
    g.beginPath(); g.arc(X, Y, R * k * (1.8 + 0.35 * pulse), 0, 7); g.stroke();
  }
  const lab = s.labels || {}, far = (p, r) => Math.hypot(p.x - px, p.y - py) > r; // arrow labels are in seconds, from hud.js
  // one arrow per place: a faint arrow whose target is within 300 units of the goal arrow's is left out
  const gp = s.goal === 'queen' ? s.queen : s.goal === 'next' ? s.next : s.goal === 'ring' ? s.drop : null;
  const shows = (p, kind) => s.goal === kind || !(gp && Math.hypot(p.x - gp.x, p.y - gp.y) <= 300);
  if (s.drop && lab.ring && far(s.drop, view) && shows(s.drop, 'ring')) arrow(g, w, h, sx(s.drop.x), sy(s.drop.y), '#12202b', lab.ring, placed, s.goal === 'ring', s.time);
  if (s.next) { // its arrow only when it is the goal
    if (!far(s.next, view)) { g.font = `600 ${Math.round(14 * fu)}px system-ui, sans-serif`; g.textAlign = 'center'; g.fillStyle = '#4b6070'; g.fillText(nextLabel(s.drop, s.next), sx(s.next.x), sy(s.next.y)); }
    else if (s.goal === 'next' && lab.next) arrow(g, w, h, sx(s.next.x), sy(s.next.y), '#7a8fa0', lab.next, placed, true, s.time);
  }
  // the gate fades into the fog from FOG_NEAR, well inside the screen's half height
  if (s.pass && lab.pass && far(s.pass, FOG_NEAR) && shows(s.pass, 'pass')) arrow(g, w, h, sx(s.pass.x), sy(s.pass.y), PASS_COLOR, lab.pass, placed, false, s.time);
  // her halo shows over the fog out to FOG_FAR, the arrow takes over past it
  if (s.queen && s.self && lab.queen && far(s.queen, FOG_FAR) && shows(s.queen, 'queen')) arrow(g, w, h, sx(s.queen.x), sy(s.queen.y), TEAMS[s.self.team & 3].color, lab.queen, placed, s.goal === 'queen', s.time);
  if (s.drop && s.ring?.label) { // with s.top it waits for the full-resolution pass (S: device px per buffer px), so its text stays readable
    const X = sx(s.drop.x), Y = sy(s.drop.y), Rp = s.drop.r * k;
    const lab = (G, S) => ringLabel(G, w * S, h * S, X * S, Y * S, Rp * S, Math.max(0.8, (h * S) / 1080), s.ring, s.self?.team);
    if (s.top) s.top.push(lab); else lab(g, 1);
  }
  for (const fn of s.overlays || []) fn(g, { w, h, k, sx, sy, cam: s.cam, next: s.next, placed, you });
}
