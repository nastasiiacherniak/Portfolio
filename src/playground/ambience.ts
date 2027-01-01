import type { Season } from "./Seasons";
import { audioOut } from "./sound";

// Soft nature sounds for each season, synthesised like the other sounds of the page (no audio files):
// wind in winter, a breeze with birds in spring, light rain in summer, a wind with rustling leaves in
// autumn. They belong to the page's sound switch and fall silent while the tab is hidden.

const FADE = 1.6; // s, when it starts, stops or changes with the season
const VOLUME = 0.4; // of all the nature sounds together, so they stay well behind the camera's own

type Scene = { gain: GainNode; stop: () => void };

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pools = new WeakMap<BaseAudioContext, { white: AudioBuffer; pink: AudioBuffer }>();

/** Eight seconds of white and pink noise, looped as the raw material of wind, rain and leaves. */
function noises(c: AudioContext) {
  let p = pools.get(c);
  if (p) return p;
  const n = c.sampleRate * 8;
  p = { white: c.createBuffer(1, n, c.sampleRate), pink: c.createBuffer(1, n, c.sampleRate) };
  const w = p.white.getChannelData(0), k = p.pink.getChannelData(0);
  let a = 0, b = 0, d = 0;
  for (let i = 0; i < n; i++) {
    const x = (w[i] = Math.random() * 2 - 1);
    a = 0.99765 * a + x * 0.099;
    b = 0.963 * b + x * 0.2965;
    d = 0.57 * d + x * 1.0526;
    k[i] = (a + b + d + x * 0.1848) * 0.2;
  }
  // The end runs into the start, so the loop has no click.
  const m = Math.round(c.sampleRate * 0.05);
  for (const s of [w, k]) for (let i = 0; i < m; i++) s[n - m + i] = s[n - m + i] * (1 - i / m) + s[i] * (i / m);
  pools.set(c, p);
  return p;
}

/** A steady layer of filtered noise whose level (and colour) slowly comes and goes. */
function bed(c: AudioContext, out: AudioNode, o: { pink?: boolean; type: BiquadFilterType; freq: number; q?: number; level: number; swell: number; rate: number; sweep?: number }) {
  const src = c.createBufferSource();
  src.buffer = noises(c)[o.pink ? "pink" : "white"];
  src.loop = true;
  const f = c.createBiquadFilter();
  f.type = o.type; f.frequency.value = o.freq; f.Q.value = o.q ?? 0.7;
  const g = c.createGain();
  g.gain.value = o.level;
  src.connect(f).connect(g).connect(out);
  // two slow waves that never line up, so it doesn't sound like a loop
  const waves = [o.rate, o.rate * 2.63].map((rate, i) => {
    const l = c.createOscillator();
    l.frequency.value = rate;
    const depth = c.createGain();
    depth.gain.value = o.level * o.swell * (i ? 0.35 : 0.65);
    l.connect(depth).connect(g.gain);
    if (o.sweep) {
      const s = c.createGain();
      s.gain.value = o.sweep * (i ? 0.35 : 0.65);
      l.connect(s).connect(f.frequency);
    }
    return l;
  });
  const at = c.currentTime;
  src.start(at, rand(0, 7));
  waves.forEach((l) => l.start(at));
  return () => { src.stop(); waves.forEach((l) => l.stop()); };
}

/** Somewhere between left and right. */
function spot(c: AudioContext, out: AudioNode) {
  if (!c.createStereoPanner) return out;
  const p = c.createStereoPanner();
  p.pan.value = rand(-0.7, 0.7);
  p.connect(out);
  return p;
}

/** One bird call: a few quick, bending whistles. */
function bird(c: AudioContext, out: AudioNode) {
  const to = spot(c, out), base = rand(2500, 4300), up = Math.random() < 0.5 ? 1.22 : 0.8, far = rand(0.35, 1);
  let t = c.currentTime + 0.05;
  for (let i = Math.round(rand(2, 6)); i > 0; i--) {
    const len = rand(0.06, 0.15), f = base * rand(0.94, 1.08), o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * up, t + len * 0.55);
    o.frequency.exponentialRampToValueAtTime(f * 1.02, t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.1 * far, t + len * 0.25);
    g.gain.exponentialRampToValueAtTime(0.0002, t + len);
    o.connect(g).connect(to);
    o.start(t);
    o.stop(t + len + 0.02);
    t += len + rand(0.03, 0.12);
  }
}

