// Scores chord detection on GuitarSet: real acoustic guitar through a pickup, chords only,
// with the chords written down. 180 takes: bossa nova, jazz, funk, rock, singer-songwriter.
//   node test/guitarset.test.mjs [filter] [max takes]
//   filter: part of the file name, e.g. Jazz, BN, "Jazz|BN" (default), . for everything
// Get the data first (see README): test/recordings/guitarset/{audio,annotation}
// Check test/chords.test.mjs too after changing the detector.
import fs from 'fs';
import { run } from './synth.mjs';
import { readWav } from './chords.test.mjs';
import { Features } from '../features.js';
import { tensionOf, remember } from '../modes/harmony.js';

const dir = new URL('./recordings/guitarset/', import.meta.url).pathname;
const filter = new RegExp(process.argv[2] || 'Jazz|BN'), max = +process.argv[3] || Infinity;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#', Cb: 'B', Fb: 'E' };
const rootOf = s => NAMES.indexOf(FLATS[s] || s);
const MINOR = new Set(['min', 'm7', 'dim', 'm7b5', 'dim7', 'm6']);

// "D:9(*5)/1" → { root: 2, kind: '9' }   (kind = the label up to the first bracket or slash)
function parse(value) {
  const [r, rest = ''] = value.split(':');
  if (rootOf(r) < 0) return null;
  return { root: rootOf(r), kind: rest.split('/')[0].split('(')[0] || 'notes' };
}
// what we'd like the detector to say for a played chord, when it has a name for it
const WANT = { maj: 'maj', min: 'min', 7: '7', 9: '7', 11: '7', 13: '7', maj7: 'maj7', maj9: 'maj7', min7: 'm7', min9: 'm7', min11: 'm7', hdim7: 'm7b5', dim7: 'dim7', dim: 'dim', sus2: 'sus2', sus4: 'sus4', maj6: '6', min6: 'm6' };

// the notes in each played chord type, as semitones above the root
const TONES = { maj: [0, 4, 7], min: [0, 3, 7], 7: [0, 4, 7, 10], 9: [0, 2, 4, 7, 10], 11: [0, 2, 4, 5, 7, 10], 13: [0, 2, 4, 7, 9, 10], maj7: [0, 4, 7, 11], maj9: [0, 2, 4, 7, 11],
  min7: [0, 3, 7, 10], min9: [0, 2, 3, 7, 10], min11: [0, 2, 3, 5, 7, 10], hdim7: [0, 3, 6, 10], dim7: [0, 3, 6, 9], dim: [0, 3, 6], sus2: [0, 2, 7], sus4: [0, 5, 7], maj6: [0, 4, 7, 9], min6: [0, 3, 7, 9] };
const play = { frames: 0, root: 0, fits: 0, none: 0 };

function chordsOf(jams) {
  // two sets of labels: [0] the lead sheet the player was given, [1] what they actually played
  return jams.annotations.filter(a => a.namespace === 'chord')
    .map(a => a.data.map(o => ({ from: o.time, to: o.time + o.duration, ...parse(o.value) })).filter(o => o.root >= 0));
}

if (!fs.existsSync(dir + 'audio')) { console.log(`No GuitarSet data in ${dir}. See the README for how to get it.`); process.exit(0); }
const files = fs.readdirSync(dir + 'audio').filter(f => f.includes('_comp_')).filter(f => filter.test(f)).sort().slice(0, max);
const opts = process.env.OPTS ? JSON.parse(process.env.OPTS) : null; // try detector settings: OPTS='{"bassBonus":0.1}'
const RAW = !!process.env.RAW; // RAW=1 shows the tension score before it is scaled to 0..1
const tot = { frames: 0, none: 0, root: 0, family: 0 };
const byKind = {};   // lead-sheet chord type → { frames, root, family, tension }
const exact = {};    // played chord type → { frames, hit, tension, said: {} }
const t0 = performance.now(); let audio = 0;
for (const file of files) {
  const { sr, samples } = readWav(dir + 'audio/' + file);
  const [sheet, played] = chordsOf(JSON.parse(fs.readFileSync(dir + 'annotation/' + file.replace('_mix.wav', '.jams'))));
  audio += samples.length / sr;
  let si = 0, pi = 0;
  const mem = new Float32Array(12);
  run(Features, samples, (f, t) => {
    remember(mem, f.notes, 1 / 60);
    while (si < sheet.length - 1 && t >= sheet[si].to) si++;
    while (pi < played.length - 1 && t >= played[pi].to) pi++;
    const s = sheet[si];
    if (!s || t < s.from + 0.3 || t > s.to || !f.playing) return; // give it 0.3 s to hear a new chord
    const k = byKind[s.kind] ||= { frames: 0, root: 0, family: 0, tension: 0 };
    tot.frames++; k.frames++;
    k.tension += tensionOf(mem, RAW);
    if (!f.chord) tot.none++;
    const minor = s.kind === 'min' || s.kind === 'hdim7';
    if (f.chordRoot === s.root) { tot.root++; k.root++; if (MINOR.has(f.chordQuality) === minor) { tot.family++; k.family++; } }
    const p = played[pi];
    if (p && t >= p.from + 0.3 && t <= p.to && WANT[p.kind]) {
      const e = exact[p.kind] ||= { frames: 0, hit: 0, tension: 0, said: {} };
      // "fits" = every note of the chord it named is in the chord that was played (C6 named as Am7 fits; so does C for Cmaj7)
      play.frames++;
      if (!f.chord) play.none++;
      else {
        if (f.chordRoot === p.root) play.root++;
        const tones = new Set(TONES[p.kind].map(iv => (p.root + iv) % 12));
        if (f.chordNotes.every(n => tones.has(n))) play.fits++;
      }
      e.frames++; e.tension += tensionOf(mem, RAW);
      const said = f.chord ? (f.chordRoot === p.root ? '' : '?') + f.chordQuality : 'none';
      e.said[said] = (e.said[said] || 0) + 1;
      if (f.chordRoot === p.root && f.chordQuality === WANT[p.kind]) e.hit++;
    }
  }, sr, opts);
}
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '-').padStart(4);
console.log(`${files.length} takes, ${Math.round(audio)} s of audio, analysed in ${Math.round((performance.now() - t0) / 1000)} s`);
console.log(`against the lead sheet:  right root ${pct(tot.root, tot.frames)}   right root + major/minor ${pct(tot.family, tot.frames)}   no chord named ${pct(tot.none, tot.frames)}`);
for (const [kind, k] of Object.entries(byKind).sort((a, b) => b[1].frames - a[1].frames))
  console.log(`  ${kind.padEnd(6)} ${String(Math.round(k.frames / 60)).padStart(5)} s  root ${pct(k.root, k.frames)}  root + major/minor ${pct(k.family, k.frames)}  tension ${(k.tension / k.frames).toFixed(2)}`);
console.log(`against what was played:  right root ${pct(play.root, play.frames)}   named chord fits the played notes ${pct(play.fits, play.frames)}   no chord named ${pct(play.none, play.frames)}`);
console.log('against what was played (exact chord type; ? = wrong root):');
for (const [kind, e] of Object.entries(exact).sort((a, b) => b[1].frames - a[1].frames)) {
  const top = Object.entries(e.said).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, c]) => `${n} ${pct(c, e.frames).trim()}`).join(', ');
  console.log(`  ${kind.padEnd(6)} ${String(Math.round(e.frames / 60)).padStart(5)} s  as ${WANT[kind].padEnd(5)} ${pct(e.hit, e.frames)}  tension ${(e.tension / e.frames).toFixed(2)}   heard: ${top}`);
}
