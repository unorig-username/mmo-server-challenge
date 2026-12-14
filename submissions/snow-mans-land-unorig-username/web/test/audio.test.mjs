import { test } from 'node:test';
import assert from 'node:assert/strict';

// A WebAudio stand-in that counts the nodes made and where each connects.
const made = [];
const param = () => ({ value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} });
class FakeAC {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = { name: 'out' }; }
  node(kind) { const n = { kind, to: null, gain: param(), frequency: param(), connect(x) { n.to = x; }, start() {}, stop() {} }; made.push(n); return n; }
  createGain() { return this.node('gain'); }
  createOscillator() { return this.node('osc'); }
  createBiquadFilter() { return this.node('filter'); }
  createBufferSource() { return this.node('src'); }
  createBuffer(_, len) { return { getChannelData: () => new Float32Array(len) }; }
}
globalThis.window = { AudioContext: FakeAC };
const { sound, jingle, sting, mute, voice, VOICES } = await import('../js/audio.js');

test('voice: at most cap at once; a voice that ended frees its place', () => {
  const ends = [];
  for (let i = 0; i < 3; i++) assert.equal(voice(ends, 0, 0.2, 3), true);
  assert.equal(voice(ends, 0.1, 0.2, 3), false);
  assert.equal(voice(ends, 0.2, 0.2, 3), true, 'the first three ended at 0.2');
  assert.equal(ends.length, 1);
});

test('audio: every voice goes through one master gain; a crowd\'s throws are capped, yours are not; M mutes', () => {
  sound('throw', 1);
  const master = made[0];
  assert.equal(master.to.name, 'out', 'the master gain is the only node on the output');
  assert.ok(made.slice(1).every((n) => n.to && n.to.name !== 'out'));
  made.length = 0;
  for (let i = 0; i < 50; i++) sound('throw', 1);
  assert.equal(made.length, (VOICES - 1) * 3, 'a burst is 3 nodes: only VOICES throws at once');
  made.length = 0;
  sound('splat', 1, true); jingle(880, 1, true);
  assert.equal(made.length, 3 + 4, 'your own splat and jingle always play');
  made.length = 0;
  sound('freeze'); sting('lead');
  assert.ok(made.length > 0, 'hits and stings are never capped');
  made.length = 0;
  sting('blizzard');
  assert.equal(made.length, 4 * 2 + 3, 'the blizzard sting: 4 chimes and one gust');
  assert.equal(mute(), true);
  assert.equal(master.gain.value, 0);
  made.length = 0;
  sound('topple'); sting('win'); sting('blizzard'); jingle(880, 1, true); sound('throw', 1, true);
  assert.equal(made.length, 0, 'muted: no nodes at all');
  assert.equal(mute(), false);
  assert.ok(master.gain.value > 0);
});

test('unlock: a gesture makes the context and resumes a suspended one, muted or not', async () => {
  let resumes = 0;
  globalThis.window.AudioContext = class extends FakeAC { // WebKit: suspended until a gesture resumes it
    constructor() { super(); this.state = 'suspended'; }
    resume() { resumes++; this.state = 'running'; return Promise.resolve(); }
  };
  const a = await import('../js/audio.js?unlock'); // a fresh module: no context yet
  made.length = 0;
  a.mute(true); // M before any sound
  a.unlock();
  assert.equal(resumes, 1, 'made and resumed inside the gesture');
  assert.equal(made[0].gain.value, 0, 'muted: the master gain starts at 0');
  a.unlock();
  assert.equal(resumes, 1, 'running: nothing to do');
  a.mute(false);
  assert.ok(made[0].gain.value > 0);
});
