// features.js
// Turns live audio into musical qualities that modes can use.
//
//   const feat = new Features(audioContext, sourceNode);
//   every frame:  feat.update();   then read feat.f.volume, feat.f.pitch, ...
//
// Anything described as 0..1 can be plugged straight into a visual.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
const toDb = x => (x > 1e-9 ? 20 * Math.log10(x) : -180);
// move toward target; separate time constants (seconds) for going up and coming down
const follow = (cur, target, up, down, dt) =>
  cur + (target - cur) * (1 - Math.exp(-dt / (target > cur ? up : down)));
const median = a => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// lowest and highest notes on a standard guitar (E2 .. E6), as MIDI numbers
const MIDI_LOW = 40, MIDI_HIGH = 88;

/** Every value a mode can read, with its starting value (also used while stopped). */
export function initialFeatures() {
  return {
    // ── volume ──
    volume: 0,          // 0..1  how loud right now (jumps up instantly, eases down)
    volumeDb: -180,     // dBFS  raw loudness of the last ~5 ms
    peak: 0,            // 0..1  loudest sample in this frame
    clipping: false,    //       input is distorting, turn it down
    intensity: 0,       // 0..1  how hard you've been playing over the last few seconds
    playing: false,     //       above the noise gate

    // ── attack (the start of each note or strum) ──
    onset: false,       //       true only on the frame a new note/strum starts
    change: 0,          //       how much the sound just changed (avg dB rise per frequency)
    attack: 0,          // 0..1  1 on each new note, fades out over ~0.3 s
    attackStrength: 0,  // 0..1  how big the jump in loudness was at the last attack
    attackSharpness: 0, // 0..1  how much treble was in the attack (pick/nails high, thumb low)
    sinceOnset: Infinity, // seconds since the last attack
    decay: 1,           // 0..1  how far the last note has faded (0 = just hit, 1 = gone)

    // ── speed ──
    speed: 0,           // 0..1  notes per second, 8+/s = 1
    notesPerSec: 0,     //       raw notes/strums per second (last 2 s)
    tempo: 0,           // BPM   guessed from the gaps between attacks (0 = unknown)
    regularity: 0,      // 0..1  how steady the timing is (1 = metronome)

    // ── pitch (single notes; chords have low clarity) ──
    hasPitch: false,    //       a clear single note is sounding right now
    pitch: 0,           // 0..1  low E (E2) = 0 → E6 = 1
    pitchHz: 0,         // Hz
    midi: 0,            //       MIDI note number, with fractions (40 = low E)
    note: '',           //       e.g. 'A3'   (last detected note is kept)
    noteName: '',       //       e.g. 'A'
    octave: 0,
    pitchClass: -1,     // 0..11 C = 0, C# = 1 ... B = 11 (-1 = none yet)
    cents: 0,           // -50..50 how far off the exact note (bends, tuning)
    clarity: 0,         // 0..1  how clearly one note is heard
    vibrato: 0,         // 0..1  how much the pitch is wobbling

    // ── timbre (tone colour) ──
    brightness: 0,      // 0..1  dark/warm → bright/twangy (spectral centroid)
    centroidHz: 0,      // Hz    the "centre of mass" of the sound
    warmth: 0,          // 0..1  share of energy below 500 Hz
    noisiness: 0,       // 0..1  pure tone → noise/scrape (spectral flatness)
    low: 0,             // 0..1  share of energy below 250 Hz
    mid: 0,             // 0..1  share 250 Hz – 2 kHz
    high: 0,            // 0..1  share above 2 kHz

    // ── harmony ──
    chroma: new Float32Array(12), // 0..1 per note name C..B: which notes are ringing
    notesCount: 0,      //       how many different note names are ringing
    chord: '',          //       e.g. 'G', 'Am', 'E7' ('' = no clear chord)
    chordRoot: -1,      // 0..11 root of the chord (C = 0), -1 = none
    chordQuality: '',   //       'maj' 'min' '7' 'm7' 'maj7' 'sus2' 'sus4' ('' = none)
    chordNotes: [],     //       note numbers 0..11 in the chord, root first
    chordConfidence: 0, // 0..1
  };
}

