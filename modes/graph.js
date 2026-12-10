import { settings, follow, fit, makeQuality } from './shared.js';
import { harmony, NOTE_RGB } from './harmony.js';

// Graph: a Cartesian plane that plots what you play as functions. Drawn like a figure in a
// maths book: thin ink lines on dark paper, colour only where something just happened.
// Every sounding note is one sine wave; its frequency follows its pitch. The bold curve is
// their sum, so a chord is literally  y = sin x + sin 5/4 x + sin 3/2 x.  Calm chords have
// simple ratios and give a regular, repeating curve; clashing notes give a restless one.
//   a new note        ← its own sine appears across the whole plane at once in the note's colour
//                       (then settles to a faint tint), a thin ring opens at its mark on the
//                       x-axis, and its term appears in the formula
//   a held note       ← its sine, its mark on the axis and its term stay while it rings
//   a chord           ← the bold curve: all the sines added together
//   every attack      ← the curve from just before is left behind as a ghost that sinks back and
//                       fades; the bold curve thickens for a moment
//   melody            ← single notes draw a Lissajous figure round the origin; its two numbers are
//                       the interval from the last note (a fifth = 3:2, a semitone = 16:15, so
//                       sweet intervals draw simple loops and sour ones draw dense nets)
//   lowest note       ← sets the grid: the plane glides in or out so the lowest note is always sin x
//   tension, loudness ← the waves travel a little faster
//   vibrato           ← the Lissajous figure wobbles
//   how long ghosts linger, how slowly the grid glides ← smoothing slider
//   how strongly each new note shows                   ← punch slider

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
// pure ratios for each interval, by semitones above the lower note
const JUST = [[1, 1], [16, 15], [9, 8], [6, 5], [5, 4], [4, 3], [7, 5], [3, 2], [8, 5], [5, 3], [9, 5], [15, 8]];
const CYCLES = 1.6;      // how many waves of the low E string fit across the screen
const UNIT = 0.25;       // height of "1" on the y-axis, as a share of the screen height
const MAX_GHOSTS = 3;
const INK = [232, 225, 208];                 // warm off-white, the one drawing colour
const PAPER = 'rgb(15,14,12)';
// each note's colour, mostly washed out into the ink: enough to tell the sines apart
const TINT = NOTE_RGB.map(c => c.map((v, k) => Math.round(v * 0.5 + INK[k] * 0.5)));
const SERIF = `'STIX Two Text', 'Libertinus Serif', 'Latin Modern Roman', 'Source Serif 4', Georgia, serif`;
const blend = (a, b, t) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
// the pure ratio [top, bottom] for a number of semitones (0 or more)
function ratio(semis) {
  const [n, m] = JUST[semis % 12], top = n * 2 ** Math.min(3, Math.floor(semis / 12)), g = gcd(top, m);
  return [top / g, m / g];
}
export default {
  name: 'Graph',
  init(c) {
    this.g = c.getContext('2d', { desynchronized: true, alpha: false });
    this.time = 0;
    this.quality = makeQuality();        // fewer pixels if frames start arriving late
    this.amp = new Float32Array(12);     // height of each note's sine right now
    this.phase = new Float32Array(12);   // how far each sine has travelled
    this.freq = new Float32Array(12);    // its frequency (low E = 1)
    this.midi = new Float32Array(12);    // its pitch
    this.rat = Array.from({ length: 12 }, () => [1, 1]); // its ratio to the lowest note, for the formula
    this.n = 0; this.sum = null; this.part = null;
    this.norm = 1; this.total = 0;
    this.ref = 1;                        // frequency the grid is tuned to (glides after the lowest note)
    this.ghosts = []; this.sinceGhost = 9;
    this.rings = [];                     // { pc, age, amp }
    this.fig = null; this.oldFigs = [];  // Lissajous figures: { a, b, pc, age, alpha, spin }
    this.lastMidi = 0;
  },
  draw(dt, f) {
    const g = this.g, c = g.canvas, H = harmony, S = settings.smooth, P = settings.punch;
    fit(c, this.q = this.quality.step(dt));
    const w = c.width, h = c.height;
    const dpr = Math.max(1, Math.min(w / 1100, h / 620));   // line and type sizes grow with the screen
    const ox = w / 2, oy = h / 2, U = h * UNIT;
    const K = (2 * Math.PI * CYCLES) / w;          // x per pixel, for the low E string
    this.time += dt; this.sinceGhost += dt;
    const time = this.time;

    const step = Math.max(3, w / 480), n = Math.ceil(w / step) + 1;   // sample points across the screen
    if (this.n !== n) { this.n = n; this.sum = new Float32Array(n); this.part = new Float32Array(12 * n); this.ghosts = []; }
    // ── an attack: keep the curve from just before as a ghost ──
    if (f.onset && this.sinceGhost > 0.3 && this.total > 0.12) {
      const gh = this.ghosts.length >= MAX_GHOSTS ? this.ghosts.shift() : { y: new Float32Array(n) };
      if (gh.y.length !== n) gh.y = new Float32Array(n);
      gh.y.set(this.sum); gh.age = 0; gh.amp = Math.min(1, this.total);
      this.ghosts.push(gh); this.sinceGhost = 0;
    }

    // ── the notes: how tall each sine is, and how fast it waves ──
    let low = 0;
    for (let pc = 0; pc < 12; pc++) {
      if (f.notes[pc] > 0 && f.noteMidi[pc] > 0) this.midi[pc] = f.noteMidi[pc];
      else if (this.amp[pc] < 0.05) this.midi[pc] = 0;     // faded out: no longer counts
      if (this.midi[pc] && (!low || this.midi[pc] < low)) low = this.midi[pc];
    }
    const lowFreq = low ? 2 ** ((low - 40) / 12) : this.ref;
    const travel = (0.22 + 0.25 * H.level + 0.35 * H.tension) * (1.2 - 0.5 * S);
    let total = 0, single = -1;
    for (let pc = 0; pc < 12; pc++) {
      const sounding = f.notes[pc] > 0 && f.noteMidi[pc] > 0;
      if (low && this.midi[pc]) {
        // pure ratio to the lowest note: exactly what the formula says
        this.rat[pc] = ratio(Math.max(0, Math.round(this.midi[pc] - low)));
        const fr = lowFreq * this.rat[pc][0] / this.rat[pc][1];
        if (this.amp[pc] < 0.02) { this.freq[pc] = fr; this.phase[pc] = fr * time * 0.3; }
        else this.freq[pc] = follow(this.freq[pc], fr, 0.08, 0.08, dt);
      }
      // high notes are drawn smaller, so the low ones give the curve its shape
      const lv = H.note[pc], size = (this.rat[pc][1] / this.rat[pc][0]) ** 0.4;
      const target = sounding ? (0.2 + 0.8 * Math.sqrt(Math.min(1, lv))) * size : 0;
      // a new note is there on the first frame nearly full height, then grows the rest of the way
      if (H.on[pc]) this.amp[pc] = Math.max(this.amp[pc], 0.8 * target);
      this.amp[pc] = follow(this.amp[pc], target, 0.02 + 0.06 * S, 0.1 + 0.3 * S, dt);
      if (this.amp[pc] < 0.003) this.amp[pc] = 0;
      this.phase[pc] += this.freq[pc] * travel * dt;
      total += this.amp[pc];
      if (H.on[pc]) {
        this.rings.push({ pc, age: 0, amp: H.strike[pc] });
        if (H.count <= 2) single = pc;
      }
    }
    this.total = total;
    this.norm = follow(this.norm, Math.min(1.9, 1.7 / Math.max(total, 0.01)), 0.7, 0.04, dt);
    if (low) this.ref = Math.exp(follow(Math.log(this.ref), Math.log(lowFreq), 0.5 + 1.5 * S, 0.5 + 1.5 * S, dt));

    // ── melody: a new single note starts a new Lissajous figure ──
    if (single >= 0) {
      const midi = f.noteMidi[single], d = this.lastMidi ? Math.round(midi - this.lastMidi) : 0;
      const [top, bottom] = ratio(Math.abs(d) > 12 ? Math.abs(d) % 12 + 12 : Math.abs(d));
      if (this.fig) { this.oldFigs.push(this.fig); if (this.oldFigs.length > 1) this.oldFigs.shift(); }
      // going up: the bigger number waves sideways. going down: up and down.
      this.fig = { a: d >= 0 ? top : bottom, b: d >= 0 ? bottom : top, pc: single, age: 0, alpha: 0, spin: time * 0.35 };
      this.lastMidi = midi;
    }

    // ── paper, grid, axes ──
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = PAPER; g.fillRect(0, 0, w, h);
    g.lineJoin = 'bevel'; g.lineCap = 'butt';   // bevel: round joins on thousands of points are slow
    const ink = a => rgba(INK, a.toFixed(3));
    // vertical lines sit on multiples of π. As the plane glides in and out, finer lines fade in.
    const piPx = Math.PI / (K * this.ref), minGap = 0.075 * w;
    const lev = Math.log2(minGap / piPx), nLev = Math.max(-3, Math.ceil(lev)), fine = Math.max(0, Math.min(1, nLev - lev));
    const gap = piPx * 2 ** nLev, half = Math.ceil(ox / (gap / 2));
    const hair = Math.max(1, Math.round(dpr * 0.75));
    g.lineWidth = hair;
    const snap = v => Math.round(v) + (hair % 2 ? 0.5 : 0);
    for (const odd of [0, 1]) {
      g.strokeStyle = ink(odd ? 0.07 * fine : 0.07);
      g.beginPath();
      for (let i = -half; i <= half; i++) if ((i & 1) === odd && i) { const x = snap(ox + i * gap / 2); g.moveTo(x, 0); g.lineTo(x, h); }
      if (!odd) for (let j = 1; j * 0.5 * U < oy; j++) for (const s of [-1, 1]) { const y = snap(oy + s * j * 0.5 * U); g.moveTo(0, y); g.lineTo(w, y); }
      g.stroke();
    }
    // axes, tick marks, numbers
    g.strokeStyle = ink(0.5);
    g.beginPath(); g.moveTo(0, snap(oy)); g.lineTo(w, snap(oy)); g.moveTo(snap(ox), 0); g.lineTo(snap(ox), h);
    const tk = 3.5 * dpr;
    for (let i = -half; i <= half; i++) if (i && !(i & 1)) { const x = snap(ox + i * gap / 2); g.moveTo(x, oy - tk); g.lineTo(x, oy + tk); }
    for (let j = 1; j * 0.5 * U < oy; j++) for (const s of [-1, 1]) { const y = snap(oy + s * j * 0.5 * U); g.moveTo(ox - tk, y); g.lineTo(ox + tk, y); }
    g.stroke();
    const roman = px => `${Math.round(px * dpr)}px ${SERIF}`, italic = px => 'italic ' + roman(px);
    g.font = roman(12.5); g.textBaseline = 'top'; g.textAlign = 'center';
    const piLabel = i => { // line number i at this zoom → "π", "3π/2", "−2π"
      let top = Math.abs(i), bottom = 2;           // i half-gaps of 2^nLev π
      if (nLev >= 0) top *= 2 ** nLev; else bottom *= 2 ** -nLev;
      const k = gcd(top, bottom); top /= k; bottom /= k;
      return (i < 0 ? '−' : '') + (top === 1 ? '' : top) + 'π' + (bottom === 1 ? '' : '/' + bottom);
    };
    for (let i = -half; i <= half; i++) {
      if (!i) continue;
      const a = i & 1 ? Math.max(0, fine * 2 - 1) : 1;
      if (a < 0.02) continue;
      g.fillStyle = ink(0.42 * a);
      g.fillText(piLabel(i), ox + i * gap / 2, oy + 9 * dpr);
    }
    g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillStyle = ink(0.42);
    g.fillText('1', ox - 10 * dpr, oy - U); g.fillText('−1', ox - 10 * dpr, oy + U);
    g.fillText('0', ox - 10 * dpr, oy + 16 * dpr);
    g.font = italic(14); g.fillStyle = ink(0.55);
    g.fillText('y', ox - 11 * dpr, 16 * dpr); g.fillText('x', w - 12 * dpr, oy - 14 * dpr);

    // ── sample every sine across the screen and add them up ──
    const sum = this.sum, part = this.part, scale = U * this.norm;
    sum.fill(0);
    const active = [];
    for (let pc = 0; pc < 12; pc++) {
      const a = this.amp[pc];
      if (!a) continue;
      active.push(pc);
      // sin(k·x − phase) at evenly spaced x: turn a little arrow by the same angle each step
      const dk = this.freq[pc] * K * step, a0 = -this.freq[pc] * K * ox - this.phase[pc];
      const cd = Math.cos(dk), sd = Math.sin(dk), o = pc * n, amp = a * scale;
      let s = Math.sin(a0), co = Math.cos(a0);
      for (let i = 0; i < n; i++) {
        const v = s * amp; part[o + i] = v; sum[i] += v;
        const s2 = s * cd + co * sd; co = co * cd - s * sd; s = s2;
      }
    }
    const trace = (arr, o, i0, i1) => { g.beginPath(); g.moveTo(i0 * step, oy - arr[o + i0]); for (let i = i0 + 1; i <= i1; i++) g.lineTo(i * step, oy - arr[o + i]); };
    // how fresh each note is: 1 on the frame it starts, gone in about a quarter of a second
    const fresh = pc => H.strike[pc] * Math.exp(-H.age[pc] / 0.22);

    // ── ghosts: older curves sink back toward the origin and fade ──
    const linger = 0.5 + 1.8 * S;
    this.ghosts = this.ghosts.filter(gh => (gh.age += dt) < linger * 3.5);
    g.lineWidth = Math.max(1, dpr * 0.9);
    for (const gh of this.ghosts) {
      const k = 1 / (1 + 0.09 * gh.age), fadeIn = Math.min(1, gh.age / 0.08);
      g.strokeStyle = ink(0.2 * gh.amp * fadeIn * Math.exp(-gh.age / linger));
      g.beginPath();
      for (let i = 0; i < n; i += 2) { const x = ox + (i * step - ox) * k, y = oy - gh.y[i] * k; if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }

    // ── each note's own sine: a faint tinted line; a new one arrives in full colour ──
    for (const pc of active) {
      const a = this.amp[pc], fl = Math.min(1, fresh(pc) * (0.5 + P));
      trace(part, pc * n, 0, n - 1);
      g.strokeStyle = rgba(blend(TINT[pc], NOTE_RGB[pc], fl), (Math.min(1, 0.2 + 0.3 * a + 0.6 * fl) * Math.min(1, a * 8)).toFixed(3));
      g.lineWidth = (1 + 2.4 * fl) * dpr; g.stroke();
    }

    // ── the sum: one bold ink line (a touch thicker on each attack) ──
    const vis = Math.min(1, total * 3);
    if (vis > 0.01) {
      trace(sum, 0, 0, n - 1);
      g.strokeStyle = PAPER; g.lineWidth = (4.6 + 1.2 * P * H.hit) * dpr; g.globalAlpha = 0.55 * vis; g.stroke(); // a little clear space round it
      g.globalAlpha = 1; g.strokeStyle = ink(0.96 * vis); g.lineWidth = (1.9 + 2.2 * P * H.hit) * dpr; g.stroke();
    }

    // ── marks on the x-axis: one per sounding note, half a wavelength out from the origin ──
    g.font = roman(12.5); g.textAlign = 'center'; g.textBaseline = 'bottom';
    const mark = pc => ox + Math.PI / (this.freq[pc] * K);
    active.sort((p, q) => this.midi[p] - this.midi[q] || this.freq[p] - this.freq[q]);
    let lastLabel = -1e9, row = 0;
    for (let i = active.length - 1; i >= 0; i--) {             // nearest the origin first
      const pc = active[i];
      const a = Math.min(1, this.amp[pc] * 1.5), x = mark(pc), fl = fresh(pc);
      const col = blend(TINT[pc], NOTE_RGB[pc], Math.min(1, 0.35 + fl));
      g.fillStyle = rgba(col, Math.min(1, 0.4 + 0.6 * a + fl).toFixed(3));
      g.beginPath(); g.arc(x, oy, (2.6 + 1.2 * a) * dpr, 0, 6.2832); g.fill();
      // close neighbours go on a second row; a third one in the same spot goes without a name
      if (x - lastLabel < 20 * dpr) { if (row) continue; row = 1; } else { row = 0; lastLabel = x; }
      g.fillText(NAMES[pc], x, oy - (8 + row * 15) * dpr);
    }
    this.rings = this.rings.filter(r => (r.age += dt) < 0.7);
    g.lineWidth = Math.max(1, dpr);
    for (const r of this.rings) {
      if (!this.freq[r.pc]) continue;
      const rad = (4 + (18 + 44 * P) * (1 - Math.exp(-r.age * 5))) * dpr;
      g.strokeStyle = rgba(NOTE_RGB[r.pc], (0.8 * r.amp * Math.exp(-r.age * 5)).toFixed(3));
      g.beginPath(); g.arc(mark(r.pc), oy, rad, 0, 6.2832); g.stroke();
    }

    // ── Lissajous figures: the pen draws the new one in a third of a second, the old one fades ──
    const wob = f.hasPitch ? f.vibrato * 0.5 * Math.sin(time * 34) : 0;
    const drawFig = (fg, alpha, pen) => {
      if (alpha < 0.01) return;
      const big = Math.max(fg.a, fg.b), pts = Math.min(720, 40 * big), R = U * 0.45;
      const ox = w - R - 40 * dpr, oy = R + 40 * dpr;   // its own corner, top right, clear of the waves
      alpha *= Math.min(1, 5 / big) ** 0.6;        // dense figures are drawn fainter
      const delta = fg.spin + fg.age * 0.3 + wob, shown = pen ? Math.min(1, 0.12 + fg.age / 0.32) : 1;
      const last = Math.max(2, Math.round(pts * shown));
      g.strokeStyle = rgba(blend(TINT[fg.pc], NOTE_RGB[fg.pc], 0.4), Math.min(1, alpha).toFixed(3)); g.lineWidth = dpr;
      g.beginPath();
      for (let i = 0; i <= last; i++) {
        const t = (i / pts) * 6.2832, px = ox + R * Math.sin(fg.a * t + delta), py = oy - R * Math.sin(fg.b * t);
        if (i) g.lineTo(px, py); else g.moveTo(px, py);
      }
      g.stroke();
      if (pen) {
        // once the figure is whole the pen keeps going round it slowly
        const t = shown < 1 ? (last / pts) * 6.2832 : (fg.age * 0.9) / Math.sqrt(big);
        g.fillStyle = rgba(NOTE_RGB[fg.pc], Math.min(1, alpha * 2.2).toFixed(3));
        g.beginPath(); g.arc(ox + R * Math.sin(fg.a * t + delta), oy - R * Math.sin(fg.b * t), 3 * dpr, 0, 6.2832); g.fill();
      }
    };
    this.oldFigs = this.oldFigs.filter(fg => { fg.age += dt; fg.alpha *= Math.exp(-dt / (0.25 + 0.6 * S)); return fg.alpha > 0.01; });
    for (const fg of this.oldFigs) drawFig(fg, fg.alpha * 0.5, false);
    const fg = this.fig;
    if (fg) {
      fg.age += dt;
      // lit while its note rings alone; fades when the note ends or a chord takes over
      const lit = f.notes[fg.pc] > 0 && H.count <= 2 ? 0.4 + 0.4 * Math.min(1, this.amp[fg.pc] * 1.2) : 0;
      fg.alpha = fg.age === dt ? Math.max(fg.alpha, 0.75) : follow(fg.alpha, lit, 0.05, 0.5 + 1.2 * S, dt);
      drawFig(fg, fg.alpha, true);
    }

    // ── the formula, bottom left, set like print: upright "sin", stacked fractions, italic x ──
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    let tx = 0, ty = 0, size = 0;
    const word = (s, slanted, style) => { g.font = slanted ? italic(size) : roman(size); g.fillStyle = style; g.fillText(s, tx, ty); tx += g.measureText(s).width; };
    // one term: sin, then the ratio (a whole number or a small stacked fraction), then the variable
    const sine = ([top, bottom], v, style) => {
      word('sin', false, style); tx += 0.16 * size * dpr;
      if (bottom === 1) { if (top !== 1) word(String(top), false, style); }
      else {
        g.font = roman(size * 0.66); g.fillStyle = style; g.textAlign = 'center';
        const wd = Math.max(g.measureText(String(top)).width, g.measureText(String(bottom)).width), mid = tx + wd / 2;
        g.fillText(String(top), mid, ty - 0.46 * size * dpr); g.fillText(String(bottom), mid, ty + 0.3 * size * dpr);
        g.fillRect(tx, Math.round(ty - 0.34 * size * dpr), wd, Math.max(1, Math.round(dpr * 0.8)));
        g.textAlign = 'left'; tx += wd + 0.1 * size * dpr;
      }
      word(v, true, style);
    };
    const left = 34 * dpr;
    size = 26; tx = left; ty = h - 44 * dpr;
    word('y', true, ink(0.9)); word('  =  ', false, ink(0.55));
    // the six strongest notes, lowest first; any more are just "⋯"
    const loud = active.filter(pc => this.amp[pc] > 0.05).sort((p, q) => this.amp[q] - this.amp[p]);
    const shown = loud.slice(0, 6).sort((p, q) => this.midi[p] - this.midi[q] || this.freq[p] - this.freq[q]);
    if (!shown.length) word('0', false, ink(0.5));
    shown.forEach((pc, i) => {
      if (i) word('  +  ', false, ink(0.4));
      const fl = Math.min(1, fresh(pc) * 1.3), x0 = tx;
      sine(this.rat[pc], 'x', rgba(blend(INK, NOTE_RGB[pc], fl), Math.min(1, 0.4 + 0.75 * this.amp[pc] + fl).toFixed(3)));
      // a short rule under the term in the note's tint ties it to its curve
      g.fillStyle = rgba(blend(TINT[pc], NOTE_RGB[pc], 0.35 + 0.65 * fl), Math.min(1, 0.35 + 0.65 * this.amp[pc] + fl).toFixed(3));
      g.fillRect(x0, Math.round(ty + 13 * dpr), tx - x0, Math.max(1, Math.round(1.5 * dpr)));
    });
    if (loud.length > 6) word('  +  ⋯', false, ink(0.4));
    if (fg && fg.alpha > 0.03) {
      const style = ink(Math.min(0.8, fg.alpha));
      size = 18; tx = left; ty = h - 100 * dpr;
      word('x', true, style); word('  =  ', false, style); sine([fg.a, 1], 't', style);
      word(',     ', false, style); word('y', true, style); word('  =  ', false, style); sine([fg.b, 1], 't', style);
    }
  },
};
