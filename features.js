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

// room mode cuts everything below this, twice over (the tests do the same to their audio)
export const ROOM_HIGHPASS_HZ = 70;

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
    boost: 0,           // dB    added to a quiet input (a laptop mic) to bring it up to normal level
    noiseDb: -180,      // dBFS  the room's background noise as it comes in (-180 = none heard)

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
    spectrum: null,     // dB    fast spectrum, read-only, refreshed in place (null while stopped)
    binHz: 0,           // Hz    spacing of the spectrum bins

    // ── harmony ──
    chroma: new Float32Array(12), // 0..1 per note name C..B: which notes are ringing
    notesCount: 0,      //       how many different note names are ringing
    chord: '',          //       e.g. 'G', 'Am', 'E7' ('' = no clear chord)
    chordRoot: -1,      // 0..11 root of the chord (C = 0), -1 = none
    chordQuality: '',   //       'maj' 'min' '7' 'm7' 'maj7' 'sus2' 'sus4' 'dim' 'm7b5' 'dim7' '6' 'm6' ('' = none)
    chordNotes: [],     //       note numbers 0..11 in the chord, root first
    bass: 0,            //       lowest strong note right now (MIDI, 0 = none)
    chordConfidence: 0, // 0..1

    // ── notes (which note names are really sounding; quick and strict: for drawing) ──
    notes: new Float32Array(12),    // 0..1 per note name C..B: how strongly it is sounding (vs the strongest)
    noteOn: new Uint8Array(12),     //      1 only on the frame a note name starts sounding
    noteMidi: new Float32Array(12), //      the pitch of each sounding note name (MIDI number)
  };
}

// small in-place radix-2 FFT, so the chord detector can choose exactly which audio it looks at
class FFT {
  constructor(n) {
    this.n = n;
    this.cos = new Float32Array(n / 2); this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    this.rev = new Uint32Array(n);
    for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; this.rev[i] = j; }
  }
  forward(re, im) {
    const n = this.n, rev = this.rev, cos = this.cos, sin = this.sin;
    for (let i = 0; i < n; i++) { const j = rev[i]; if (i < j) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; } }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const c = cos[w], s = -sin[w], a = i + k, b = a + half;
          const tr = re[b] * c - im[b] * s, ti = re[b] * s + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

// overtone numbers whose note name differs from the string's own note and its fifth
const OFF_HARMONICS = [5, 7, 9, 10, 11, 13, 14, 15];

// chord shapes (semitones above the root)
const CHORDS = [
  { suffix: '', quality: 'maj', notes: [0, 4, 7] },
  { suffix: 'm', quality: 'min', notes: [0, 3, 7] },
  { suffix: '7', quality: '7', notes: [0, 4, 7, 10] },
  { suffix: 'm7', quality: 'm7', notes: [0, 3, 7, 10] },
  { suffix: 'maj7', quality: 'maj7', notes: [0, 4, 7, 11] },
  { suffix: 'sus2', quality: 'sus2', notes: [0, 2, 7], noBass: true }, // Dsus2 and Asus4 are the same notes:
  { suffix: 'sus4', quality: 'sus4', notes: [0, 5, 7], noBass: true }, // the bass doesn't get to pick between them
  { suffix: 'dim', quality: 'dim', notes: [0, 3, 6] },
  // jazz. `cost` is taken off the match score: these are only named when they clearly fit better
  // than the common chords above. A 6 has the same notes as a m7 a third lower (C6 = Am7) and a
  // m6 the same as a m7b5 (Cm6 = Am7b5): the bass note decides, and with no clear bass the
  // cheaper one wins.
  { suffix: 'm7b5', quality: 'm7b5', notes: [0, 3, 6, 10], cost: 0.03 },
  { suffix: 'dim7', quality: 'dim7', notes: [0, 3, 6, 9], cost: 0.02 },
  { suffix: '6', quality: '6', notes: [0, 4, 7, 9], cost: 0.004 },
  { suffix: 'm6', quality: 'm6', notes: [0, 3, 7, 9], cost: 0.034 },
];
// every chord on every root, as a 12-note template (1 where the chord has a note), unit length
const TEMPLATES = [];
for (let root = 0; root < 12; root++) {
  for (const ch of CHORDS) {
    const t = new Float32Array(12), k = 1 / Math.sqrt(ch.notes.length);
    for (const iv of ch.notes) t[(root + iv) % 12] = k;
    TEMPLATES.push({ root, ch, t, name: NOTE_NAMES[root] + ch.suffix, cost: ch.cost || 0, key: [...t].map(x => +(x > 0)).join('') });
  }
}
// twin = another chord made of exactly the same notes (only the bass tells them apart)
for (const T of TEMPLATES) T.twin = T.ch.notes.length > 3 && TEMPLATES.some(U => U !== T && U.key === T.key);