// chord shapes (semitones above the root)
const CHORDS = [
  { suffix: '', notes: [0, 4, 7] },
  { suffix: 'm', notes: [0, 3, 7] },
  { suffix: '7', notes: [0, 4, 7, 10] },
  { suffix: 'm7', notes: [0, 3, 7, 10] },
  { suffix: 'maj7', notes: [0, 4, 7, 11] },
  { suffix: 'sus2', notes: [0, 2, 7] },
  { suffix: 'sus4', notes: [0, 5, 7] },
];

export class Features {
  /**
   * @param {AudioContext} ctx
   * @param {AudioNode} source  e.g. ctx.createMediaStreamSource(stream)
   */
  constructor(ctx, source) {
    this.sr = ctx.sampleRate;
    this.gateDb = -50;      // below this counts as silence
    this.sensitivity = 1;   // raise to catch softer attacks, lower if it double-triggers

    // fast analyser: level, attacks, pitch, timbre (2048 = ~43 ms, enough for low E)
    this.fast = ctx.createAnalyser();
    this.fast.fftSize = 2048;
    this.fast.smoothingTimeConstant = 0;
    // slow analyser: fine frequency detail for chords (8192 = ~170 ms)
    this.slow = ctx.createAnalyser();
    this.slow.fftSize = 8192;
    this.slow.smoothingTimeConstant = 0;
    source.connect(this.fast);
    source.connect(this.slow);

    this.time = new Float32Array(this.fast.fftSize);
    this.specDb = new Float32Array(this.fast.frequencyBinCount);
    this.prevMag = new Float32Array(this.fast.frequencyBinCount);
    this.prevDb = new Float32Array(this.fast.frequencyBinCount).fill(-90);
    this.slowDb = new Float32Array(this.slow.frequencyBinCount);
    this.nsdf = new Float32Array(this.fast.fftSize);
    this.chromaRaw = new Float32Array(12);

    this.f = initialFeatures();
    this.lastT = performance.now() / 1000;
    this.frame = 0;
    this.recentRms = [];    // [time, rms] for the last ~60 ms
    this.prevRatio = 1;
    this.chordCandidate = '';
    this.lastOnset = -Infinity;
    this.onsetPeakDb = -180;
    this.onsets = [];       // times of recent attacks
    this.centsHist = [];    // [time, cents] for vibrato
  }

