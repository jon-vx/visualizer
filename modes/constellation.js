import { settings, follow, fit, makeQuality } from './shared.js';
import { harmony, NOTE_RGB } from './harmony.js';

// Constellation: the companion to Ink, for the same jazz ballads. Ink shows the feeling,
// this shows the harmony itself. Same notes, same colours, same tension reading.
// The sky is a lattice of stars (a Tonnetz): every star is a note name. Step right = up a
// fifth, up-right = up a major third, up-left = up a minor third. So:
//   a new note        ← its star flares at once and a ring runs out from it
//   a held note       ← the star stays lit while the note rings
//   a chord           ← neighbouring stars join with lines; three that make a triad fill in as a
//                       glowing triangle (pointing up = major, pointing down = minor)
//   tension           ← notes that clash (semitone, tritone) sit far apart: a thin pale thread
//                       stretches between them, the sky cools and the stars twinkle harder
//   resolution        ← a warm wash spreads from the chord and one slow ring runs out
//   moving harmony    ← the view glides after the chord, so a tune that travels through keys
//                       travels across the sky (the far stars drift by more slowly)
//   melody            ← single notes leave a fading trail from star to star
//   every attack      ← the lit stars swell, and the ones struck again flare and ring
//   glide speed       ← smoothing slider.  flare size ← punch slider

const SQ = Math.sqrt(3) / 2;
const pcAt = (i, j) => (((7 * i + 4 * j) % 12) + 12) % 12;   // which note name a star is
const NEIGHBOURS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const CLASH = new Set([1, 6, 11]);                           // semitones apart that pull against each other
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
// repeatable random 0..1 from two whole numbers
const rnd = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };

