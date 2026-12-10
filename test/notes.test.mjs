// Scores note detection (which of the 12 note names are ringing) on GuitarSet, where every
// note played is written down with its start and end time.
//   node test/notes.test.mjs [filter] [max takes]      filter: part of the file name (default Jazz)
//   KEY=chroma node ...   which feature to score (default chroma)
// Reports: how often it is right (precision = of the notes it shows, how many are really
// ringing; recall = of the notes really ringing, how many it shows) and how long a new note
// takes to show up.
import fs from 'fs';
import { run } from './synth.mjs';
import { readWav } from './chords.test.mjs';
import { Features } from '../features.js';

const dir = new URL('./recordings/guitarset/', import.meta.url).pathname;
if (!fs.existsSync(dir + 'audio')) { console.log(`No GuitarSet data in ${dir}. See the README for how to get it.`); process.exit(0); }
const filter = new RegExp(process.argv[2] || 'Jazz'), max = +process.argv[3] || Infinity;
const KEY = process.env.KEY || 'chroma', THR = +(process.env.THR || 0.35);
const opts = process.env.OPTS ? JSON.parse(process.env.OPTS) : null;   // try chord detector settings
const nopts = process.env.NOPTS ? JSON.parse(process.env.NOPTS) : null; // try note detector settings

if (nopts) run.noteOpts = nopts;
const files = fs.readdirSync(dir + 'audio').filter(f => filter.test(f)).sort().slice(0, max);
let tp = 0, fp = 0, fn = 0, audio = 0;
const lat = []; let missed = 0;
const t0 = performance.now();
for (const file of files) {
  const { sr, samples } = readWav(dir + 'audio/' + file);
  const jams = JSON.parse(fs.readFileSync(dir + 'annotation/' + file.replace('_mix.wav', '.jams')));
  const notes = jams.annotations.filter(a => a.namespace === 'note_midi').flatMap(a => a.data)
    .map(o => ({ from: o.time, to: o.time + o.duration, pc: ((Math.round(o.value) % 12) + 12) % 12 })).sort((a, b) => a.from - b.from);
  audio += samples.length / sr;
  // "new" notes: that note name was silent for the 0.3 s before. These are timed.
  const fresh = notes.filter((n, i) => !notes.some((m, j) => j !== i && m.pc === n.pc && m.from < n.from && m.to > n.from - 0.3)).map(n => ({ ...n, seen: null }));
  let lo = 0;
  run(Features, samples, (f, t) => {
    while (lo < notes.length && notes[lo].to < t - 1) lo++;
    const truth = new Uint8Array(12), tail = new Uint8Array(12);
    for (let i = lo; i < notes.length && notes[i].from <= t; i++) {
      if (notes[i].to > t) truth[notes[i].pc] = 1;
      else if (notes[i].to > t - 0.25) tail[notes[i].pc] = 1; // just ended: may still ring, don't count either way
    }
    const c = f[KEY];
    for (let pc = 0; pc < 12; pc++) {
      const on = c[pc] > THR;
      if (truth[pc]) { if (on) tp++; else fn++; } else if (on && !tail[pc]) fp++;
    }
    for (const n of fresh) if (n.seen === null && t >= n.from - 0.02 && t <= n.from + 0.6 && c[n.pc] > THR) n.seen = t - n.from;
  }, sr, opts);
  for (const n of fresh) if (n.to - n.from > 0.08) { if (n.seen === null) missed++; else lat.push(Math.max(0, n.seen)); }
}
lat.sort((a, b) => a - b);
const q = p => Math.round(1000 * lat[Math.floor(lat.length * p)]);
const within = ms => Math.round((100 * lat.filter(x => x <= ms / 1000).length) / (lat.length + missed));
const P = tp / (tp + fp), R = tp / (tp + fn);
console.log(`${process.env.NOPTS || ''} ${filter.source} ${KEY} > ${THR}: ${files.length} takes, ${Math.round(audio)} s, analysed in ${Math.round((performance.now() - t0) / 1000)} s`);
console.log(`  right: precision ${Math.round(100 * P)}%  recall ${Math.round(100 * R)}%  F1 ${Math.round((200 * P * R) / (P + R))}%`);
console.log(`  new note shows up after: ${q(0.5)} ms (median), ${q(0.9)} ms (9 in 10)   within 50 ms ${within(50)}%, 100 ms ${within(100)}%, 200 ms ${within(200)}%   never (0.6 s) ${Math.round((100 * missed) / (lat.length + missed))}%`);