  /** Call once per animation frame. Returns the features object. */
  update(nowMs = performance.now()) {
    const t = nowMs / 1000;
    const dt = Math.min(0.1, Math.max(0.001, t - this.lastT));
    this.lastT = t;
    this.frame++;
    const f = this.f, sr = this.sr;

    this.fast.getFloatTimeDomainData(this.time);
    this.fast.getFloatFrequencyData(this.specDb);

    // ── volume ──
    const buf = this.time, N = buf.length;
    const LEVEL_WIN = 256; // ~5 ms
    let sum = 0;
    for (let i = N - LEVEL_WIN; i < N; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / LEVEL_WIN);
    // peak over every sample that arrived since last frame, so nothing is missed
    const fresh = Math.min(N, Math.max(LEVEL_WIN, Math.round(dt * sr)));
    let pk = 0;
    for (let i = N - fresh; i < N; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; }

    f.volumeDb = toDb(rms);
    f.peak = pk;
    f.clipping = pk >= 0.99;
    f.playing = f.volumeDb > this.gateDb;
    const vol = clamp01((f.volumeDb + 60) / 54); // -60 dB → 0, -6 dB → 1
    f.volume = follow(f.volume, vol, 0.001, 0.25, dt);
    f.intensity = follow(f.intensity, vol, 1.5, 3, dt);

    // ── spectrum: flux (for attacks) + timbre ──
    const binHz = sr / this.fast.fftSize;
    let lflux = 0, lfluxN = 0;
    let flux = 0, hfFlux = 0, sumM = 0, sumFM = 0, sumLog = 0, nb = 0;
    let eTot = 0, eLow = 0, eMid = 0, eHigh = 0, eWarm = 0;
    for (let i = 1; i < this.specDb.length; i++) {
      const m = 10 ** (this.specDb[i] / 20), hz = i * binHz;
      // change in dB per bin (volume-independent); quiet bins are floored so noise doesn't count
      const dbNow = Math.max(this.specDb[i], -90);
      if (hz >= 60 && hz <= 8000) { const dd = dbNow - this.prevDb[i]; if (dd > 0) lflux += dd; lfluxN++; }
      this.prevDb[i] = dbNow;
      const d = m - this.prevMag[i];
      if (d > 0) { flux += d; if (hz > 2000) hfFlux += d; }
      this.prevMag[i] = m;
      if (hz < 60 || hz > 12000) continue;
      const e = m * m;
      eTot += e;
      if (hz < 250) eLow += e; else if (hz < 2000) eMid += e; else eHigh += e;
      if (hz < 500) eWarm += e;
      sumM += m; sumFM += m * hz; sumLog += Math.log(m + 1e-12); nb++;
    }
    if (f.playing && eTot > 0) {
      f.centroidHz = sumFM / sumM;
      const flat = Math.exp(sumLog / nb) / (sumM / nb);
      const k = (cur, x) => follow(cur, x, 0.03, 0.15, dt);
      f.brightness = k(f.brightness, clamp01(Math.log2(Math.max(f.centroidHz, 200) / 200) / 5)); // 200 Hz..6.4 kHz
      f.noisiness = k(f.noisiness, clamp01(flat * 4));
      f.warmth = k(f.warmth, eWarm / eTot);
      f.low = k(f.low, eLow / eTot);
      f.mid = k(f.mid, eMid / eTot);
      f.high = k(f.high, eHigh / eTot);
    }

    f.change = lfluxN ? lflux / lfluxN : 0; // average dB rise per frequency since last frame

    // ── attacks ──
    // compare against the loudest moment of the previous ~60 ms, so a note
    // only triggers while it's actually rising (not again while it rings)
    f.attack *= Math.exp(-dt / 0.15);
    while (this.recentRms.length && t - this.recentRms[0][0] > 0.06) this.recentRms.shift();
    let before = 1e-9;
    for (const [, r] of this.recentRms) if (r > before) before = r;
    this.recentRms.push([t, rms]);
    const ratio = rms / before;
    const s = this.sensitivity;
    // An attack shows up as either:
    //  - a big rise in dB across the whole spectrum (change), or
    //  - loudness nearly doubling vs the last 60 ms, or
    //  - a smaller spectral rise right after loudness went up (soft plucks: the
    //    level jumps first, the spectrum catches up one frame later)
    // Loudness alone can wobble ~1.5x when strings beat, so it needs a bigger jump.
    const changeHit = f.change > 2 / s;
    const jumpHit = ratio > 1 + 0.8 / s;
    const softHit = f.change > 1 / s && this.prevRatio > 1 + 0.4 / s;
    this.prevRatio = ratio;
    f.onset = false;
    if (f.playing && t - this.lastOnset > 0.07 && (changeHit || jumpHit || softHit)) {
      f.onset = true;
      f.attack = 1;
      f.attackStrength = clamp01(toDb(ratio) / 18);
      f.attackSharpness = flux > 0 ? clamp01((hfFlux / flux) * 1.5) : 0;
      this.lastOnset = t;
      this.onsetPeakDb = f.volumeDb;
      this.onsets.push(t);
    }
    f.sinceOnset = t - this.lastOnset;
    if (f.sinceOnset < 0.15) this.onsetPeakDb = Math.max(this.onsetPeakDb, f.volumeDb);
    f.decay = isFinite(f.sinceOnset) ? clamp01((this.onsetPeakDb - f.volumeDb) / 30) : 1;

    // ── speed ──
    while (this.onsets.length && t - this.onsets[0] > 4) this.onsets.shift();
    const recent = this.onsets.filter(x => t - x <= 2).length;
    f.notesPerSec = follow(f.notesPerSec, recent / 2, 0.1, 0.8, dt);
    f.speed = clamp01(f.notesPerSec / 8);
    if (this.onsets.length >= 4) {
      const gaps = [];
      for (let i = 1; i < this.onsets.length; i++) gaps.push(this.onsets[i] - this.onsets[i - 1]);
      // average the gaps near the median (ignores stray ones; averaging also smooths out
      // the ~17 ms frame-timing jitter that the median alone would keep)
      const med = median(gaps), near = gaps.filter(g => Math.abs(g - med) < med * 0.25);
      let bpm = 60 / (near.reduce((a, b) => a + b, 0) / near.length);
      while (bpm < 70) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      f.tempo = bpm;
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
      f.regularity = clamp01(1 - (sd / mean) * 2);
    } else if (f.sinceOnset > 3) {
      f.tempo = 0;
      f.regularity = 0;
    }

    // ── pitch (every other frame) ──
    if (this.frame % 2 === 0) {
      const { hz, clarity } = f.playing ? this.detectPitch() : { hz: 0, clarity: 0 };
      f.clarity = follow(f.clarity, clarity, 0.02, 0.1, dt * 2);
      f.hasPitch = hz > 0 && clarity > 0.85;
      if (f.hasPitch) {
        const midi = 69 + 12 * Math.log2(hz / 440), n = Math.round(midi);
        if (n !== Math.round(f.midi)) this.centsHist.length = 0; // new note: reset vibrato
        f.pitchHz = hz;
        f.midi = midi;
        f.pitchClass = ((n % 12) + 12) % 12;
        f.noteName = NOTE_NAMES[f.pitchClass];
        f.octave = Math.floor(n / 12) - 1;
        f.note = f.noteName + f.octave;
        f.cents = Math.round((midi - n) * 100);
        f.pitch = clamp01((midi - MIDI_LOW) / (MIDI_HIGH - MIDI_LOW));
        this.centsHist.push([t, f.cents]);
      }
      while (this.centsHist.length && t - this.centsHist[0][0] > 0.5) this.centsHist.shift();
      let vib = 0;
      if (this.centsHist.length > 4) {
        const c = this.centsHist.map(x => x[1]);
        const m = c.reduce((a, b) => a + b, 0) / c.length;
        vib = Math.sqrt(c.reduce((a, b) => a + (b - m) ** 2, 0) / c.length);
      }
      f.vibrato = follow(f.vibrato, clamp01(vib / 25), 0.05, 0.3, dt * 2);
    }

    // ── harmony (every third frame) ──
    if (this.frame % 3 === 0) this.updateHarmony(dt * 3);

    return f;
  }

