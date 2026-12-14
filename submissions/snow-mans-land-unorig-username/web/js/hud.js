// HUD (spec 14.7): the team panel (Snow Day territory, stocking to the live target, Snowdown crowns, sleigh loads,
// MATCH POINT), the Snow Day clock, points and rank, frost points, the event ticker, the round board, the minimap,
// your role badge and the director line, pop-ups over your player, hit labels over your victims, and the top-centre slot
// (the truce banner, the join callout, the first-orders card), and the announcer's banners and stings for big moments.
// The pure parts are exported for tests.
// Rounds (game/rounds.rs): each starts where the last ended and runs at most 6,000 ticks; the first win ends it 200
// ticks later. The HUD learns the round's start and wipe tick from GAME_HELLO, then from each WIN.
import { TEAMS } from './ui.js';
import { TIER_NAMES } from './throws.js';
import { ROLE, beats, roleName, sameRoof, refillIn, PASS_REFILL_AT } from './roles.js';
import { ROOFTOPS } from './forecast.js';
import { plateText, popAlpha, ringPct, HOLD_MS, OUT_MS } from './render.js';

const TRUCE = 200, ROUND_CAP = 6000, NO_LOAD = 600, POP_MS = HOLD_MS + OUT_MS; // rules: the last 200 ticks of a round; a round with no win; no sleigh in a round's first 600 ticks
const JUMP = 1200, PICK = 200, FROZEN = 60, MELTED = 200, SPEED = 100; // rules (ticks): drop jumps, pickups, out timers; walking speed in units/s
const THINK = 10, HOLD = 60, ORDERS = 160, CALLOUT = 60, REVEAL = 200; // ticks: the what-now cadence, a director line's hold, the card, the callout, no truce map after joining
const SUIT_UP = 400; // ticks: a suit is worth the walk only if the round lasts this long after you reach the pass
const INK = '#12202b';
export const PATHS = ['Snowdown', 'Stuffed Stocking', 'Sleigh Ride', 'Snow Day']; // the win byte's and WIN event's path
const ROLES = [ROLE.ELF, ROLE.YETI, ROLE.QUEEN];

// The wipe tick from a WIN event's y (its low 16 bits) and the SCORES tick t: the nearest tick with those bits, so an
// instant win's wipe (ahead) and a Snow Day wipe (up to 39 ticks behind) both come back.
export const unwrapWipe = (t, y) => t + (((y - (t & 0xffff) + 0x8000) & 0xffff) - 0x8000);
// The round's clock from its wipe tick: ticks left, and the truce in the last 200.
export const clock = (tick, end) => ({ left: end - tick, truce: tick >= end - TRUCE });
// The server paints no footprints for a player who is out, nor in the truce.
export const leavesTracks = (out, tick, end) => !out && !clock(tick, end).truce;
// A round's winner: its win (the SCORES byte, or a WIN event), else Snow Day to the unique territory leader of its last SCORES.
export function winBanner(win, last) {
  if (win) return { team: win.team, path: win.path };
  const t = last?.territory, top = t ? Math.max(...t) : 0;
  return top > 0 && t.filter((v) => v === top).length === 1 ? { team: t.indexOf(top), path: 3 } : null; // none for 0-0-0-0 or a tie
}
// h: {end, s, win}, a Hud: the wipe tick, the latest SCORES (frozen in the truce) and WIN event {team, path, id}. In the
// truce, this round's result so far: an instant win's celebration, or Snow Day's frozen leader (no team on a tie), with the
// id of the player who sealed it when the WIN event agrees. null outside the truce: the result shows once (spec 14.9).
export function banner(tick, h) {
  if (!clock(tick, h.end).truce) return null;
  const w = winBanner(h.s?.win ?? h.win, h.s), ev = h.win;
  return { kind: 'truce', ...(w && ev?.id && ev.team === w.team && ev.path === w.path ? { ...w, id: ev.id } : w) };
}
// A banner's [big, small] lines; left: ticks to the wipe; who: the name of the player who sealed it, or ''.
export function bannerText(b, left, who) {
  const won = b.team === undefined ? '' : `${TEAMS[b.team].name} win by ${PATHS[b.path]}`;
  if (b.path < 3) return [`${won}!`, `${who ? `Sealed by ${who} · ` : ''}Fresh Snowfall in ${fmtClock(left)}`]; // the celebration
  if (won) return [`${won}!`, `Christmas Truce: scores are frozen. Fresh Snowfall in ${fmtClock(left)}.`]; // Snow Day's frozen leader
  return ['Christmas Truce', `Scores are frozen. Fresh Snowfall in ${fmtClock(left)}.`]; // a tie
}
// Teams one step from an instant win: a crown or a load short, or a stocking within 10% of the live target. None once the round is won.
export function matchPoint(s, targets) {
  if (!s || s.win) return [];
  return [0, 1, 2, 3].filter((t) => s.crowns[t] === targets.crowns - 1 || s.loads[t] === targets.loads - 1 || s.stocking[t] >= s.target * 0.9);
}
// Pop-ups from your own {role, gift, out} at two TICK_ENDs. The caller keeps the present across a throw, as main.js does.
// far: you lost a crown where the server hands a stray conscript's on (main.js); anywhere else a teammate's C took it.
// melted: a present you lost as an Elf melted (meltedBy), so it was not delivered.
export function selfPopups(p, c, far = false, melted = false) {
  if (!p) return [];
  if (c.out) return p.out ? [] : [c.role === ROLE.QUEEN ? 'Melted! 10s' : p.gift ? 'Frozen 3s · present dropped' : 'Frozen 3s'];
  if (p.out) return []; // thawing
  if (c.role === ROLE.YETI && p.role !== ROLE.YETI) return ["Suit up! You're a Yeti"];
  if (c.role === ROLE.QUEEN && p.role !== ROLE.QUEEN) return ["Crowned! You're the Queen"];
  if (c.role === ROLE.ELF && p.role === ROLE.YETI) return ['Wrapped! Back to Elf'];
  if (c.role === ROLE.ELF && p.role === ROLE.QUEEN) return [far ? "Crown passed on: stay near Santa's ring" : 'Crown passed to a teammate'];
  if (c.role === ROLE.ELF && p.role === ROLE.ELF && c.gift !== p.gift) return [c.gift ? '+1 present' : melted ? 'Present melted' : 'Delivered!'];
  return [];
}

