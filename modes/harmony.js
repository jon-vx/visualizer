// Shared by the jazz ballad modes (ink, constellation): note colours, and a running read of
// the harmony that both modes draw from, so they react the same way to the same playing.
// Reads the separate notes that are sounding (f.notes), not chord names, so any voicing works.
import { settings, follow } from './shared.js';

// place of a note on the circle of fifths (C = 0, G = 1, D = 2 ...)
export const fifths = pc => (pc * 7) % 12;

// OKLCH → linear RGB: evenly bright colours all the way round the wheel
function oklch(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180, a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map(x => Math.max(0, x));
}
// Each note name has its own colour, in fifths order: notes of one key are neighbours on the
// colour wheel, "outside" notes sit opposite. C = amber. Linear RGB, 0..1.
export const NOTE_COLOUR = Array.from({ length: 12 }, (_, pc) => oklch(0.72, 0.17, 65 + fifths(pc) * 30));
// the same colours for CSS / 2D canvas: [r, g, b] 0..255
export const NOTE_RGB = NOTE_COLOUR.map(c => c.map(x => Math.round(255 * Math.min(1, x) ** (1 / 2.2))));

// How tense each interval sounds, by semitones apart (1 = semitone ... 6 = tritone).
// Measured on real guitar (test/guitarset.test.mjs): plain triads score under FLOOR,
// a diminished 7th about FLOOR + SPAN.
const INTERVAL_TENSION = [0, 0.25, 0.2, 0.1, 0.05, 0, 1];
const TENSION_FLOOR = 0.22, TENSION_SPAN = 0.2;
/** 0..1: how tense the sounding notes are. Triad ≈ 0, maj7 / m7 low, dominant 7 mid, diminished / altered high. */
export function tensionOf(notes, raw = false) {
  let sum = 0, mass = 0;
  for (let i = 0; i < 12; i++) {
    const a = notes[i];
    if (!(a > 0.15)) continue;
    mass += a;
    for (let j = i + 1; j < 12; j++) { const d = j - i; if (notes[j] > 0.15) sum += a * notes[j] * INTERVAL_TENSION[Math.min(d, 12 - d)]; }
  }
  const x = mass > 1.2 ? sum / mass : 0;
  return raw ? x : Math.max(0, Math.min(1, (x - TENSION_FLOOR) / TENSION_SPAN));
}

// Notes heard lately: a note stays in `mem` for a moment after it stops, so a chord played one
// note at a time still counts as a chord. Quiet notes count nearly as much as loud ones.
export function remember(mem, notes, dt, hold = 0.4) {
  const keep = Math.exp(-dt / hold);
  for (let pc = 0; pc < 12; pc++) mem[pc] = Math.max(notes[pc] > 0 ? Math.sqrt(notes[pc]) : 0, mem[pc] * keep);
}

// The running read. main.js calls harmony.step() once per frame; modes just read the values.
export const harmony = {
  level: 0,     // 0..1 loudness right now (instant up, eases down)
  mood: 0,      // 0..1 how hard you've been playing lately (slow)
  hit: 0,       // 0..1 jumps on every attack (bigger attack = higher), gone in ~0.2 s
  tension: 0,   // 0..1 how tense the sounding notes are (smoothed)
  release: 0,   // 0..1 jumps when tension resolves onto a calm chord, fades over a few seconds
  sigh: 0,      // the same moment, but gone in half a second (for a push, not a glow)
  note: new Float32Array(12),   // 0..1 per note name: how strongly it sounds now (instant up, eases down)
  age: new Float32Array(12).fill(99), // seconds since each note name last started
  strike: new Float32Array(12), // how hard it started (0..1)
  on: new Uint8Array(12),       // 1 only on the frame a note name starts
  pulse: new Float32Array(12),  // 0..1 jumps when the note starts AND when it is struck again while ringing, gone in ~0.2 s
  count: 0,                     // how many note names are sounding
  peak: 0, mem: new Float32Array(12),
  step(dt, f) {
    const S = settings.smooth;
    this.level = follow(this.level, f.volume, 0.005, 0.3 + 0.5 * S, dt);
    this.mood = follow(this.mood, f.intensity, 1, 3, dt);
    if (f.onset) this.hit = Math.max(this.hit, 0.35 + 0.65 * f.attackStrength);
    else this.hit *= Math.exp(-dt / 0.16);

    this.count = 0;
    for (let pc = 0; pc < 12; pc++) {
      const target = f.notes[pc] * f.volume;
      this.note[pc] = target > this.note[pc] ? target : follow(this.note[pc], target, 0.01, 0.2 + 0.5 * S, dt);
      this.age[pc] += dt;
      this.on[pc] = f.noteOn[pc];
      if (f.noteOn[pc]) { this.age[pc] = 0; this.strike[pc] = Math.max(0.3, Math.min(1, f.notes[pc] * (0.4 + 0.6 * Math.max(this.hit, f.volume)))); }
      if (f.noteOn[pc]) this.pulse[pc] = this.strike[pc];
      else if (f.onset && f.notes[pc] > 0) this.pulse[pc] = Math.max(this.pulse[pc], 0.7 * this.hit * Math.min(1, 0.4 + f.notes[pc]));
      else this.pulse[pc] *= Math.exp(-dt / 0.22);
      if (f.notes[pc] > 0) this.count++;
    }

    // tension of what's sounding, and the moment it lets go
    remember(this.mem, f.notes, dt);
    const chordal = f.playing;
    const raw = chordal ? tensionOf(this.mem) : 0;
    this.tension = follow(this.tension, raw, 0.15 + 0.3 * S, chordal ? 0.3 + 0.5 * S : 1.5 + 2 * S, dt);
    this.peak = Math.max(this.tension, this.peak * Math.exp(-dt / 3));
    if (chordal && this.peak - this.tension > 0.28 && raw < 0.3) { // resolved onto a calm chord
      const drop = this.peak - this.tension;
      this.sigh = Math.max(this.sigh, drop); this.release = Math.max(this.release, Math.min(1, drop * 1.6));
      this.peak = this.tension;
    }
    this.sigh *= Math.exp(-dt / 0.5);
    this.release *= Math.exp(-dt / 2.5);
  },
};