  /** McLeod pitch method on the fast buffer. Returns { hz, clarity }. */
  detectPitch() {
    const x = this.time, N = x.length, sr = this.sr, nsdf = this.nsdf;
    const minTau = Math.floor(sr / 1400), maxTau = Math.min(N >> 1, Math.ceil(sr / 70));
    let m = 0;
    for (let i = 0; i < N; i++) m += 2 * x[i] * x[i];
    for (let tau = 0; tau <= maxTau; tau++) {
      if (tau > 0) m -= x[N - tau] * x[N - tau] + x[tau - 1] * x[tau - 1];
      let r = 0;
      for (let i = 0; i < N - tau; i++) r += x[i] * x[i + tau];
      nsdf[tau] = m > 0 ? (2 * r) / m : 0;
    }
    // collect the highest point of each positive lobe (after the first dip below zero)
    const peaks = [];
    let tau = 1;
    while (tau < maxTau && nsdf[tau] > 0) tau++;
    while (tau < maxTau) {
      while (tau < maxTau && nsdf[tau] <= 0) tau++;
      let best = -1, bestTau = 0;
      while (tau < maxTau && nsdf[tau] > 0) {
        if (nsdf[tau] > best) { best = nsdf[tau]; bestTau = tau; }
        tau++;
      }
      if (bestTau >= minTau) peaks.push(bestTau);
    }
    if (!peaks.length) return { hz: 0, clarity: 0 };
    const top = Math.max(...peaks.map(p => nsdf[p]));
    const pick = peaks.find(p => nsdf[p] >= top * 0.9);
    const a = nsdf[pick - 1], b = nsdf[pick], c = nsdf[pick + 1];
    const denom = a - 2 * b + c;
    const shift = denom ? (a - c) / (2 * denom) : 0;
    return { hz: sr / (pick + shift), clarity: clamp01(b) };
  }