export default {
  name: 'Constellation (jazz ballad)',
  init(c) {
    this.g = c.getContext('2d', { desynchronized: true, alpha: false });
    // one soft glow picture per note colour, stamped wherever a star shines
    this.glow = NOTE_RGB.map(col => {
      const s = document.createElement('canvas'); s.width = s.height = 256;
      const g = s.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.08, rgba(col, 0.75)); gr.addColorStop(0.22, rgba(col, 0.28));
      gr.addColorStop(0.5, rgba(col, 0.07)); gr.addColorStop(1, rgba(col, 0));
      g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
      return s;
    });
    this.time = 0;
    this.quality = makeQuality();   // fewer pixels if frames start arriving late
    this.cam = { x: 0, y: 0 }; this.focus = { x: 0, y: 0 };
    this.star = new Array(12).fill(null);   // which star (i, j) each sounding note name is using
    this.rings = [];                        // { x, y (lattice), age, amp, pc }
    this.trail = [];                        // melody: { a, b (stars), age, pc }
    this.lastStar = null; this.lastRelease = 0;
  },
  // star position in lattice units
  pos(i, j) { return [i + j * 0.5, j * SQ]; },
  // the star of note name pc nearest to a point (lattice units)
  nearest(pc, x, y) {
    const j0 = Math.round(y / SQ), i0 = Math.round(x - j0 * 0.5);
    let best = null, bd = 1e9;
    for (let j = j0 - 4; j <= j0 + 4; j++) for (let i = i0 - 6; i <= i0 + 6; i++) {
      if (pcAt(i, j) !== pc) continue;
      const [px, py] = this.pos(i, j), d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd) { bd = d; best = { i, j }; }
    }
    return best;
  },
  draw(dt, f) {
    const g = this.g, c = g.canvas, H = harmony, S = settings.smooth, P = settings.punch;
    fit(c, this.q = this.quality.step(dt));
    const w = c.width, h = c.height, dpr = h / innerHeight || 1;
    const unit = Math.min(h / 4.3, w / 6.6);  // distance between neighbouring stars, in pixels
    this.time += dt;
    const T = H.tension, time = this.time;

    // ── which star each sounding note uses: the one closest to the notes already lit ──
    let cx = 0, cy = 0, cw = 0;
    for (let pc = 0; pc < 12; pc++) {
      if (H.note[pc] < 0.01 && !H.on[pc]) { if (H.age[pc] > 1.5) this.star[pc] = null; continue; }
      if (this.star[pc]) { const [x, y] = this.pos(this.star[pc].i, this.star[pc].j); cx += x * H.note[pc]; cy += y * H.note[pc]; cw += H.note[pc]; }
    }
    const ax = cw > 0 ? cx / cw : this.focus.x, ay = cw > 0 ? cy / cw : this.focus.y;
    let single = 0;
    for (let pc = 0; pc < 12; pc++) {
      if (!H.on[pc] && (this.star[pc] || H.note[pc] < 0.01)) continue;
      // a note that's still lit keeps its star; a new one takes the nearest free copy
      if (!this.star[pc] || H.note[pc] < 0.05 || H.on[pc] && H.age[pc] === 0 && !this.star[pc]) this.star[pc] = this.nearest(pc, ax, ay);
      if (H.on[pc]) {
        const st = this.star[pc] || (this.star[pc] = this.nearest(pc, ax, ay)), [x, y] = this.pos(st.i, st.j);
        this.rings.push({ x, y, age: 0, amp: H.strike[pc], pc });
        single = pc + 1;
        // melody trail: from the last new star to this one
        if (this.lastStar && H.count <= 2 && (this.lastStar.i !== st.i || this.lastStar.j !== st.j)) this.trail.push({ a: this.lastStar, b: st, age: 0, pc });
        this.lastStar = st;
      }
    }
    // struck again while it rings (the same chord strummed twice): a smaller ring from each star
    if (f.onset) for (let pc = 0; pc < 12; pc++) if (!H.on[pc] && this.star[pc] && f.notes[pc] > 0 && H.age[pc] > 0.12) {
      const [x, y] = this.pos(this.star[pc].i, this.star[pc].j);
      this.rings.push({ x, y, age: 0, amp: 0.7 * H.hit, pc });
    }
    // where the chord is now, and the view gliding after it
    cx = 0; cy = 0; cw = 0;
    for (let pc = 0; pc < 12; pc++) if (this.star[pc] && H.note[pc] > 0.01) { const [x, y] = this.pos(this.star[pc].i, this.star[pc].j); cx += x * H.note[pc]; cy += y * H.note[pc]; cw += H.note[pc]; }
    if (cw > 0) { this.focus.x = follow(this.focus.x, cx / cw, 0.5, 0.5, dt); this.focus.y = follow(this.focus.y, cy / cw, 0.5, 0.5, dt); }
    const glide = 0.6 + 2 * S;
    this.cam.x = follow(this.cam.x, this.focus.x + 0.25 * Math.sin(time * 0.05), glide, glide, dt);
    this.cam.y = follow(this.cam.y, this.focus.y + 0.2 * Math.sin(time * 0.037 + 1), glide, glide, dt);
    const X = x => w / 2 + (x - this.cam.x) * unit, Y = y => h / 2 - (y - this.cam.y) * unit;

    // ── the night: warm at rest, cold under tension ──
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    const mix = (a, b) => Math.round(a + (b - a) * T);
    const bg = g.createRadialGradient(w / 2, h * 0.55, 0, w / 2, h * 0.55, Math.hypot(w, h) * 0.6);
    bg.addColorStop(0, `rgb(${mix(20, 7)},${mix(13, 13)},${mix(16, 30)})`);
    bg.addColorStop(0.6, `rgb(${mix(9, 3)},${mix(6, 6)},${mix(9, 16)})`);
    bg.addColorStop(1, 'rgb(2,2,4)');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);

    // far stars: two layers that drift slower than the lattice, twinkling (harder under tension)
    for (let layer = 0; layer < 2; layer++) {
      const par = layer ? 0.45 : 0.2, tile = unit * (layer ? 2.2 : 1.6);
      const ox = this.cam.x * unit * par, oy = -this.cam.y * unit * par;
      const i0 = Math.floor((ox - w / 2) / tile), i1 = Math.floor((ox + w / 2) / tile);
      const j0 = Math.floor((oy - h / 2) / tile), j1 = Math.floor((oy + h / 2) / tile);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = 0; k < 6; k++) {
        const a = i * 7 + k * 31 + layer * 101, b = j * 13 + k * 17;
        const x = (i + rnd(a, b)) * tile - ox + w / 2, y = (j + rnd(b, a + 5)) * tile - oy + h / 2;
        const tw = 0.6 + 0.4 * Math.sin(time * (0.6 + 2.2 * rnd(a + 1, b)) * (1 + 2 * T) + rnd(a, b + 9) * 6.28);
        g.globalAlpha = (0.12 + 0.5 * rnd(a + 2, b + 2) ** 2) * tw * (layer ? 1 : 0.7);
        g.fillStyle = rnd(a + 3, b) > 0.7 ? '#ffe9c9' : '#cfdcff';
        const r = (0.5 + rnd(a + 4, b) * (layer ? 1.0 : 0.6)) * dpr;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
    }

    // ── the lattice: faint lines and a faint coloured dot for every star ──
    const jA = Math.floor((this.cam.y - h / 2 / unit) / SQ) - 1, jB = Math.ceil((this.cam.y + h / 2 / unit) / SQ) + 1;
    const span = w / 2 / unit + 1.5;
    g.globalAlpha = 1; g.lineWidth = dpr; g.strokeStyle = `rgba(190,205,255,${0.035 + 0.02 * H.level})`;
    g.beginPath();
    for (let j = jA; j <= jB; j++) {
      const iA = Math.floor(this.cam.x - span - j * 0.5), iB = Math.ceil(this.cam.x + span - j * 0.5);
      for (let i = iA; i <= iB; i++) {
        const [x, y] = this.pos(i, j), sx = X(x), sy = Y(y);
        g.moveTo(sx, sy); g.lineTo(X(x + 1), sy);
        g.moveTo(sx, sy); g.lineTo(X(x + 0.5), Y(y + SQ));
        g.moveTo(sx, sy); g.lineTo(X(x - 0.5), Y(y + SQ));
      }
    }
    g.stroke();
    const swell = 1 + 0.3 * H.hit;
    g.globalCompositeOperation = 'lighter';
    for (let j = jA; j <= jB; j++) {
      const iA = Math.floor(this.cam.x - span - j * 0.5), iB = Math.ceil(this.cam.x + span - j * 0.5);
      for (let i = iA; i <= iB; i++) {
        const pc = pcAt(i, j), [x, y] = this.pos(i, j), sx = X(x), sy = Y(y), lv = H.note[pc];
        g.globalAlpha = 0.24; g.fillStyle = rgba(NOTE_RGB[pc], 1);
        g.beginPath(); g.arc(sx, sy, 1.4 * dpr, 0, 6.2832); g.fill();
        // every copy of a sounding note glows a little: the chord echoes across the sky
        const st = this.star[pc];
        if (lv > 0.01 && !(st && st.i === i && st.j === j)) {
          const r = unit * (0.16 + 0.22 * lv) * swell;
          g.globalAlpha = Math.min(1, 0.3 * lv + 0.08); g.drawImage(this.glow[pc], sx - r, sy - r, 2 * r, 2 * r);
        }
      }
    }

    // ── the chord itself ──
    const lit = [];
    for (let pc = 0; pc < 12; pc++) if (this.star[pc] && H.note[pc] > 0.006) {
      const st = this.star[pc], [x, y] = this.pos(st.i, st.j);
      lit.push({ pc, i: st.i, j: st.j, x: X(x), y: Y(y), lv: Math.min(1, H.note[pc] * 1.3), flash: H.pulse[pc] });
    }
    // a haze of each lit star's colour hangs round the chord
    for (const s of lit) {
      const r = unit * (1.5 + 0.5 * s.lv);
      g.globalAlpha = 0.1 + 0.2 * s.lv + 0.15 * s.flash; g.drawImage(this.glow[s.pc], s.x - r, s.y - r, 2 * r, 2 * r);
    }
    const joined = (a, b) => NEIGHBOURS.some(([di, dj]) => a.i + di === b.i && a.j + dj === b.j);
    // triangles: three stars that all touch = a triad
    for (let a = 0; a < lit.length; a++) for (let b = a + 1; b < lit.length; b++) for (let d = b + 1; d < lit.length; d++) {
      const A = lit[a], B = lit[b], D = lit[d];
      if (!(joined(A, B) && joined(B, D) && joined(A, D))) continue;
      const lv = Math.min(A.lv, B.lv, D.lv), mx = (A.x + B.x + D.x) / 3, my = (A.y + B.y + D.y) / 3;
      const gr = g.createRadialGradient(mx, my, 0, mx, my, unit * 0.75);
      const col = [0, 1, 2].map(k => Math.round((NOTE_RGB[A.pc][k] + NOTE_RGB[B.pc][k] + NOTE_RGB[D.pc][k]) / 3));
      gr.addColorStop(0, rgba(col, 0.62)); gr.addColorStop(1, rgba(col, 0.2));
      g.globalAlpha = Math.min(1, lv * (0.8 + 0.3 * H.hit) + 0.08); g.fillStyle = gr;
      g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.lineTo(D.x, D.y); g.closePath(); g.fill();
    }
    // lines between neighbours; pale threads between notes that clash
    g.lineCap = 'round';
    for (let a = 0; a < lit.length; a++) for (let b = a + 1; b < lit.length; b++) {
      const A = lit[a], B = lit[b], lv = Math.min(A.lv, B.lv);
      if (joined(A, B)) {
        const gr = g.createLinearGradient(A.x, A.y, B.x, B.y);
        gr.addColorStop(0, rgba(NOTE_RGB[A.pc], 1)); gr.addColorStop(1, rgba(NOTE_RGB[B.pc], 1));
        g.strokeStyle = gr;
        g.globalAlpha = 0.22 * lv; g.lineWidth = 9 * dpr * swell; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
        g.globalAlpha = Math.min(1, 0.9 * lv + 0.1); g.lineWidth = 2 * dpr; g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
      } else if (CLASH.has(Math.abs(A.pc - B.pc))) {
        // a thread pulled tight: it trembles
        const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        const k = Math.sin(time * 9 + A.pc * 3 + B.pc) * unit * 0.035 * (0.4 + T);
        g.strokeStyle = 'rgba(205,225,255,1)'; g.globalAlpha = 0.26 * lv; g.lineWidth = 1.1 * dpr;
        g.beginPath(); g.moveTo(A.x, A.y); g.quadraticCurveTo(mx - ((B.y - A.y) / len) * k, my + ((B.x - A.x) / len) * k, B.x, B.y); g.stroke();
      }
    }
    // melody trail
    this.trail = this.trail.filter(s => (s.age += dt) < 3);
    for (const s of this.trail) {
      const [x0, y0] = this.pos(s.a.i, s.a.j), [x1, y1] = this.pos(s.b.i, s.b.j);
      g.strokeStyle = rgba(NOTE_RGB[s.pc], 1); g.globalAlpha = 0.55 * Math.exp(-s.age / 0.9); g.lineWidth = 1.6 * dpr;
      // draws itself from the old star to the new one in a tenth of a second
      const k = Math.min(1, s.age / 0.1);
      g.beginPath(); g.moveTo(X(x0), Y(y0)); g.lineTo(X(x0 + (x1 - x0) * k), Y(y0 + (y1 - y0) * k)); g.stroke();
    }
    // the lit stars: glow, flare, white core
    for (const s of lit) {
      const r = unit * (0.36 + 0.5 * s.lv + (0.25 + 0.55 * P) * s.flash) * swell;
      g.globalAlpha = Math.min(1, 0.35 + 0.65 * s.lv + s.flash); g.drawImage(this.glow[s.pc], s.x - r, s.y - r, 2 * r, 2 * r);
      if (s.flash > 0.05) { const r2 = r * 0.55; g.globalAlpha = Math.min(1, s.flash * 1.2); g.drawImage(this.glow[s.pc], s.x - r2, s.y - r2, 2 * r2, 2 * r2); }
      g.globalAlpha = Math.min(1, 0.3 * s.lv + s.flash + 0.2); g.fillStyle = '#fff';
      g.beginPath(); g.arc(s.x, s.y, (1.6 + 1.2 * s.lv + 3 * s.flash) * dpr, 0, 6.2832); g.fill();
    }
    // rings from new notes; one wide warm ring when tension lets go
    if (H.release > this.lastRelease + 0.2) this.rings.push({ x: this.focus.x, y: this.focus.y, age: 0, amp: 1, pc: -1 });
    this.lastRelease = H.release;
    this.rings = this.rings.filter(r => (r.age += dt) < (r.pc < 0 ? 2.5 : 0.9));
    for (const r of this.rings) {
      const wide = r.pc < 0, rad = unit * (wide ? 0.2 + 2.6 * (1 - Math.exp(-r.age * 1.1)) : 0.1 + 0.8 * (1 - Math.exp(-r.age * 3.2)));
      g.strokeStyle = wide ? 'rgba(255,214,160,1)' : rgba(NOTE_RGB[r.pc], 1);
      g.globalAlpha = (wide ? 0.3 : 0.55) * r.amp * Math.exp(-r.age * (wide ? 1.4 : 4)); g.lineWidth = (wide ? 2 : 1.5) * dpr;
      g.beginPath(); g.arc(X(r.x), Y(r.y), rad, 0, 6.2832); g.stroke();
    }
    if (H.release > 0.02) { // warm wash
      const gr = g.createRadialGradient(X(this.focus.x), Y(this.focus.y), 0, X(this.focus.x), Y(this.focus.y), unit * 3.2);
      gr.addColorStop(0, 'rgba(255,196,130,0.16)'); gr.addColorStop(1, 'rgba(255,196,130,0)');
      g.globalAlpha = H.release; g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    // dark corners
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    const vg = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.56);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)');
    g.fillStyle = vg; g.fillRect(0, 0, w, h);
  },
};
