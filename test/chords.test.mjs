// Scores chord detection on a real recording.
//   node test/chords.test.mjs [file.wav] [chord list...]
// The recording: each chord strummed a few times, then ~2 s of silence, in the order listed.
// Silences split it into segments; segment N is labelled with chord N.
import fs from 'fs';
import { run } from './synth.mjs';
import { Features } from '../features.js';

const DEFAULT_ORDER = ['Em7', 'A', 'Cmaj7', 'Bm7', 'G', 'D', 'C', 'Am', 'E', 'Em', 'Dsus2', 'E7'];
const file = process.argv[2] || new URL('./recordings/chords.wav', import.meta.url).pathname;
const order = process.argv.length > 3 ? process.argv.slice(3) : DEFAULT_ORDER;

export function readWav(path) {
  const b = fs.readFileSync(path);
  let p = 12, fmt = null, data = null;
  while (p < b.length - 8) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') { // size can be 0 if the recorder hasn't finished: then read to the end
      const rest = b.length - p - 8;
      data = b.subarray(p + 8, p + 8 + (size && size <= rest ? size : rest));
      break;
    }
    p += 8 + size + (size & 1);
  }
  if (!fmt || !data || fmt.bits !== 16) throw new Error('expected a 16-bit PCM wav');
  const n = Math.floor(data.length / 2 / fmt.ch), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < fmt.ch; c++) s += data.readInt16LE((i * fmt.ch + c) * 2);
    out[i] = s / fmt.ch / 32768;
  }
  return { sr: fmt.sr, samples: out };
}