  updateHarmony(dt) {
    const f = this.f, raw = this.chromaRaw;
    this.slow.getFloatFrequencyData(this.slowDb);
    raw.fill(0);
    if (f.playing) {
      const binHz = this.sr / this.slow.fftSize;
      const i0 = Math.ceil(75 / binHz), i1 = Math.floor(2500 / binHz);
      for (let i = i0; i <= i1; i++) {
        const mag = 10 ** (this.slowDb[i] / 20);
        const midi = 69 + 12 * Math.log2((i * binHz) / 440), n = Math.round(midi);
        const centred = 1 - 2 * Math.abs(midi - n); // favour bins right on a note
        raw[((n % 12) + 12) % 12] += mag * centred;
      }
      const mx = Math.max(...raw);
      if (mx > 0) for (let i = 0; i < 12; i++) raw[i] /= mx;
    }
    let count = 0, norm = 0;
    for (let i = 0; i < 12; i++) {
      f.chroma[i] = follow(f.chroma[i], raw[i], 0.05, 0.4, dt);
      if (f.chroma[i] > 0.5) count++;
      norm += f.chroma[i] ** 2;
    }
    f.notesCount = count;

    // best matching chord shape (cosine similarity)
    let best = 0, name = '', bestRoot = -1, bestCh = null;
    if (norm > 0 && count >= 2 && !(f.hasPitch && f.clarity > 0.92)) {
      norm = Math.sqrt(norm);
      for (let root = 0; root < 12; root++) {
        for (const ch of CHORDS) {
          let s = 0;
          for (const iv of ch.notes) s += f.chroma[(root + iv) % 12];
          // overtones make extra notes appear, so 4-note chords must clearly beat the triad
          const score = (s / (Math.sqrt(ch.notes.length) * norm)) * (ch.notes.length > 3 ? 0.94 : 1);
          if (score > best) { best = score; name = NOTE_NAMES[root] + ch.suffix; bestRoot = root; bestCh = ch; }
        }
      }
    }
    // a chord name has to win twice in a row (~0.1 s) before it's shown
    const stable = name === this.chordCandidate;
    this.chordCandidate = best > 0.75 ? name : '';
    if (best > 0.75 && stable) {
      f.chord = name; f.chordConfidence = best;
      f.chordRoot = bestRoot;
      f.chordQuality = bestCh.suffix === '' ? 'maj' : bestCh.suffix === 'm' ? 'min' : bestCh.suffix;
      f.chordNotes = bestCh.notes.map(iv => (bestRoot + iv) % 12);
    }
    else if (best <= 0.75) { f.chordConfidence = follow(f.chordConfidence, 0, 0.1, 0.3, dt); if (f.chordConfidence < 0.3) { f.chord = ''; f.chordRoot = -1; f.chordQuality = ''; f.chordNotes = []; } }
  }
}

/** How each value is shown in the menu: [key, kind]. */
export const FEATURE_GROUPS = [
  ['Volume', [['volume', 'bar'], ['intensity', 'bar'], ['volumeDb', 'db'], ['playing', 'bool']]],
  ['Attack', [['attack', 'bar'], ['change', 'num'], ['attackStrength', 'bar'], ['attackSharpness', 'bar'], ['decay', 'bar'], ['sinceOnset', 'sec']]],
  ['Speed', [['speed', 'bar'], ['notesPerSec', 'num'], ['tempo', 'bpm'], ['regularity', 'bar']]],
  ['Pitch', [['note', 'text'], ['pitch', 'bar'], ['pitchHz', 'hz'], ['cents', 'cents'], ['clarity', 'bar'], ['vibrato', 'bar']]],
  ['Timbre', [['brightness', 'bar'], ['warmth', 'bar'], ['noisiness', 'bar'], ['low', 'bar'], ['mid', 'bar'], ['high', 'bar']]],
  ['Harmony', [['chord', 'text'], ['chordQuality', 'text'], ['chordConfidence', 'bar'], ['notesCount', 'int'], ['chroma', 'chroma']]],
];