// Your present melts 1200 ticks after the pickup; warn with 15 s (300 ticks) left, but not with the wipe (end) 200
// ticks or less away: nothing melts in the truce, and the wipe takes the present.
export const MELT_TICKS = 1200, MELT_WARN_TICKS = 900;
// The pickup tick of your own present: set on the TICK_END where an Elf's flags go from code 0 to 1, cleared when it is gone.
// A present still held MELT_TICKS after its pickup melted and was picked up again in that tick (in Santa's ring): the
// flags never showed the gap, so the pickup tick moves on by MELT_TICKS.
export const pickedAtNext = (p, c, tick, at) =>
  (c.role !== ROLE.ELF || !c.gift ? null : p && !p.gift ? tick : at != null && tick - at >= MELT_TICKS ? at + MELT_TICKS : at);
// A present picked up at `at` (pickedAt, still the pickup tick when it goes) that is gone at `tick` melted.
export const meltedBy = (at, tick) => at != null && tick - at >= MELT_TICKS;
export const meltWarnDue = (at, tick, end) => at != null && end - tick > TRUCE && tick - at >= MELT_WARN_TICKS && tick - at < MELT_TICKS;

export const fmtClock = (ticks) => { const s = Math.max(0, Math.ceil(ticks / 20)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// n: the round number, 0 for the warm-up, null until the first ROUND_BOARD names it.
export const clockLine = (n, left) => `${n === 0 ? 'Warm-up · ' : n ? `Round ${n} · ` : ''}${fmtClock(left)} left`;
const short = (i) => TEAMS[i & 3].name.replace(/^(Team|The) /, '');
const mid = (i) => TEAMS[i & 3].name.replace(/^The /, 'the '); // mid-sentence
// One SCORES event as a ticker line (kinds 5-10). names(id) -> player name or ''.
export function eventText(e, names) {
  const who = `${names(e.id) || 'Someone'} (${short(e.team)})`;
  if (e.kind === 7) return `Santa's sleigh loads up for ${mid(e.team)}!`;
  if (e.kind === 8) { const q = mid(e.team >> 4); return `${who} toppled ${q}${q.endsWith('s') ? "'" : "'s"} Queen!`; }
  if (e.kind === 10) return `BLIZZARD! Everyone made it snow: ${e.x} presents and topples`;
  if (e.kind === 9) { const n = e.id ? names(e.id) : ''; return `${TEAMS[e.team & 3].name} win by ${PATHS[e.x & 3]}${n ? `, thanks to ${n}` : ''}!`; }
  return `${who} triggered ${(TIER_NAMES[e.kind - 1] || 'a throw').toUpperCase()}!`;
}

// Hit labels over your victims (spec 14.9 hit-confirm): a pop from 1.4x to 1x in 180 ms, a hold (1.5 s for TOPPLED, so a
// topple is never missed), then a 20-px rise and fade over 900 ms.
const LABELS = 8, POP_IN = 180, POP_OUT = 900;
const LABEL = { freeze: ['FROZEN', 'FROZE', '#6cc4ff', 22, 0], wrap: ['WRAPPED', 'WRAPPED', null, 22, 0], topple: ['TOPPLED', 'TOPPLED', '#ffd23f', 32, 1500] }; // one hit, merged, colour (null: your team's), px, hold ms
// A label's opacity t ms after its pop starts: 0 once it has faded.
export const labelAlpha = (kind, t) => Math.max(0, 1 - Math.max(0, (t - POP_IN - LABEL[kind][4]) / POP_OUT));
const easeOutBack = (t) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
// One confirmed hit h {kind, merit, x, y} into labels: hits with the same key (your landing's tick) merge into one label
// and restart its pop; at most 8 live, the oldest dropped.
export function addLabel(labels, key, h, time) {
  const l = labels.find((q) => q.key === key);
  if (l) { l.n++; l.merit += h.merit; l.at = time; return labels; }
  labels.push({ key, kind: h.kind, n: 1, merit: h.merit, x: h.x, y: h.y, at: time });
  if (labels.length > LABELS) labels.shift();
  return labels;
}
export const labelText = (l) => `${l.n > 1 ? `${LABEL[l.kind][1]} x${l.n}` : LABEL[l.kind][0]} +${l.merit}`;

// Big throws (kinds 5, 6) reach the ticker only when they are yours or the thrower is in near (ids); SLEIGH, TOPPLE and WIN always.
export const tickerKeeps = (e, selfId, near) => e.kind >= 7 || e.id === selfId || near.has(e.id);

// ---- what now (spec 14.9): one goal, the director line, the first-orders card. st, your state at a tick:
// {tick, role, team, gift, out, outAt, pickedAt, lastPick (ticks), x, y, ring {x, y, r}, next, pass, queen ({x, y} or null),
//  suits, volunteer, stocking, target, crowns, crownsToWin (your team's), held (the director line shown, or null),
//  wipeIn (ticks to the wipe: the truce in the last 200), foeYeti (the nearest enemy Yeti in view {x, y, team}, or null),
//  crownsAll (every team's crowns), share (painted cells in Santa's ring by team), start and end (the round's, as Hud's)}
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const liftIn = (tick) => JUMP - (tick % JUMP); // ticks to the next drop jump
// Whether Santa's lift-off at jump tick j loads a sleigh: not in a truce, nor in a round's first 600 ticks (game/rounds.rs).
export const liftLoads = (j, start, end) => (j >= end ? j - end >= NO_LOAD : j < end - TRUCE && j - start >= NO_LOAD);
// Where to go: 'ring' (Santa's ring), 'next' (Santa's next rooftop) or 'queen' (your Queen). A next drop on the ring's
// rooftop is the same place, so the goal stays the ring.
export function goalFor(st) {
  if (st.gift && st.queen) return dist(st, st.queen) > 300 && st.tick % JUMP < 600 ? 'ring' : 'queen'; // after a jump she heads for the new ring
  return st.role === ROLE.ELF && !st.gift && st.next && dist(st, st.ring) / SPEED > liftIn(st.tick) / 20 && !sameRoof(st.ring, st.next) ? 'next' : 'ring';
}
const left = (at, n, tick) => Math.max(0, (at ?? tick) + n - tick);
// The lift-off rush: your team's share of Santa's painted ring against the best rival's, `left` ticks before he lifts
// off. You lead only on more cells: a tie loads no sleigh.
export function rushText(share, team, left) {
  const t = team & 3, rival = [0, 1, 2, 3].filter((i) => i !== t).reduce((a, i) => (share[i] > share[a] ? i : a)), mine = ringPct(share, t), theirs = ringPct(share, rival);
  return share[t] > share[rival] ? `Lift-off ${fmtClock(left)}: you lead Santa's ring ${mine}% to ${theirs}%, keep splatting`
    : `Lift-off ${fmtClock(left)}: splat Santa's ring! ${short(t)} ${mine}% vs ${short(rival)} ${theirs}%`;
}
// The carrier line's other use of a present, when the Yeti Pass is at most twice as far as her Queen (or the ring): too
// late (the round wipes within the walk plus 20 s), a suit, or when the empty pass refills.
function passOption(st) {
  const to = st.queen ?? st.ring;
  if (st.role !== ROLE.ELF || !st.pass || !to || dist(st, st.pass) > 2 * dist(st, to)) return '';
  const secs = Math.round(dist(st, st.pass) / SPEED);
  return st.wipeIn < secs * 20 + SUIT_UP ? ' · too late to suit up' : st.suits > 0 ? ` · or Yeti Pass ${secs} s (${st.suits} suit${st.suits === 1 ? '' : 's'})`
    : ` · Yeti Pass refills in ${fmtClock(refillIn(st.tick))}`;
}
const DIRECTOR = [ // in priority order; each gives its line, or null when it does not apply
  (st) => st.out && (st.role === ROLE.QUEEN ? `Melted: back in ${Math.ceil(left(st.outAt, MELTED, st.tick) / 20)} s` : `Frozen: thaw in ${(left(st.outAt, FROZEN, st.tick) / 20).toFixed(1)} s`),
  (st) => st.wipeIn <= TRUCE && `Truce: Fresh Snowfall in ${fmtClock(st.wipeIn)}`, // nothing scores in the truce
  (st) => st.gift && `Deliver: ${goalFor(st) === 'queen' ? `Queen ${Math.round(dist(st, st.queen) / SPEED)} s away` : "meet your Queen at Santa's ring"}` // as the arrow says
    + ` · melts ${fmtClock(left(st.pickedAt, MELT_TICKS, st.tick))}${passOption(st)}`,
  (st) => st.foeYeti && (st.role === ROLE.QUEEN ? `Enemy Yeti ${Math.round(dist(st, st.foeYeti) / SPEED)} s away: it topples you, keep moving`
    : st.role === ROLE.ELF && !st.gift ? `Splat that Yeti (white ring): +100${st.crownsAll?.[st.foeYeti.team] === st.crownsToWin - 1 ? ' · one topple from winning!' : ''}` : null),
  (st) => st.role === ROLE.ELF && !st.gift && st.share && st.ring && liftIn(st.tick) <= 200 && liftLoads(st.tick + liftIn(st.tick), st.start, st.end)
    && dist(st, st.ring) <= st.ring.r + 120 && rushText(st.share, st.team, liftIn(st.tick)), // the last 10 s before a lift-off that loads a sleigh
  (st) => st.role === ROLE.ELF && st.lastPick != null && st.tick - st.lastPick < PICK && `Next present in ${fmtClock(st.lastPick + PICK - st.tick)}${st.volunteer ? '' : ' · or press C to be Queen'}`,
  (st) => st.role === ROLE.ELF && !st.volunteer && st.ring && dist(st, st.ring) <= 400 && "Press C: be your team's Queen",
  (st) => st.role === ROLE.ELF && !st.gift && st.ring && dist(st, st[goalFor(st)] ?? st.ring) / SPEED > 20 && `Hold Space as you walk: your splats paint snow for ${mid(st.team)}`,
  (st) => (st.role === ROLE.QUEEN ? (st.volunteer ? `Walk into teammates carrying gift boxes: stocking ${st.stocking}/${st.target}` : "Stay near Santa's ring, or press C to keep the crown")
    : st.role === ROLE.YETI ? `Hunt enemy Queens (gold halos): ${st.crowns}/${st.crownsToWin} topples`
      : st.ring && goalFor(st) === 'next' ? "Head for Santa's next rooftop (big arrow)" : "Grab a present in Santa's ring"),
];
// The director line {cond (1-9), at, text}: the first condition that holds wins. A line holds at least 3 s against a less
// urgent one (a more urgent one shows at once), and keeps its object while its text is unchanged, so it is measured once.
export function director(st) {
  const h = st.held;
  for (let c = 1; c <= DIRECTOR.length; c++) {
    const text = DIRECTOR[c - 1](st);
    if (!text) continue;
    if (h && c > h.cond && st.tick - h.at < HOLD) return h;
    if (h && c === h.cond) return h.text === text ? h : { ...h, text, k: 0 };
    return { cond: c, at: st.tick, text, k: 0, w: 0 };
  }
}
const up = (r) => roleName(r).toUpperCase();
const UPS = { [ROLE.ELF]: 'ELVES', [ROLE.YETI]: 'YETIS', [ROLE.QUEEN]: 'QUEENS' };
export const badgeText = (r, team, out) =>
  `You: ${up(r)} (${short(team)}${out ? (r === ROLE.QUEEN ? ', melted' : ', frozen') : ''}), beats ${up(ROLES.find((x) => beats(r, x)))}, fears enemy ${UPS[ROLES.find((x) => beats(x, r))]}`;
const ORDERS_LINE = { [ROLE.ELF]: "Follow the big arrow to Santa's ring and grab a present", [ROLE.QUEEN]: "Santa crowned you Queen! Stay near Santa's ring to meet your carriers", [ROLE.YETI]: 'Hunt enemy Queens (gold halos)' };
// The first-orders card's two lines; next: the goal arrow points at Santa's next rooftop.
export const ordersText = (r, team, next = false) =>
  [`You're ${r === ROLE.ELF ? 'an' : 'a'} ${up(r)} on ${mid(team)}`, next ? "Follow the big arrow to Santa's next rooftop" : ORDERS_LINE[r]];
// The join callout when Santa's ring lifts off before you could reach it: secs to walk to the next ring (to Santa's ring
// when same, a bounce onto its rooftop), where he lands in `lift` ticks.
export const calloutText = (secs, lift, same) => (same ? `Santa lands on this rooftop again in ${fmtClock(lift)}: ${secs} s walk`
  : `Santa's next rooftop: ${secs} s walk, lands in ${fmtClock(lift)}. Follow the big arrow`);
// What C says instead of sending CROWN, or null to send it: a volunteer's crown, yours or another's, stays put, and
// the server ignores a player who is out. A conscript Queen's CROWN makes her a volunteer. Crowning takes your present,
// so a carrier's first C only warns; armed: a second C within 2 s of it, which sends.
export const crownRefusal = (role, volunteer, out, gift = false, armed = false) =>
  volunteer ? (role === ROLE.QUEEN ? "You're already the Queen" : 'Your crown is taken by a volunteer') : out ? 'Thaw out first'
    : gift && !armed ? 'C again to be Queen: you lose your present' : null;
// Whether a volunteer holds your team's crown: the SCORES bit (scVol, from SCORES tick scTick), or you, a Queen whose C
// went at tick crownAt, after that SCORES (the next one shows the bit up to 40 ticks later).
export const isVolunteer = (scVol, role, crownAt, scTick) => scVol || (role === ROLE.QUEEN && crownAt > scTick);
// The crown across a drop: the round start `start` when you drop as your team's volunteer Queen and not melted (an
// automatic C must not end a melt), else null. A restore presses C again only in that round: the wipe resets roles (14.8).
export const crownBackAt = (role, volunteer, out, start) => (role === ROLE.QUEEN && volunteer && !out ? start : null);
export const recrown = (back, start) => back !== null && back === start;
// Each TICK_END after the C a restore sent at tick crownAt: 'ok' once you are Queen, 'taken' when a SCORES newer than that
// C (bit scVol, tick scTick) shows a volunteer and you are not, else null (wait on). A throw showing keeps the last role
// (decodeFlags), so that TICK_END decides nothing; a SCORES from before the drop has the bit but is not news.
export const crownWaitDone = (role, throwing, scVol, scTick, crownAt) =>
  throwing ? null : role === ROLE.QUEEN ? 'ok' : scVol && scTick > crownAt ? 'taken' : null;
// The shared top-centre slot shows one item {kind, pri, end (tick)} at a time: the highest priority still live.
export function slotTop(items, tick) {
  let top = null;
  for (const q of items) if (q.end > tick && (!top || q.pri > top.pri)) top = q;
  return top;
}
// A label {text, k, w}: the old one while the text is the same, so it keeps its measured width w (at font size k).
const keep = (old, text) => (old?.text === text ? old : { text, k: 0, w: 0 });

// ---- the announcer: a banner and a sting for round-defining beats, worked out from SCORES and the round clock (0 wire
// bytes). Kinds, commonest first: of beats that fire together the rarest wins, and the rarest queued shows first. The round
// win's banner is the truce banner, so the win gets only its sting (Hud.think).
const BEATS = ['topple', 'sleigh', 'lead', 'match', 'blizzard', 'final'];
const SHOW = 50, STALE = 100, LEAD_GAP = 400, FINAL = 600, CAP = 3; // ticks: a banner's 2.5 s, the oldest beat still shown, a lead change's quiet time, the last 30 s; the queue's size
const rarity = (b) => BEATS.indexOf(b.kind);
export class Announcer {
  constructor() { this.reset(); }
  // WELCOME, a join or a rejoin: the next SCORES and clock reading only set state (the late-join baseline).
  reset() { this.primed = false; this.left = null; this.round(); }
  // A new round: no stocking leader nor match point yet, and nothing left to say.
  round() { this.lead = null; this.leadAt = -Infinity; this.seen = new Set(); this.clear(); }
  clear() { this.q = []; this.cur = null; }
  // Beats that fired together at `tick`: the rarest replaces any of its kind in the queue, which keeps its CAP rarest.
  push(beats, tick) {
    if (!beats.length) return;
    const b = beats.reduce((a, c) => (rarity(c) > rarity(a) ? c : a));
    this.q = this.q.filter((q) => q.kind !== b.kind);
    this.q.push({ ...b, t: tick });
    this.q.sort((x, y) => rarity(y) - rarity(x));
    this.q.length = Math.min(this.q.length, CAP);
  }
  // The banner starting at `tick`, else null: one every SHOW ticks at most, the rarest queued under STALE ticks old.
  next(tick) {
    if (this.cur && tick - this.cur.at < SHOW) return null;
    this.q = this.q.filter((q) => tick - q.t < STALE);
    const b = this.q.shift();
    return (this.cur = b ? { ...b, at: tick, k: 0, w: 0 } : null);
  }
}
const is = (t, one, many) => (TEAMS[t].name.startsWith('The ') ? many : one);
const say = (kind, t, big, small) => ({ kind, color: TEAMS[t].color, lines: [big, small] });
// The beats in SCORES m: topples, sleigh loads and the shared Blizzard, a team's first match point of the round, and a new stocking leader
// (not the round's first) on a quarter of the target, LEAD_GAP after the last. a: the Announcer, whose round state it keeps.
export function scoreBeats(a, m, targets, names) {
  const out = [], s = m.stocking, top = Math.max(...s), lead = top > 0 && s.indexOf(top) === s.lastIndexOf(top) ? s.indexOf(top) : null;
  for (const e of m.events) {
    if (e.kind === 8) out.push(say('topple', e.team & 3, 'QUEEN TOPPLED!', eventText(e, names)));
    if (e.kind === 7) out.push(say('sleigh', e.team & 3, 'SLEIGH LOADED!', eventText(e, names)));
    if (e.kind === 10) out.push({ kind: 'blizzard', color: INK, lines: ['BLIZZARD!', `Everyone made it snow: ${e.x} presents and topples from every team`] });
  }
  for (const t of matchPoint(m, targets)) {
    if (a.seen.has(t)) continue;
    a.seen.add(t);
    const n = m.target - s[t], [why, act] = m.crowns[t] === targets.crowns - 1 ? ['one topple', 'Elves, splat their Yeti! Queens, keep moving']
      : m.loads[t] === targets.loads - 1 ? ['one sleigh load', "out-paint them in Santa's ring before lift-off"] : [`${n} present${n === 1 ? '' : 's'}`, 'Queens, freeze their carriers'];
    out.push(say('match', t, 'MATCH POINT!', `${TEAMS[t].name} ${is(t, 'is', 'are')} ${why} from winning: ${act}`)); // and how to stop it
  }
  if (lead !== null && lead !== a.lead) {
    if (a.lead !== null && top * 4 >= m.target && m.tick - a.leadAt >= LEAD_GAP) {
      a.leadAt = m.tick;
      out.push(say('lead', lead, 'LEAD CHANGE!', `${TEAMS[lead].name} ${is(lead, 'takes', 'take')} the stocking lead, ${top}/${m.target}`));
    }
    a.lead = lead;
  }
  const first = !a.primed;
  a.primed = true;
  return first ? [] : out;
}

export class Hud {
  // names(id) -> player name or ''; sting(kind): plays the announcer's sting for a beat kind or 'win'.
  constructor(names, sting = () => {}) {
    this.names = names; this.sting = sting;
    this.pa = new Announcer();
    this.targets = { crowns: 3, loads: 3 };
    this.n = 0; this.start = 0; this.end = 600; // the round: its number (0 the warm-up, null until ROUND_BOARD names it), first tick, wipe tick
    this.s = null; this.win = null; // this round's latest SCORES and WIN event
    this.shown = [0, 0, 0, 0]; // animated territory values
    this.frost = 0; this.board = []; this.boardRound = null; this.ticker = []; this.pops = [];
    this.labels = []; this.bonus = 0; this.bonusTick = 0; // hit labels, and merit shown before a SCORES from its tick has it
    // what now, rebuilt every 10 ticks by think(): the goal, arrow labels, director line, badge, lift-off label, the top-centre
    // slot's items, and the first-orders card {at, end, join, wasIn, callout} from WELCOME or the last wipe
    this.thinkAt = -Infinity; this.goal = null; this.arrows = { ring: null, next: null, pass: null, queen: null };
    this.line = null; this.badge = null; this.lift = null; this.slot = []; this.orders = null; this.joinTick = -Infinity;
  }
  hello(m) {
    this.thinkAt = -Infinity; // it can move you to another team (a TEAM_PICK or RESUME reply): the card and badge follow at once
    if (m.roundOffset + m.roundLen <= this.start) return; // a late one from before the wipe (a TEAM_PICK reply)
    if (m.roundOffset !== this.start) this.n = m.roundOffset === 0 ? 0 : null; // only the warm-up starts at 0
    this.start = m.roundOffset; this.end = m.roundOffset + m.roundLen; this.targets = m.targets;
  }
  // Fresh Snowfall: the next round starts at `at`, at full length until a WIN says otherwise.
  next(at) {
    this.s = null; this.win = null;
    this.start = at; this.end = at + ROUND_CAP;
    if (this.n !== null) this.n++;
    this.pa.round();
    this.arm(at);
  }
  // The first-orders card for 8 s from tick `at`: WELCOME (join, which also checks Santa's ring is in reach) or a wipe. An
  // older wipe (a roll on stale defaults before GAME_HELLO) does not replace it. WELCOME also resets the announcer.
  arm(at, join = false) {
    if (join) this.pa.reset();
    if (this.orders && at <= this.orders.at) return;
    this.orders = { at, end: at + ORDERS, join, wasIn: null, callout: -1 };
    if (join) this.joinTick = at;
  }
  // Starts the next round once `tick` reaches the wipe; true when it did.
  roll(tick) {
    if (tick < this.end) return false;
    this.next(this.end);
    return true;
  }
  // selfId: your id; near: ids of the players within 150 units of you, for the ticker. True when the round changed.
  // A late SCORES from before the wipe is ignored: newer snapshots can pass a reliable gap and roll the round first.
  onScores(m, time, selfId, near) {
    if (m.tick < this.start) return false;
    if (m.tick >= this.bonusTick) this.bonus = 0; // its points now include the merit
    let fresh = this.roll(m.tick);
    for (const e of m.events) {
      if (e.kind === 9) { // an instant win's wipe is ahead; a Snow Day WIN comes on the wipe tick, for the round it ended
        const wipe = unwrapWipe(m.tick, e.y), w = { team: e.team & 3, path: e.x & 3, id: e.id };
        if (wipe > this.start) { this.win = w; this.end = wipe; } // a Snow Day WIN: its result showed in the truce
      }
      if (tickerKeeps(e, selfId, near)) this.ticker.push({ text: eventText(e, this.names), team: e.team & 3, at: time });
    }
    // backups for a wipe we missed: a WIN whose wipe has passed, or the win byte going from set to 0
    if (this.roll(m.tick)) fresh = true;
    else if (this.s?.win && !m.win) { this.next(m.tick); fresh = true; }
    const prev = this.s; // a rival's load zeroes a team that was one load from winning: say so
    this.s = m;
    if (prev?.loads && m.loads && m.events.some((e) => e.kind === 7)) {
      for (let t = 0; t < 4; t++) if (prev.loads[t] === 2 && m.loads[t] === 0) this.ticker.push({ text: `Streak broken! ${TEAMS[t].name} ${TEAMS[t].name.startsWith('The ') ? 'are' : 'is'} back to 0`, team: t, at: time });
    }
    this.ticker = this.ticker.slice(-6);
    this.pa.push(scoreBeats(this.pa, m, this.targets, this.names), m.tick);
    this.thinkAt = -Infinity; // the next TICK_END thinks again: the banner, director line and badge agree with the pips
    return fresh;
  }
  // ROUND_BOARD names the round; tick: the newest tick the frame can be from. A round past ours means we are at, or
  // missed, a wipe: true when the round changed.
  onBoard(m, tick) {
    this.board = m.rows; this.boardRound = m.round;
    const fresh = this.n !== null && m.round > this.n;
    if (fresh && !this.roll(tick)) this.next(tick);
    this.n = Math.max(this.n ?? m.round, m.round);
    return fresh;
  }
  onResult(m) { this.frost = m.balance; }
  popup(text, time) { this.pops.push({ text, at: time }); }
  // A hit your landing at server tick `tick` caused: its label, and its merit on the Points line at once.
  // A SCORES from that tick or later already has the merit: no bump then.
  hit(tick, h, time) {
    addLabel(this.labels, tick, h, time);
    if ((this.s?.tick ?? -1) < tick) { this.bonus += h.merit; this.bonusTick = tick; }
  }
  // One kind of item in the top-centre slot, or none (item falsy). An item whose lines are unchanged keeps its widths.
  put(kind, item) {
    const i = this.slot.findIndex((q) => q.kind === kind), old = this.slot[i];
    if (old && item && old.lines[0] === item.lines[0] && old.lines[1] === item.lines[1]) { old.end = item.end; return; }
    if (old) this.slot.splice(i, 1);
    if (item) this.slot.push({ kind, k: 0, w: 0, w1: 0, ...item });
  }
  // Your first delivery of a round, with no volunteer on your team: offer the crown for 6 s from tick t.
  offerCrown(t, team) {
    this.put('offer', { pri: 1, end: t + 120, lines: ["Be your team's Queen: press C", "Walk into carriers to fill the stocking. You're the one who wins it"], chip: TEAMS[team].color, keyC: true });
  }
  // What now, on a 10-tick cadence (never per frame): every string here is rebuilt at most twice a second and measured
  // again only when its text changes. st: as for goalFor and director, without held.
  think(st) {
    const t = st.tick;
    if (t < this.thinkAt) return;
    this.thinkAt = t + THINK;
    const a = this.arrows, secs = (p) => Math.round(dist(st, p) / SPEED), lift = liftIn(t);
    const same = !!st.ring && !!st.next && sameRoof(st.ring, st.next), late = !!st.ring && dist(st, st.ring) / SPEED > lift / 20; // a bounce; Santa lifts off first
    this.goal = st.ring ? goalFor(st) : null;
    a.ring = st.ring && keep(a.ring, `Santa's ring: ${secs(st.ring)} s${same && late ? ` (lands again ${fmtClock(lift)})` : ''}`);
    a.next = st.next && keep(a.next, `Santa's next rooftop: ${secs(st.next)} s (lands ${fmtClock(lift)})`);
    // the pass arrow only for a carrier who can still use a suit: suits left, or the mid refill lands before she would
    const walk = st.pass ? secs(st.pass) * 20 : 0;
    a.pass = st.pass && st.role === ROLE.ELF && st.gift && this.end - t >= walk + SUIT_UP && (st.suits > 0 || (t % JUMP < PASS_REFILL_AT && refillIn(t) <= walk))
      ? keep(a.pass, `Yeti Pass: ${secs(st.pass)} s`) : null;
    a.queen = st.role === ROLE.ELF && st.queen ? keep(a.queen, `Your Queen: ${secs(st.queen)} s`) : null; // a Queen's own SCORES position is up to 2 s old
    this.lift = keep(this.lift, `Santa lifts off ${fmtClock(lift)}${liftLoads(t + lift, this.start, this.end) ? '' : ' (no sleigh this time)'}`);
    this.line = director({ ...st, held: this.line, wipeIn: this.end - t, start: this.start, end: this.end });
    this.badge = keep(this.badge, badgeText(st.role, st.team, st.out));
    const b = banner(t, this);
    this.put('banner', b && { pri: 3, end: this.end, lines: bannerText(b, this.end - t, b.id ? this.names(b.id) : ''), color: b.team === undefined ? INK : TEAMS[b.team].color });
    // the announcer: in the truce only the win's sting, as it starts; else the last 30 s once, and the next banner, low
    // when the goal is above you (the arrow points up), so it never covers the goal arrow
    const pa = this.pa, was = pa.left, tgt = st[this.goal];
    pa.left = this.end - t;
    if (b) {
      if (was > TRUCE && b.team !== undefined) this.sting('win');
      pa.clear();
    } else {
      if (was > FINAL && pa.left <= FINAL) pa.push([{ kind: 'final', color: INK, lines: ['LAST 30 SECONDS!', 'Christmas Truce at 0:10: the most snow painted wins Snow Day'] }], t);
      const n = pa.next(t);
      if (n) { n.up = !!tgt && tgt.y < st.y; this.sting(n.kind); }
    }
    const o = this.orders;
    if (!o || !st.ring || !st.next) return;
    const inRing = dist(st, st.ring) <= st.ring.r;
    if (o.wasIn === null && o.join && late) o.callout = t + CALLOUT; // Santa's ring is out of reach at join
    if (inRing && o.wasIn === false) o.end = t; // cut short when you enter the ring
    o.wasIn = inRing;
    this.put('callout', t < o.callout && { pri: 2, end: o.callout, lines: [calloutText(secs(same ? st.ring : st.next), lift, same), ''] });
    this.put('card', t < o.end && { pri: 1, end: o.end, lines: ordersText(st.role, st.team, this.goal === 'next'), chip: TEAMS[st.team].color });
  }
  // overlay: g, view {w, h, k, sx, sy}, ctx2 {tick, time, paint (canvas), self, next, drop}
  draw(g, v, o) {
    const u = Math.max(0.8, v.h / 1080), tick = o.tick, c = clock(tick, this.end), s = this.s, me = o.self;
    const font = (px, w = 600) => { g.font = `${w} ${Math.round(px * u)}px system-ui, sans-serif`; };
    const text = (str, x, y, color = INK, align = 'left') => { g.fillStyle = color; g.textAlign = align; g.fillText(str, x, y); };
    const halo = (str, x, y, color, lw) => { g.lineJoin = 'round'; g.lineWidth = lw; g.strokeStyle = '#fff'; g.textAlign = 'center'; g.strokeText(str, x, y); text(str, x, y, color, 'center'); };
    const width = (l, str = l.text) => { if (l.k !== u) { l.k = u; l.w = g.measureText(str).width; } return l.w; }; // once per text and size
    const plate = (x, y, w, h) => { g.fillStyle = 'rgba(255,255,255,0.78)'; g.fillRect(x, y, w, h); };
    const pill = (str, x, y, color) => { font(11, 800); g.fillStyle = color; g.fillRect(x, y - 12 * u, g.measureText(str).width + 10 * u, 16 * u); text(str, x + 5 * u, y, '#fff'); };
    const keycap = (cx, cy) => { // a pulsing C key centred on (cx, cy)
      const p = 1 + 0.12 * (0.5 + 0.5 * Math.sin((o.time / 1000) * 2 * Math.PI)), cs = 18 * u * p;
      g.fillStyle = INK; g.fillRect(cx - cs / 2, cy - cs / 2, cs, cs);
      font(13 * p, 800); text('C', cx, cy + 4.5 * u * p, '#fff', 'center');
    };
    const pips = (n, of, x, y, color) => {
      for (let i = 0; i < of; i++) { g.beginPath(); g.arc(x + i * 12 * u, y, 4.5 * u, 0, 7); g.fillStyle = i < n ? color : '#fff'; g.fill(); g.strokeStyle = '#46606f'; g.lineWidth = 1; g.stroke(); }
    };
    const m = 16 * u, X = (n) => m + n * u;
    // team panel, top left: one row per team under the four ways to win, then the Snow Day clock
    const mp = matchPoint(s, this.targets);
    plate(m, m, 540 * u, 144 * u); // wide enough for the WON and MATCH POINT pills at 436
    font(10); [['Snow Day', 100], ['Stuffed Stocking', 155], ['Snowdown', 325], ['Sleigh (in a row)', 385]].forEach(([h, x]) => text(h, X(x), m + 14 * u, '#46606f'));
    TEAMS.forEach((t, i) => {
      const y = m + 24 * u + i * 22 * u, st = s?.stocking[i] || 0;
      this.shown[i] += ((s?.territory[i] || 0) - this.shown[i]) * 0.1;
      if (me && (me.team & 3) === i) { g.fillStyle = 'rgba(18,32,43,0.08)'; g.fillRect(X(4), y, 532 * u, 20 * u); } // your team
      font(13, 700); text(short(i), X(10), y + 15 * u, t.color);
      font(12); text(String(Math.round(this.shown[i])), X(100), y + 15 * u);
      g.fillStyle = '#fff'; g.fillRect(X(155), y + 5 * u, 100 * u, 10 * u);
      g.fillStyle = t.color; g.fillRect(X(155), y + 5 * u, Math.min(1, st / (s?.target || 1)) * 100 * u, 10 * u);
      g.strokeStyle = '#46606f'; g.lineWidth = 1; g.strokeRect(X(155), y + 5 * u, 100 * u, 10 * u);
      text(`${st}/${s?.target || '-'}`, X(262), y + 15 * u);
      pips(s?.crowns[i] || 0, this.targets.crowns, X(335), y + 10 * u, t.color);
      pips(s?.loads[i] || 0, this.targets.loads, X(390), y + 10 * u, t.color);
      if (s?.win?.team === i) pill('WON', X(436), y + 15 * u, t.color);
      else if (mp.includes(i)) pill('MATCH POINT', X(436), y + 15 * u, '#c81e1e');
    });
    font(16, 700); text(clockLine(this.n, c.left), X(10), m + 134 * u);
    // personal stats, top right
    const rx = v.w - m - 200 * u;
    plate(rx, m, 200 * u, 108 * u);
    font(15, 700); text(`Points ${(s?.points ?? 0) + this.bonus}`, rx + 10 * u, m + 24 * u);
    font(13); text(`Rank ${s?.rank || '-'}`, rx + 10 * u, m + 44 * u);
    text(`Frost points ${this.frost}`, rx + 10 * u, m + 62 * u, '#46606f');
    text(`${s ? s.players.reduce((a, b) => a + b, 0) : 0} players`, rx + 10 * u, m + 80 * u, '#46606f');
    // round board, under a header row while it is still last round's (a new round's board comes up to 200 ticks after the wipe)
    if (this.board.length) {
      const old = this.boardRound < this.n ? 1 : 0;
      plate(rx, m + 116 * u, 200 * u, (14 + (this.board.length + old) * 16) * u);
      if (old) { font(12, 700); text(`${this.boardRound ? `Round ${this.boardRound}` : 'Warm-up'} final`, rx + 10 * u, m + 134 * u, '#46606f'); }
      font(12);
      this.board.forEach((r, i) => text(`${i + 1}. ${r.name}  ${r.points}`, rx + 10 * u, m + 134 * u + (i + old) * 16 * u, TEAMS[r.team & 3].color));
    }
    // event ticker, bottom left
    this.ticker = this.ticker.filter((e) => o.time - e.at < 9000);
    font(14, 700);
    this.ticker.forEach((e, i) => text(e.text, m, v.h - m - (this.ticker.length - 1 - i) * 20 * u, TEAMS[e.team].color));
    // your role badge, bottom centre: your team and the triangle from where you stand, then the director line (what now),
    // with a pulsing C keycap on "Press C"
    const bl = this.badge, dl = this.line;
    if (me && bl && dl) {
      const chip = dl.text.startsWith('Press C') ? 26 * u : 0;
      font(14, 700); const w1 = width(bl); font(18, 800); const w2 = width(dl) + chip;
      const bw = Math.max(w1, w2) + 28 * u, by = v.h - m - 52 * u, x2 = v.w / 2 - w2 / 2;
      plate(v.w / 2 - bw / 2, by, bw, 52 * u);
      font(14, 700); text(bl.text, v.w / 2, by + 22 * u, INK, 'center');
      font(18, 800); text(dl.text, x2 + chip, by + 43 * u); // the director line is the big one
      if (chip) keycap(x2 + 9 * u, by + 38 * u);
    }
    // pop-ups on ink plates over your label (v.you from render.js), newest lowest, rising a little: 1.2 s at full
    // opacity, then a 0.4-s fade, so they read over any crowd
    this.pops = this.pops.filter((p) => o.time - p.at < POP_MS);
    if (me) {
      const x = v.sx(me.x), y0 = (v.you ? v.you.y0 : v.sy(me.y) - 30 * v.k) - 12 * u;
      this.pops.forEach((p, i) => {
        const t = o.time - p.at;
        g.globalAlpha = popAlpha(t);
        plateText(g, p.text, x, y0 - (this.pops.length - 1 - i) * 34 * u - 10 * u * (t / POP_MS), 20 * u, u);
      });
      g.globalAlpha = 1;
    }
    // minimap: the paint canvas, enlarged for the territory reveal in the Snow Day truce, where the map is the result (not
    // after an instant win, whose win byte is set, nor in your first 10 s)
    const big = c.truce && !s?.win && tick - this.joinTick >= REVEAL;
    const ms = big ? Math.min(v.w, v.h) * 0.6 : 150 * u, mx = big ? (v.w - ms) / 2 : v.w - m - ms, my = big ? (v.h - ms) / 2 : v.h - m - ms;
    g.fillStyle = '#eef4f8'; g.fillRect(mx, my, ms, ms);
    g.drawImage(o.paint, mx, my, ms, ms);
    g.strokeStyle = '#12202b'; g.lineWidth = 2; g.strokeRect(mx, my, ms, ms);
    g.strokeStyle = '#7f95a5'; g.lineWidth = 1; // the nine rooftops, outlined over the paint
    for (const r of ROOFTOPS) g.strokeRect(mx + (r.x / 10000) * ms, my + (r.y / 10000) * ms, Math.max(3 * u, (r.w / 10000) * ms), Math.max(3 * u, (r.w / 10000) * ms));
    const mark = (x, y, col, r) => { g.fillStyle = col; g.beginPath(); g.arc(mx + (x / 10000) * ms, my + (y / 10000) * ms, r * u, 0, 7); g.fill(); };
    if (o.next) mark(o.next.x, o.next.y, '#7a8fa0', 5);
    if (o.drop) { mark(o.drop.x, o.drop.y, INK, 6); mark(o.drop.x, o.drop.y, '#fff', 4); } // Santa's ring
    if (me) mark(me.x, me.y, '#12202b', 4);
    // hit labels over your victims (and over the minimap), haloed with strokeText (no shadowBlur)
    for (let i = this.labels.length - 1; i >= 0; i--) if (!labelAlpha(this.labels[i].kind, o.time - this.labels[i].at)) this.labels.splice(i, 1);
    for (const l of this.labels) {
      const t = o.time - l.at, a = labelAlpha(l.kind, t), [, , col, px] = LABEL[l.kind], str = labelText(l), sc = t < POP_IN ? 1.4 - 0.4 * easeOutBack(t / POP_IN) : 1;
      g.save(); g.translate(v.sx(l.x), v.sy(l.y) - 24 * v.k - 20 * u * (1 - a)); g.scale(sc, sc);
      font(px, 800); g.textAlign = 'center'; g.lineJoin = 'round'; g.globalAlpha = a;
      g.lineWidth = 5 * u; g.strokeStyle = '#12202b'; g.strokeText(str, 0, 0);
      g.fillStyle = col || TEAMS[(me?.team ?? 0) & 3].color; g.fillText(str, 0, 0);
      g.restore();
    }
    // the top-centre slot, one item at a time: the truce banner (a win's celebration up to the wipe, naming who sealed it,
    // or the frozen result in the Snow Day truce), else the join callout, else the first-orders card or the crown offer
    const top = slotTop(this.slot, tick);
    if (top?.kind === 'banner') {
      const [big, sub] = top.lines;
      font(40, 800); const fit = Math.min(1, (v.w * 0.94) / width(top, big)); // a narrow window
      if (fit < 1) font(40 * fit, 800);
      halo(big, v.w / 2, v.h * 0.16, top.color, 6 * u); // white halos, as the announcer's, so amber reads on pale snow
      if (sub) { font(18); halo(sub, v.w / 2, v.h * 0.16 + 32 * u, INK, 4 * u); }
    } else if (top) { // a white plate at (w/2, 0.30h): line 1 at 28 px with your team's chip (and the crown offer's C key), line 2 at 18 px
      const [l1, l2] = top.lines, chip = (top.chip ? 34 * u : 0) + (top.keyC ? 30 * u : 0);
      if (top.k !== u) { font(18); top.w1 = g.measureText(l2).width; }
      font(28, 800); const w1 = width(top, l1) + chip, pw = Math.max(w1, top.w1) + 48 * u, ph = (l2 ? 88 : 56) * u, py = v.h * 0.3 - ph / 2;
      g.fillStyle = '#fff'; g.fillRect(v.w / 2 - pw / 2, py, pw, ph);
      g.strokeStyle = INK; g.lineWidth = 2; g.strokeRect(v.w / 2 - pw / 2, py, pw, ph);
      if (top.chip) { g.fillStyle = top.chip; g.fillRect(v.w / 2 - w1 / 2, py + 16 * u, 24 * u, 24 * u); }
      text(l1, v.w / 2 - w1 / 2 + chip, py + 38 * u);
      if (top.keyC) keycap(v.w / 2 - w1 / 2 + chip - 18 * u, py + 28 * u);
      if (l2) { font(18); text(l2, v.w / 2, py + 72 * u, INK, 'center'); }
    }
    // the announcer's banner for 2.5 s, popping in and fading out: high (clear of the card at 0.30h), or low when the
    // goal arrow points up; none in the truce, whose banner is the win's
    const a = this.pa.cur, f = a && !c.truce ? (tick - a.at) / SHOW : 1;
    if (f >= 0 && f < 1) {
      const y = v.h * (a.up ? 0.72 : 0.16), pop = f < 0.08 ? 1.3 - 0.3 * easeOutBack(f / 0.08) : 1;
      font(40, 800); const sc = Math.min(1, (v.w * 0.94) / width(a, a.lines[0])) * pop;
      g.globalAlpha = Math.min(1, (1 - f) * 5); // the last 0.5 s fades
      g.save(); g.translate(v.w / 2, y); g.scale(sc, sc);
      g.textAlign = 'center'; g.lineJoin = 'round'; g.lineWidth = 6 * u; g.strokeStyle = '#fff'; g.strokeText(a.lines[0], 0, 0);
      g.fillStyle = a.color; g.fillText(a.lines[0], 0, 0);
      g.restore();
      font(18, 700); text(a.lines[1], v.w / 2, y + 32 * u, INK, 'center');
      g.globalAlpha = 1;
    }
  }
}
