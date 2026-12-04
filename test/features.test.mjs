import { makeSignals, truth, run, score } from './synth.mjs';
import { Features } from '../features.js';
const sigs = makeSignals();
const desc = { s1: 'single notes E2 A2 G3 E4', s2: 'G chord strummed at 120 bpm', s3: 'Am chord held', s4: 'fast notes 8/s', s5: 'soft thumb picking 3/s' };
// run: node test/features.test.mjs
let ms = 0;
for (const k in sigs) {
  const on = [], notes = new Set(), chords = new Set(); let last = {};
  const t0 = performance.now();
  run(Features, sigs[k], (f, t) => { if (f.onset) on.push(t); if (f.hasPitch) notes.add(f.note); if (f.chord) chords.add(f.chord); last = { ...f }; if (t > 1.5 && t < 1.52) last.mid = { nps: f.notesPerSec, bpm: f.tempo, reg: f.regularity }; });
  ms += performance.now() - t0;
  const sc = score(on, truth[k]);
  console.log(`${desc[k].padEnd(28)} attacks ${on.length}/${truth[k].length} (missed ${sc.miss}, extra ${sc.fp}, ~${sc.latMs}ms late)  notes: ${[...notes].join(' ') || '-'}  chords: ${[...chords].join(' ') || '-'}  end: nps=${last.notesPerSec.toFixed(1)} bpm=${Math.round(last.tempo)} steady=${last.regularity.toFixed(2)}`);
}
console.log('frames/sec of analysis on this CPU ≈', Math.round((4.2+4+2+3+3)*60 / (ms/1000)));