export class Features {
  /**
   * @param {AudioContext} ctx
   * @param {AudioNode} source  e.g. ctx.createMediaStreamSource(stream)
   * @param {{room?: boolean}} [opts]  room: true for a mic in a room instead of a pickup (see roomOpts)
   */
  constructor(ctx, source, opts = {}) {
    this.sr = ctx.sampleRate;
    this.gateDb = -50;      // below this counts as silence
    this.sensitivity = 1;   // raise to catch softer attacks, lower if it double-triggers
    // Room mode: for a mic in a room (a laptop mic) instead of a pickup. Cuts the rumble below
    // the guitar, learns the room's background noise and ignores it, and boosts a quiet input.
    // Off = nothing below is used.
    this.room = !!opts.room;
    this.roomOpts = {
      // the room: a level that holds within ±band dB for `steady` seconds, with no sudden
      // rise of `jump` dB in the last `calm` seconds, is background noise and not the guitar
      steady: 1, band: 2, jump: 3, calm: 2,
      startup: 1.5,      // seconds after start taken as the room (the menu asks you to stay quiet for 2)
      gateAbove: 6,      // dB above the room noise before anything counts as playing
      fade: 12,          // dB above the room noise over which `volume` fades in
      binAbove: 6,       // dB above the room noise in one frequency before that frequency counts
      chordAbove: 3,     // the same, for a peak to count toward the chord
      minBins: 24,       // an attack must show in about this many frequencies (of ~340) to count in full
      learn: 0.5,        // seconds the noise picture is averaged over
      // the boost: brings the loudest playing up to where a pickup's is
      target: -18,       // dBFS for the loudest peaks
      maxBoost: 24,      // dB
      after: 1,          // seconds of playing heard before the boost comes in
      boostRate: 12,     // dB per second the boost may rise (it drops at once)
      relax: 0.2,        // dB per second the boost creeps back up while you play quieter than before...
      relaxFast: 4, relaxOver: 12, // ...faster after one stray bang (a knock on the laptop) this many dB above your playing
    };
    this.boost = 0; this.loudDb = -180; this.recentDb = -180; this.soundFor = 0;
    this.floorDb = -Infinity; // background noise level (dBFS, before the boost); -Infinity = not known
    this.lvlSm = 0; this.lvlPrev = []; this.lastJump = -Infinity; this.startDb = [];
    this.anchorDb = 0; this.anchorT = 0; this.quietFor = 0; this.quiet = false;
    this.learned = false; this.slowLearned = false;

    // fast analyser: level, attacks, pitch, timbre (2048 = ~43 ms, enough for low E)
    this.fast = ctx.createAnalyser();
    this.fast.fftSize = 2048;
    this.fast.smoothingTimeConstant = 0;
    // slow analyser: only used as a buffer of the last 8192 samples (~170 ms) for chords;
    // the spectrum is computed here (see chordSpectrum) so the window can follow the strum
    this.slow = ctx.createAnalyser();
    this.slow.fftSize = 8192;
    this.slow.smoothingTimeConstant = 0;
    if (this.room && ctx.createBiquadFilter) { // rumble and mains hum sit below the low E string (82 Hz)
      for (let k = 0; k < 2; k++) {
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass'; hp.frequency.value = ROOM_HIGHPASS_HZ; hp.Q.value = -3; // -3 dB = no bump at the corner
        source.connect(hp); source = hp;
      }
    }
    source.connect(this.fast);
    source.connect(this.slow);

    this.time = new Float32Array(this.fast.fftSize);
    this.specDb = new Float32Array(this.fast.frequencyBinCount);
    this.prevMag = new Float32Array(this.fast.frequencyBinCount);
    this.prevDb = new Float32Array(this.fast.frequencyBinCount).fill(-90);
    this.slowDb = new Float32Array(this.slow.frequencyBinCount);
    this.prevSlowDb = new Float32Array(this.slow.frequencyBinCount).fill(-200);
    this.slowTime = new Float32Array(this.slow.fftSize);
    // the room noise in each frequency, learned while nobody plays
    this.fastNoiseDb = new Float32Array(this.fast.frequencyBinCount).fill(-200); // average dB per bin of the fast spectrum
    this.fastNoisePow = new Float32Array(this.fast.frequencyBinCount);           // the same as power
    this.slowNoiseDb = new Float32Array(this.slow.frequencyBinCount).fill(-400); // average dB per bin of the chord spectrum
    this.fft = new FFT(this.slow.fftSize);
    this.re = new Float32Array(this.slow.fftSize); this.im = new Float32Array(this.slow.fftSize);
    this.nsdf = new Float32Array(this.fast.fftSize);
    // chord detection
    this.chordOpts = {
      // reading the notes
      maxHz: 2500,       // ignore peaks above this
      peakRange: 40,     // dB below the loudest peak that still counts
      magPow: 0.3,       // how much louder peaks dominate (1 = by amplitude, lower = gentler)
      overtone: 0.5,     // weight for peaks that are an off-note overtone of a stronger lower peak (1 = off)
      rollHz: 1000, roll: 0.7, // above rollHz, peaks count less: weight = (rollHz / hz) ^ roll (0 = off)
      thudHz: 0,         // below this, a peak needs overtones of its own to count (0 = off)
      dropDb: 0,         // ignore peaks that fell by more than this many dB since the last reading (0 = off)
      bassLevel: 0.05,   // how strong (vs loudest) the lowest peak must be to count as the bass
      present: 0.4,      // share of the strongest note name for a note to count in notesCount
      // which audio a reading uses
      minWindow: 8192,   // shortest stretch of audio (samples) a chord reading may use
      settle: 0.02,      // seconds after an attack before its audio counts toward the chord
      every: 1,          // read the chord every N frames
      // deciding
      memory: 0.15,      // seconds of readings that are averaged together
      switchMargin: 0,   // lead (0..1 match score) that is ignored as noise
      switchSum: 0.1,    // total lead another chord must build up before the chord switches
      minScore: 0.8,     // how well (0..1) the notes must fit before a chord is named from nothing
      bassAll: 0.06,     // extra score for a chord whose root is the bass note
      bassAfter: 0.2,    // seconds after a strum before the bass is read (the guitar's body thumps near 100 Hz first)
      bassBonus: 0.02,   // between chords made of the same notes (C6 / Am7), how much the bass note counts
      singleNote: 0.92,  // if this share of the sound fits one note's overtones, it's a note, not a chord
    };
    this.frameChroma = new Float32Array(12);
    this.peaks = new Array(400);
    // note detection
    this.noteOpts = {
      minWindow: 2048,   // shortest stretch of audio (samples) a reading uses right after an attack
      maxWindow: 8192,   // longest
      range: 45,         // dB below the loudest peak that still counts
      floorDb: -78,      // peaks quieter than this never count
      tol: 0.022,        // how far (as a ratio) an overtone may sit from where it should
      comp: 0.5,         // loudness compression when adding overtones up (1 = by amplitude)
      tilt: 0.4,         // higher overtones count less: weight = 1 / number ^ tilt
      fill: 0.4,         // how much a note is marked down for missing some of its first 4 overtones
      smooth: 1.4,       // an overtone this much above both neighbours is partly another note
      rel: 0.3,          // a note must be this strong vs the strongest to count
      attackRel: 0.3, attackTime: 0.06, // ...and this strong during the first moment of an attack (pick noise)
      span: 1.5, take: 0.7, tolBins: 0,
      clear: 2.2,        // a peak must stand this many times above the average around it
      noise: 3,          // ...and this many times above the room noise at that frequency
      lone: 0.4,         // weight for a note with only one overtone found
      maxNotes: 6,
      hold: 0.09,        // seconds a note stays after it was last heard
      confirm: 2,        // readings in a row before a note with no attack counts
    };
    this.nmag = new Float32Array(this.slow.fftSize / 2); this.ncum = new Float32Array(this.slow.fftSize / 2);
    this.npk = []; this.nSeen = new Float32Array(12).fill(-10); this.nRun = new Uint8Array(12);
    this.nStrength = new Float32Array(12); this.nMidi = new Float32Array(12);
    this.nIdx = new Int16Array(12); this.nAmp = new Float32Array(12);
    this.singleShare = 0; this.singleAvg = 0;
    this.acc = new Float32Array(12);     // notes collected over the current strum
    this.bassAcc = new Float32Array(12); this.bassFrames = 0; // which note has been the bass lately
    this.lead = 0; // how far ahead a rival chord has got (see switchSum)
    this.accFrames = 0; this.lastPlaying = -Infinity;

    this.f = initialFeatures();
    this.f.spectrum = this.specDb;
    this.f.binHz = this.sr / this.fast.fftSize;
    this.lastT = performance.now() / 1000;
    this.frame = 0;
    this.recentRms = [];    // [time, rms] for the last ~60 ms
    this.prevRatio = 1;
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

    const rawDb = toDb(rms);
    if (this.room) this.hearRoom(rawDb, pk, dt, t);
    const boost = this.boost, noise = this.floorDb + boost; // the room noise on the boosted scale
    f.boost = boost;
    f.noiseDb = isFinite(this.floorDb) ? this.floorDb : -180;
    f.volumeDb = rawDb + boost;
    f.peak = pk;
    f.clipping = pk >= 0.99;
    // room mode: nothing counts until the room is learned (you're asked to stay quiet for it)
    f.playing = f.volumeDb > Math.max(this.gateDb, noise + this.roomOpts.gateAbove) && (!this.room || isFinite(this.floorDb));
    let vol = clamp01((f.volumeDb + 60) / 54); // -60 dB → 0, -6 dB → 1
    if (noise + 3 > -60) vol *= clamp01((f.volumeDb - noise - 3) / this.roomOpts.fade); // the hiss itself shows as 0
    f.volume = follow(f.volume, vol, 0.001, 0.25, dt);
    f.intensity = follow(f.intensity, vol, 1.5, 3, dt);

    // ── spectrum: flux (for attacks) + timbre ──
    const binHz = sr / this.fast.fftSize;
    let lflux = 0, lfluxN = 0;
    let flux = 0, hfFlux = 0, sumM = 0, sumFM = 0, sumLog = 0, nb = 0;
    let eTot = 0, eLow = 0, eMid = 0, eHigh = 0, eWarm = 0;
    // learn the room noise in each frequency while nobody plays
    if (this.quiet) {
      const a = this.learned ? 1 - Math.exp(-dt / this.roomOpts.learn) : 1, nd = this.fastNoiseDb;
      for (let i = 1; i < nd.length; i++) {
        nd[i] += (Math.max(this.specDb[i], -200) - nd[i]) * a;
        this.fastNoisePow[i] = 10 ** ((nd[i] + 2.5) / 10); // +2.5: the average of dB readings of noise sits that far under its power
      }
      this.learned = true;
    }
    const quietDb = -90 - boost, binAbove = 2.5 + this.roomOpts.binAbove, nDb = this.fastNoiseDb, nPow = this.fastNoisePow;
    for (let i = 1; i < this.specDb.length; i++) {
      const hz = i * binHz;
      // what is left of this frequency once the room noise is taken out
      let m = 10 ** (this.specDb[i] / 20);
      if (nPow[i] > 0) m = Math.sqrt(Math.max(m * m - nPow[i], m * m * 0.01));
      // change in dB per bin (volume-independent); quiet bins are floored so noise doesn't count
      const dbNow = Math.max(this.specDb[i], quietDb, nDb[i] + binAbove);
      if (hz >= 60 && hz <= 8000) { const dd = dbNow - this.prevDb[i]; if (dd > 0) lflux += dd; if (!this.learned || this.specDb[i] > nDb[i] + binAbove) lfluxN++; }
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

    // average dB rise per frequency since last frame. With room noise learned, only the
    // frequencies that stand above it are averaged over (the rest can't show a rise)
    if (this.learned) lfluxN = Math.max(lfluxN, this.roomOpts.minBins);
    f.change = lfluxN ? lflux / lfluxN : 0;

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

    // ── harmony (every frame; chordOpts.every to thin it out) ──
    this.updateNotes(dt, t);
    if (this.frame % this.chordOpts.every === 0) this.updateHarmony(dt * this.chordOpts.every, t);

    return f;
  }

  // Room mode. Works out two things about the input, so a laptop mic can stand in for a pickup:
  //  - the room: a level that holds steady, with nothing starting, is background noise (a fan,
  //    hiss). Playing only counts once it is clearly above that. Needs a second or two of
  //    nobody playing to find it (after start, or in any pause).
  //  - the boost: how far the loudest playing is below where a pickup's would be.
  hearRoom(rawDb, pk, dt, t) {
    const o = this.roomOpts, x = this.time, N = x.length;
    // level over ~20 ms (long enough to hold steady in mains hum)
    let sum = 0;
    for (let i = N - 1024; i < N; i++) sum += x[i] * x[i];
    const p = sum / 1024 + 1e-20, prev = this.lvlPrev;
    // anything starting? (a rise against the quietest of the last 3 frames; real playing does this, a fan doesn't)
    if (prev.length && 10 * Math.log10(p / Math.min(...prev)) > o.jump) this.lastJump = t;
    prev.push(p); if (prev.length > 3) prev.shift();
    // ...smoothed over ~0.1 s: steady?
    this.lvlSm = this.lvlSm > 0 ? this.lvlSm + (p - this.lvlSm) * (1 - Math.exp(-dt / 0.1)) : p;
    const db = 10 * Math.log10(this.lvlSm);
    // the first moments after start: you were asked to stay quiet, so the typical level then is the room
    // (a real room wobbles and clicks too much for the steady rule below to be sure of it quickly)
    if (this.t0 === undefined) this.t0 = t;
    if (!isFinite(this.floorDb) && db > -140) {
      this.startDb.push(db);
      if (t - this.t0 > o.startup) { const s = this.startDb.sort((a, b) => a - b); this.floorDb = s[s.length >> 1]; }
    }
    if (Math.abs(db - this.anchorDb) > o.band) { this.anchorDb = db; this.anchorT = t; }
    else if (t - this.anchorT > o.steady && t - this.lastJump > o.calm) this.floorDb = this.anchorDb;
    if (db < this.floorDb - o.band) this.floorDb = db; // quieter than the room was thought to be
    // nobody playing: the level has sat at the room's for a moment (and it isn't dead silence)
    const atFloor = db > -140 && db < this.floorDb + 3 && rawDb < this.floorDb + 6;
    this.quietFor = atFloor ? this.quietFor + dt : 0;
    this.quiet = this.quietFor > 0.25;

    // loudest playing lately: jumps up at once, creeps down while you play quieter
    // (only once the room is known: otherwise the hiss itself would be boosted into "playing")
    const pkDb = toDb(pk), sounding = isFinite(this.floorDb) && rawDb > Math.max(this.gateDb - o.maxBoost, this.floorDb + o.gateAbove);
    if (sounding) {
      this.soundFor += dt;
      this.recentDb = Math.max(pkDb, this.recentDb - 3 * dt);
      if (pkDb > this.loudDb) this.loudDb = pkDb;
      else this.loudDb -= (this.loudDb > this.recentDb + o.relaxOver ? o.relaxFast : o.relax) * dt;
    }
    const want = this.soundFor > o.after ? Math.min(o.maxBoost, Math.max(0, o.target - this.loudDb)) : 0;
    this.boost = want < this.boost ? want : Math.min(want, this.boost + o.boostRate * dt);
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

  // ── notes ──
  // Finds the separate notes in the sound. Each string that is sounding makes a row of evenly
  // spaced overtones. Look for the note whose overtones add up strongest, take those overtones
  // out of the picture, and look again, until nothing clear is left.
  updateNotes(dt, t) {
    const f = this.f, o = this.noteOpts, N = this.fft.n, x = this.slowTime, re = this.re, im = this.im, sr = this.sr;
    f.noteOn.fill(0);
    const S = this.nStrength; S.fill(0);
    this.slow.getFloatTimeDomainData(x);
    if (f.playing) {
      // right after an attack only look at the newest audio, so the new note isn't drowned by the old
      const since = Math.round((t - this.lastOnset) * sr);
      const L = Math.min(N, o.maxWindow, Math.max(o.minWindow, since));
      const off = N - L, k = (2 * Math.PI) / (L - 1);
      for (let i = 0; i < L; i++) re[i] = x[off + i] * (0.5 - 0.5 * Math.cos(k * i)); // Hann
      re.fill(0, L); im.fill(0);
      this.fft.forward(re, im);
      const mag = this.nmag, binHz = sr / N, norm = 4 / L; // a sine of amplitude 1 reads 1
      const i1 = Math.min(mag.length - 2, Math.floor(5000 / binHz)), i0 = Math.ceil(65 / binHz);
      let top = 0;
      for (let i = i0 - 1; i <= i1 + 1; i++) { mag[i] = Math.hypot(re[i], im[i]) * norm; if (mag[i] > top) top = mag[i]; }
      const floor = Math.max(top * 10 ** (-o.range / 20), 10 ** ((o.floorDb - this.boost) / 20));
      // room noise at a frequency, on this spectrum's scale (it was learned on the chord spectrum:
      // a different window, the full length). A peak must stand `noise` times above it.
      const nz = this.slowNoiseDb, nzK = this.slowLearned ? o.noise * o.noise * 1.231 * (16 / (N * N)) * (N / L) : 0;
      // a real overtone stands well clear of what's around it; pick noise and window ripple don't.
      // W = how wide one pure tone looks in this window
      const W = Math.ceil((2 * N) / L), span = Math.max(2, Math.round(o.span * W)), cum = this.ncum;
      cum[i0 - 1] = 0;
      for (let i = i0; i <= i1 + 1; i++) cum[i] = cum[i - 1] + mag[i];
      // every real peak: [hz, amplitude]
      const pk = this.npk; pk.length = 0;
      for (let i = i0; i <= i1; i++) {
        const b = mag[i];
        if (b < floor || !(b > mag[i - 1] && b >= mag[i + 1])) continue;
        const lo = Math.max(i0, i - span), hi = Math.min(i1, i + span);
        if (b * (hi - lo + 1) < o.clear * (cum[hi] - cum[lo - 1])) continue;
        if (nzK) { // a shorter window smears a hum over more bins: take the worst nearby
          let worst = -400;
          for (let j = Math.max(1, i - W); j <= i + W && j < nz.length; j++) if (nz[j] > worst) worst = nz[j];
          if (b * b < nzK * 10 ** ((worst + 2.5) / 10)) continue;
        }
        const a = mag[i - 1], c = mag[i + 1], den = a - 2 * b + c, p = den ? (0.5 * (a - c)) / den : 0;
        pk.push([(i + p) * binHz, b - 0.25 * (a - c) * p]);
      }
      const tolHz = (o.tolBins * sr) / L; // low notes: the window can't place a peak finer than this
      // index of the strongest peak within tol of hz (-1 if none); peaks are sorted by hz
      const near = hz => {
        let lo = 0, hi = pk.length - 1; const w = Math.max(hz * o.tol, tolHz), a = hz - w, b = hz + w;
        while (lo < hi) { const m = (lo + hi) >> 1; if (pk[m][0] < a) lo = m + 1; else hi = m; }
        let best = -1;
        for (let j = lo; j < pk.length && pk[j][0] <= b; j++) if (pk[j][0] >= a && (best < 0 || pk[j][1] > pk[best][1])) best = j;
        return best;
      };
      const H = 10, idx = this.nIdx, amp = this.nAmp, fresh = since < o.attackTime * sr; // still in the pick noise
      let first = 0;
      for (let round = 0; round < o.maxNotes && pk.length; round++) {
        let bestS = 0, bestM = 0, bestF = 0;
        for (let m = MIDI_LOW - 2; m <= MIDI_HIGH; m++) {
          const nom = 440 * 2 ** ((m - 69) / 12);
          // where the note really sits: its own peak, or half its 2nd overtone if the bottom is missing
          let j = near(nom), f0 = j >= 0 && pk[j][1] > 0 ? pk[j][0] : 0;
          if (!f0) { j = near(2 * nom); if (j < 0 || pk[j][1] <= 0) continue; f0 = pk[j][0] / 2; }
          let sum = 0, have = 0, low = 0;
          for (let h = 1; h <= H && h * f0 < 5000; h++) {
            const q = near(h * f0); if (q < 0 || pk[q][1] <= 0) continue;
            sum += pk[q][1] ** o.comp / h ** o.tilt; have++;
            if (h <= 4) low++;
          }
          // a real string shows most of its first overtones; a note an octave too low shows every other one
          const want = Math.min(4, Math.floor(5000 / f0));
          const s = sum * (low / want) ** o.fill * (have > 1 || f0 > 900 ? 1 : o.lone);
          if (s > bestS) { bestS = s; bestM = m; bestF = f0; }
        }
        if (!bestS) break;
        if (!round) first = bestS; else if (bestS < first * (fresh ? o.attackRel : o.rel)) break;
        const pc = ((bestM % 12) + 12) % 12, rel = bestS / first;
        if (rel > S[pc]) { S[pc] = rel; this.nMidi[pc] = bestM; }
        // take this note's overtones out. An overtone that sticks out above both its neighbours
        // is partly another note (e.g. a G sitting on a C's 3rd overtone): leave the extra in.
        for (let h = 1; h <= H + 1; h++) { idx[h] = h * bestF < 5000 ? near(h * bestF) : -1; amp[h] = idx[h] >= 0 ? pk[idx[h]][1] : 0; }
        for (let h = 1; h <= H; h++) {
          if (idx[h] < 0) continue;
          const expect = h === 1 ? amp[1] : Math.min(amp[h], Math.max(amp[h - 1], amp[h + 1]) * o.smooth);
          pk[idx[h]][1] = Math.max(0, pk[idx[h]][1] - expect * o.take);
        }
      }
    }
    // steady it: a note counts at once after an attack, otherwise after a couple of readings
    // in a row; it stays for a moment after it was last heard
    const afterAttack = t - this.lastOnset < 0.15;
    for (let pc = 0; pc < 12; pc++) {
      const was = f.notes[pc] > 0;
      if (S[pc] > 0) {
        this.nRun[pc] = Math.min(250, this.nRun[pc] + 1);
        if (was || afterAttack || this.nRun[pc] >= o.confirm) {
          this.nSeen[pc] = t;
          f.notes[pc] = was ? follow(f.notes[pc], S[pc], 0.03, 0.12, dt) : S[pc];
          f.noteMidi[pc] = this.nMidi[pc];
          if (!was) f.noteOn[pc] = 1;
        }
      } else {
        this.nRun[pc] = 0;
        if (was && t - this.nSeen[pc] > o.hold) { f.notes[pc] = 0; f.noteMidi[pc] = 0; }
      }
    }
  }

  // ── harmony ──
  // 1. find the real peaks in the fine spectrum (not every bin, so energy doesn't smear)
  // 2. add each peak to its note name (C..B), focusing on where guitar notes live, not high overtones
  // 3. the lowest strong peak is the bass, a strong hint for the chord's root
  chromaFromPeaks(out) {
    const o = this.chordOpts, db = this.slowDb, prev = this.prevSlowDb, binHz = this.sr / this.slow.fftSize;
    const i0 = Math.ceil(60 / binHz), i1 = Math.min(db.length - 2, Math.floor(o.maxHz / binHz));
    let maxDb = -200;
    for (let i = i0; i <= i1; i++) if (db[i] > maxDb) maxDb = db[i];
    const nz = this.slowNoiseDb, nzAbove = 2.5 + this.roomOpts.chordAbove;
    out.fill(0);
    // 1. every real peak: [hz, amp (0..1 vs loudest), midi note]
    const pk = this.peaks; let np = 0;
    for (let i = i0; i <= i1 && np < pk.length; i++) {
      const b = db[i];
      if (!(b > db[i - 1] && b >= db[i + 1] && b > maxDb - o.peakRange)) continue;
      if (b < nz[i] + nzAbove) continue; // no louder than the room noise at this frequency
      // a peak that is dying away fast has stopped sounding: not part of the chord being played now
      if (o.dropDb && b < Math.max(prev[i - 1], prev[i], prev[i + 1]) - o.dropDb) continue;
      const a = db[i - 1], c = db[i + 1], den = a - 2 * b + c;
      const p = den ? (0.5 * (a - c)) / den : 0;
      const hz = (i + p) * binHz;
      pk[np++] = [hz, 10 ** ((b - 0.25 * (a - c) * p - maxDb) / 20), 69 + 12 * Math.log2(hz / 440)];
    }
    // strongest peak near a frequency (within ~25 cents), 0 if none
    const at = hz => { let best = 0; for (let j = 0; j < np; j++) { const d = pk[j][0] - hz; if (d > hz * 0.015) break; if (d > -hz * 0.015 && pk[j][1] > best) best = pk[j][1]; } return best; };
    // how much of the sound sits on one note's overtones (the detected pitch); high = a single note
    const f0 = this.f.hasPitch ? this.f.pitchHz : 0;
    let onF0 = 0, all = 0, bass = 0;
    for (let j = 0; j < np; j++) {
      const [hz, amp, midi] = pk[j], n = Math.round(midi);
      all += amp;
      if (f0) { const h = Math.round(hz / f0); if (h >= 1 && Math.abs(hz - h * f0) < hz * 0.015) onF0 += amp; }
      if (Math.abs(midi - n) > 0.35) continue; // between notes: noise, not a note
      let w = amp ** o.magPow;
      // 2. a low peak with no overtones of its own is the guitar body thumping, not a string
      const isString = at(2 * hz) > 0.02 || at(3 * hz) > 0.02;
      if (hz < o.thudHz && !isString) continue;
      // 3. overtones that land on a different note name (5x = major third, 7x = seventh,
      //    9x = ninth...) of a stronger, lower peak are that string's colour, not chord notes
      if (o.overtone < 1) {
        for (const h of OFF_HARMONICS) {
          const lo = hz / h;
          if (lo < 70) break;
          if (at(lo) >= amp) { w *= o.overtone; break; }
        }
      }
      // 4. the top of the range is mostly overtones: count it less
      if (hz > o.rollHz) w *= (o.rollHz / hz) ** o.roll;
      out[((n % 12) + 12) % 12] += w;
      // bass = lowest strong peak that behaves like a string
      if (!bass && hz > 70 && hz < 330 && amp > o.bassLevel && isString) bass = n; // below 70 Hz is hum, not a string
    }
    this.singleShare = all ? onF0 / all : 0;
    return bass;
  }

  // Spectrum for chord reading. After a strum it only uses audio from after that strum
  // (so neither the pick noise nor the previous chord is in it), growing up to the full
  // 170 ms as the chord rings. With no recent strum it uses the full 170 ms.
  chordSpectrum(t) {
    const o = this.chordOpts, N = this.slow.fftSize, re = this.re, im = this.im, x = this.slowTime;
    this.slow.getFloatTimeDomainData(x);
    const since = Math.round((t - this.lastOnset - o.settle) * this.sr);
    const L = Math.max(Math.min(o.minWindow, N), Math.min(N, since));
    const off = N - L, k = (2 * Math.PI) / (L - 1);
    for (let i = 0; i < L; i++) re[i] = x[off + i] * (0.42 - 0.5 * Math.cos(k * i) + 0.08 * Math.cos(2 * k * i)); // Blackman
    re.fill(0, L); im.fill(0);
    this.fft.forward(re, im);
    // keep the previous reading's spectrum (to spot peaks that are dying away)
    const db = this.prevSlowDb; this.prevSlowDb = this.slowDb; this.slowDb = db;
    for (let i = 0; i < db.length; i++) db[i] = 10 * Math.log10(re[i] * re[i] + im[i] * im[i] + 1e-20);
    this.chordWindow = L;
    // learn the room noise in each frequency while nobody plays
    if (this.quiet && L === N) {
      const a = this.slowLearned ? 1 - Math.exp(-1 / (60 * this.roomOpts.learn)) : 1, nz = this.slowNoiseDb;
      for (let i = 0; i < nz.length; i++) nz[i] += (db[i] - nz[i]) * a;
      this.slowLearned = true;
    }
  }

  updateHarmony(dt, t) {
    const f = this.f, o = this.chordOpts, acc = this.acc;
    this.chordSpectrum(t);

    // The notes heard are averaged over the last ~`memory` seconds, every frame, attacks
    // included. No waiting for the strum to settle: on a real recording that was both slower
    // and less accurate. After a silence, start fresh.
    if (t - this.lastPlaying > 0.3) { acc.fill(0); this.bassAcc.fill(0); this.bassFrames = 0; this.accFrames = 0; }
    f.bass = 0;
    if (f.playing) {
      f.bass = this.chromaFromPeaks(this.frameChroma);
      this.singleAvg = this.accFrames ? this.singleAvg * 0.7 + this.singleShare * 0.3 : this.singleShare;
      const fm = Math.max(...this.frameChroma);
      if (fm > 0) {
        const keep = Math.exp(-dt / o.memory);
        for (let i = 0; i < 12; i++) { acc[i] = acc[i] * keep + this.frameChroma[i] / fm; this.bassAcc[i] *= keep; }
        // the first moment after a strum the guitar's body thumps around 100 Hz: not a bass note
        if (t - this.lastOnset > o.bassAfter) { this.bassFrames = this.bassFrames * keep + 1; if (f.bass) this.bassAcc[f.bass % 12]++; }
        else this.bassFrames *= keep;
        this.accFrames++;
      }
    }
    // shown chroma: the notes ringing now
    const mx = Math.max(...acc);
    let count = 0;
    for (let i = 0; i < 12; i++) {
      const c = mx > 0 ? acc[i] / mx : 0;
      f.chroma[i] = follow(f.chroma[i], c, 0.05, 0.3, dt);
      if (c > o.present) count++;
    }
    f.notesCount = count;

    if (!f.playing) {
      if (t - this.lastPlaying > 1.5) this.setChord(null);
      return;
    }
    this.lastPlaying = t;
    if (!this.accFrames || count < 2 || mx <= 0) return;
    if (this.room && this.accFrames < 3) return; // a mic hears clicks and knocks: a chord needs a few frames of sound
    // one note ringing: its overtones look like a chord, so don't name one
    if (this.singleAvg > o.singleNote) { this.setChord(null); this.lead = 0; return; }

    // match against every chord on every root: how closely do the notes ringing line up
    // with the chord's notes (cosine similarity, 1 = perfect)
    let norm = 0;
    for (let i = 0; i < 12; i++) norm += acc[i] * acc[i];
    norm = Math.sqrt(norm);
    let best = null, current = null;
    const bassA = this.bassFrames > 0 ? o.bassAll / this.bassFrames : 0;
    const bassK = this.bassFrames > 0 ? o.bassBonus / this.bassFrames : 0; // share of recent readings with this bass
    for (const T of TEMPLATES) {
      let dot = 0;
      for (let i = 0; i < 12; i++) dot += acc[i] * T.t[i];
      const cand = { root: T.root, ch: T.ch, name: T.name, score: dot / norm - T.cost + (T.twin ? bassK * this.bassAcc[T.root] : 0) + (T.ch.noBass ? 0 : bassA * this.bassAcc[T.root]) };
      if (!best || cand.score > best.score) best = cand;
      if (cand.name === f.chord) current = cand;
    }
    // Switching: every reading where another chord fits better adds its lead to a running
    // total; the chord changes when the total passes `switchSum`. A clear change gets there in
    // a couple of readings, a near-tie (Em7 vs G) has to keep winning for a while.
    if (!current) { if (best.score >= o.minScore) this.setChord(best); this.lead = 0; }
    else if (best.name !== current.name) {
      this.lead = Math.max(0, this.lead + best.score - current.score - o.switchMargin);
      if (this.lead > o.switchSum) { this.setChord(best); this.lead = 0; }
    } else this.lead = 0;
    f.chordConfidence = clamp01(best.score);
  }

  setChord(c) {
    const f = this.f;
    if (!c) { f.chord = ''; f.chordRoot = -1; f.chordQuality = ''; f.chordNotes = []; f.chordConfidence = 0; return; }
    f.chord = c.name;
    f.chordRoot = c.root;
    f.chordQuality = c.ch.quality;
    f.chordNotes = c.ch.notes.map(iv => (c.root + iv) % 12);
  }
}

/** How each value is shown in the menu: [key, kind]. */
export const FEATURE_GROUPS = [
  ['Volume', [['volume', 'bar'], ['intensity', 'bar'], ['volumeDb', 'db'], ['playing', 'bool'], ['boost', 'gain'], ['noiseDb', 'noise']]],
  ['Attack', [['attack', 'bar'], ['change', 'num'], ['attackStrength', 'bar'], ['attackSharpness', 'bar'], ['decay', 'bar'], ['sinceOnset', 'sec']]],
  ['Speed', [['speed', 'bar'], ['notesPerSec', 'num'], ['tempo', 'bpm'], ['regularity', 'bar']]],
  ['Pitch', [['note', 'text'], ['pitch', 'bar'], ['pitchHz', 'hz'], ['cents', 'cents'], ['clarity', 'bar'], ['vibrato', 'bar']]],
  ['Timbre', [['brightness', 'bar'], ['warmth', 'bar'], ['noisiness', 'bar'], ['low', 'bar'], ['mid', 'bar'], ['high', 'bar']]],
  ['Harmony', [['chord', 'text'], ['chordQuality', 'text'], ['chordConfidence', 'bar'], ['notesCount', 'int'], ['chroma', 'chroma'], ['notes', 'chroma']]],
];