/** A short grain of noise: a drop on a leaf, or a dry leaf moving. */
function grain(c: AudioContext, out: AudioNode, at: number, freq: number, level: number, len: number) {
  const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noises(c).white;
  f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 1.6;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + len * 0.2);
  g.gain.exponentialRampToValueAtTime(0.0002, at + len);
  src.connect(f).connect(g).connect(out);
  src.start(at, rand(0, 7));
  src.stop(at + len + 0.02);
}
function rustle(c: AudioContext, out: AudioNode) {
  const to = spot(c, out), n = Math.round(rand(14, 34)), dur = rand(0.7, 1.7), t = c.currentTime + 0.05;
  for (let i = 0; i < n; i++) {
    const p = Math.random();
    grain(c, to, t + p * dur, rand(2600, 6200), 0.16 * Math.sin(Math.PI * p) * rand(0.3, 1), rand(0.02, 0.07));
  }
}
function drops(c: AudioContext, out: AudioNode) {
  const to = spot(c, out);
  for (let i = 0; i < 4; i++) grain(c, to, c.currentTime + 0.05 + rand(0, 0.5), rand(1400, 4200), rand(0.04, 0.13), rand(0.012, 0.035));
}

function start(season: Season): Scene | null {
  const a = audioOut();
  if (!a) return null;
  const { ctx: c, out } = a, gain = c.createGain(), stops: (() => void)[] = [];
  gain.gain.value = 0;
  gain.connect(out);
  const repeat = (fn: (c: AudioContext, out: AudioNode) => void, min: number, max: number, first = rand(300, 1200)) => {
    const tick = () => { if (!document.hidden) fn(c, gain); id = window.setTimeout(tick, rand(min, max)); };
    let id = window.setTimeout(tick, first);
    stops.push(() => window.clearTimeout(id));
  };
  if (season === "winter") {
    stops.push(bed(c, gain, { pink: true, type: "bandpass", freq: 430, q: 0.8, level: 0.38, swell: 0.55, rate: 0.07, sweep: 190 }));
    stops.push(bed(c, gain, { pink: true, type: "bandpass", freq: 1050, q: 7, level: 0.16, swell: 0.9, rate: 0.11, sweep: 260 }));
  } else if (season === "spring") {
    stops.push(bed(c, gain, { pink: true, type: "lowpass", freq: 620, level: 0.11, swell: 0.5, rate: 0.06 }));
    repeat(bird, 900, 3600, 500);
  } else if (season === "summer") {
    stops.push(bed(c, gain, { type: "bandpass", freq: 4200, q: 0.35, level: 0.055, swell: 0.3, rate: 0.05 }));
    stops.push(bed(c, gain, { pink: true, type: "lowpass", freq: 900, level: 0.12, swell: 0.25, rate: 0.08 }));
    repeat(drops, 260, 520);
  } else {
    stops.push(bed(c, gain, { pink: true, type: "bandpass", freq: 520, q: 0.6, level: 0.3, swell: 0.6, rate: 0.08, sweep: 150 }));
    repeat(rustle, 1300, 3800, 400);
  }
  gain.gain.setTargetAtTime(VOLUME, c.currentTime, FADE / 3);
  return {
    gain,
    stop: () => {
      gain.gain.cancelScheduledValues(c.currentTime);
      gain.gain.setTargetAtTime(0, c.currentTime, FADE / 4);
      window.setTimeout(() => { stops.forEach((f) => f()); gain.disconnect(); }, FADE * 1500);
    },
  };
}

let playing: { season: Season; scene: Scene } | null = null;

/** Plays the sounds of a season, fading over from the previous one; `null` fades them out. Call it after a press. */
export function playSeason(season: Season | null) {
  if (playing?.season === season) { audioOut(); return; } // wakes the sound up if the browser held it back
  playing?.scene.stop();
  playing = null;
  if (!season) return;
  const scene = start(season);
  if (scene) playing = { season, scene };
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!playing) return;
    const c = playing.scene.gain.context as AudioContext;
    void (document.hidden ? c.suspend() : c.resume());
  });
}