// split on silences of at least minGap seconds
export function segments(x, sr, minGap = 0.3) {
  const win = Math.round(sr * 0.05), env = [];
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0; for (let j = i; j < i + win; j++) s += x[j] * x[j];
    env.push(10 * Math.log10(s / win + 1e-12));
  }
  const loud = Math.max(...env), thr = Math.max(loud - 35, -60);
  const segs = []; let start = -1, quiet = 0;
  env.forEach((d, k) => {
    if (d > thr) { if (start < 0) start = k; quiet = 0; }
    else if (start >= 0 && ++quiet * 0.05 >= minGap) { segs.push([start * 0.05, (k - quiet + 1) * 0.05]); start = -1; quiet = 0; }
  });
  if (start >= 0) segs.push([start * 0.05, env.length * 0.05]);
  return segs.filter(([a, b]) => b - a > 0.4);
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const root = c => NAMES.indexOf(c.match(/^[A-G]#?/)[0]);
const isMinor = c => /^[A-G]#?m(?!aj)/.test(c);
// "close": same root and same major/minor feel (Em7 ≈ Em, Cmaj7 ≈ C)
const close = (a, b) => a && b && root(a) === root(b) && isMinor(a) === isMinor(b);

export function evaluate(samples, sr, segs, labels, opts) {
  const segOf = t => segs.findIndex(([a, b]) => t >= a + 0.25 && t <= b);
  const hits = segs.map(() => ({ frames: 0, exact: 0, close: 0, said: {}, firstClose: null, flips: 0, famFlips: 0, last: '' })); // frames with no chord count as misses
  run(Features, samples, (f, t) => {
    // how long after a chord starts until it's named right (root + major/minor)
    // (timed from the first attack in the segment)
    const s = segs.findIndex(([a, b]) => t >= a - 0.05 && t <= b);
    if (s >= 0 && s < labels.length) {
      const h = hits[s];
      if (f.onset && h.firstOnset == null) h.firstOnset = t;
      if (h.firstOnset != null && h.firstClose === null && close(f.chord, labels[s])) h.firstClose = t - h.firstOnset;
    }
    const k = segOf(t);
    if (k < 0 || k >= labels.length) return;
    const h = hits[k], said = f.chord || '(none)';
    if (f.chord && h.last && f.chord !== h.last) h.flips++; // chord name changed while holding one chord
    if (f.chord && h.last && !close(f.chord, h.last)) h.famFlips++; // ...and its root or major/minor changed
    if (f.chord) h.last = f.chord;
    h.frames++; h.said[said] = (h.said[said] || 0) + 1;
    if (f.chord === labels[k]) h.exact++;
    if (close(f.chord, labels[k])) h.close++;
  }, sr, opts);
  return hits;
}

// Chord changes with no strum: each chord's ringing part (skipping its attack) joined straight
// onto the next one's, level-matched, with a short crossfade. Returns ms to follow each change.
export function legatoTest(samples, sr, segs, labels, opts) {
  const pieces = [], fade = Math.round(0.03 * sr);
  segs.slice(0, labels.length).forEach(([a, b]) => {
    const p = samples.slice(Math.round((a + 0.6) * sr), Math.round(Math.min(b, a + 2.6) * sr));
    let e = 0; for (const v of p) e += v * v;
    const g = 0.1 / Math.sqrt(e / p.length + 1e-12);
    pieces.push(p.map(v => v * g));
  });
  const len = pieces.reduce((n, p) => n + p.length - fade, fade), out = new Float32Array(len), starts = [];
  let pos = 0;
  pieces.forEach((p, k) => {
    starts.push(pos / sr);
    for (let i = 0; i < p.length; i++) {
      const w = k && i < fade ? i / fade : 1, w2 = k < pieces.length - 1 && i >= p.length - fade ? (p.length - i) / fade : 1;
      out[pos + i] += p[i] * w * w2;
    }
    pos += p.length - fade;
  });
  const follow = starts.map(() => null);
  let good = 0, n = 0;
  run(Features, out, (f, t) => {
    let k = starts.length - 1; while (k > 0 && t < starts[k]) k--;
    if (follow[k] === null && close(f.chord, labels[k])) follow[k] = t - starts[k];
    if (t - starts[k] > 0.8) { n++; if (close(f.chord, labels[k])) good++; } // settled part
  }, sr, opts);
  return { follow: follow.slice(1), settled: good / n }; // first chord has nothing before it
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!fs.existsSync(file)) {
    console.log(`No recording at ${file}.\nRecord yourself playing: ${order.join(', ')} (4 strums each, mute + pause between chords).`);
    process.exit(0);
  }
  const { sr, samples } = readWav(file);
  const segs = segments(samples, sr);
  console.log(`${file.split('/').pop()}: ${(samples.length / sr).toFixed(1)} s, ${segs.length} segments (expected ${order.length})`);
  const hits = evaluate(samples, sr, segs, order);
  let E = 0, C = 0, N = 0, F = 0, FF = 0; const lat = [];
  hits.slice(0, order.length).forEach((h, k) => {
    const top = Object.entries(h.said).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${c} ${Math.round(100 * n / h.frames)}%`).join(', ');
    console.log(`${(order[k] || '?').padEnd(6)} ${segs[k][0].toFixed(1).padStart(5)}s  exact ${String(Math.round(100 * h.exact / (h.frames || 1))).padStart(3)}%  close ${String(Math.round(100 * h.close / (h.frames || 1))).padStart(3)}%   heard: ${top || '-'}`);
    E += h.exact; C += h.close; N += h.frames;
    if (h.firstClose !== null) lat.push(h.firstClose);
    F += h.flips; FF += h.famFlips;
  });
  lat.sort((a, b) => a - b);
  console.log(`time to name a new chord: median ${(lat[lat.length >> 1] * 1000).toFixed(0)} ms, slowest ${(lat[lat.length - 1] * 1000).toFixed(0)} ms`);
  console.log(`flicker while holding a chord: ${(F / order.length).toFixed(1)} name changes per chord, ${(FF / order.length).toFixed(1)} root or major/minor changes per chord`);
  const lg = legatoTest(samples, sr, segs, order);
  const fl = lg.follow.filter(x => x !== null).sort((a, b) => a - b);
  console.log(`chord changes with no strum: median ${Math.round(fl[fl.length >> 1] * 1000)} ms to follow, slowest ${Math.round(fl[fl.length - 1] * 1000)} ms, ${lg.follow.length - fl.length} never followed, ${Math.round(lg.settled * 100)}% right once settled`);
  console.log(`overall: exact ${Math.round(100 * E / N)}%, close (right root + major/minor) ${Math.round(100 * C / N)}%`);
}
