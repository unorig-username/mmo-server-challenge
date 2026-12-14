// Synthesized sounds (WebAudio, no files). Every sound plays from a network frame, but WebKit starts or resumes a context
// only inside a gesture handler, so main.js calls unlock() on each click, pointer up and key press.
// Every voice goes through one master gain, which M (mute) sets to 0; muted, nothing is made at all.
let ac = null, master = null, muted = false;
const MASTER = 0.8, NOISE = {}; // NOISE: one buffer per length, made once
const noise = (len) => {
  if (NOISE[len]) return NOISE[len];
  const b = ac.createBuffer(1, Math.floor(ac.sampleRate * len), ac.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  return (NOISE[len] = b);
};
function burst(len, freq, gain, type, sweep) {
  const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noise(len); f.type = type; f.frequency.setValueAtTime(freq, ac.currentTime);
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, ac.currentTime + len);
  g.gain.value = gain;
  src.connect(f); f.connect(g); g.connect(master); src.start();
}
// An oscillator sweeping f0 to f1 over len s, starting `at` s from now, decaying from gain.
function tone(type, f0, f1, len, gain, at = 0) {
  const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + len);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + len);
}
// Makes the context (and the master gain) if there is none, and resumes it if it is not running (Safari also suspends
// it in a hidden tab).
export function unlock() {
  try {
    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = muted ? 0 : MASTER; master.connect(ac.destination); }
    if (ac.state !== 'running') ac.resume().catch(() => {});
  } catch { /* no audio is fine */ }
}
// False when muted or without audio; else unlock() first.
const wake = () => {
  if (muted) return false;
  unlock();
  return ac !== null;
};
// Sound on or off (on: true mutes); returns whether it is now muted.
export function mute(on = !muted) {
  muted = on;
  if (master) master.gain.value = on ? 0 : MASTER;
  return muted;
}
// Whether one more capped voice may start at t (s) and play len s: at most cap at once, in ends (their end times).
export const VOICES = 8;
export function voice(ends, t, len, cap = VOICES) {
  for (let i = ends.length - 1; i >= 0; i--) if (ends[i] <= t) ends.splice(i, 1);
  if (ends.length >= cap) return false;
  ends.push(t + len);
  return true;
}
// The crowd's throw sounds and jingles share VOICES (own ones always play), so a crowd cannot flood the audio graph.
const playing = [], LEN = { throw: 0.18, splat: 0.25, avalanche: 1.6, jingle: 0.3 };
const capped = (kind, own) => kind in LEN && !own && !voice(playing, ac.currentTime, LEN[kind]);
// The announcer's stings (hud.js), one per beat kind: chime notes [Hz, start s].
const STINGS = {
  topple: [[784, 0], [622.3, 0.12], [523.3, 0.24]], // G5 Eb5 C5: a Queen falls
  sleigh: [[1568, 0], [2093, 0.07], [1568, 0.14], [2093, 0.21]], // sleigh bells
  lead: [[659.3, 0], [987.8, 0.12]], // E5 B5
  match: [[784, 0], [784, 0.15], [1046.5, 0.3]], // G5 G5 C6
  final: [[880, 0], [659.3, 0.3], [880, 0.6], [659.3, 0.9]], // A5 E5 twice: the clock
  blizzard: [[1318.5, 0], [1174.7, 0.15], [987.8, 0.3], [1318.5, 0.6]], // E6 D6 B5 E6, over a gust
  win: [[523.3, 0], [659.3, 0.12], [784, 0.24], [1046.5, 0.36]], // C5 E5 G5 C6: a fanfare
};
export function sting(kind) {
  try {
    if (!wake()) return;
    for (const [f, at] of STINGS[kind]) tone('triangle', f, f, 0.45, 0.3, at);
    if (kind === 'blizzard') burst(2.5, 900, 0.35, 'bandpass', 250); // the gust: once a round, paced by the announcer like every sting
  } catch { /* no audio is fine */ }
}
// kind: 'throw' | 'splat' | 'avalanche' | 'ping', or a hit you caused: 'freeze' | 'wrap' | 'topple' (played at full volume); vol 0..1 (distance).
// own: your own throw's sound, never capped.
export function sound(kind, vol = 1, own = false) {
  try {
    if (!wake() || !(vol > 0.02) || capped(kind, own)) return;
    if (kind === 'throw') burst(0.18, 1800, 0.25 * vol, 'bandpass', 500);
    else if (kind === 'splat') burst(0.25, 700, 0.5 * vol, 'lowpass', 150);
    else if (kind === 'avalanche') { burst(1.6, 400, 0.9 * vol, 'lowpass', 60); burst(1.0, 120, 0.9 * vol, 'lowpass', 40); }
    else if (kind === 'freeze') { tone('triangle', 1800, 2400, 0.06, 0.5 * vol); burst(0.08, 4000, 0.5 * vol, 'highpass'); }
    else if (kind === 'wrap') { burst(0.12, 3000, 0.6 * vol, 'bandpass'); tone('sine', 1320, 1320, 0.3, 0.4 * vol); }
    else if (kind === 'ping') { tone('sine', 987.8, 987.8, 0.12, 0.35 * vol); tone('sine', 1318.5, 1318.5, 0.25, 0.35 * vol, 0.1); } // B5 E6
    else if (kind === 'topple') { tone('sine', 160, 50, 0.4, 0.8 * vol); [1046.5, 1318.5, 1568].forEach((f, i) => tone('sine', f, f, 0.6, 0.35 * vol, 0.4 + i * 0.07)); } // bells C6, E6, G6
  } catch { /* no audio is fine */ }
}
// A bell at hz and its octave: a delivery spirit's arrival, or a step of the hit ladder (juice.js); own: never capped.
export function jingle(hz, vol = 1, own = false) {
  try {
    if (!wake() || !(vol > 0.02) || capped('jingle', own)) return;
    tone('triangle', hz, hz, 0.3, 0.3 * vol); tone('sine', hz * 2, hz * 2, 0.2, 0.12 * vol, 0.03);
  } catch { /* no audio is fine */ }
}
