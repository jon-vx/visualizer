import { settings, fit, follow, makeQuality } from './shared.js';
import { harmony } from './harmony.js';

// Breezin’ — keep three different clocks. The sea rolls in 4/4, the light changes
// with the harmony, and the fine line overhead is free to play across the beat.
const TAU = Math.PI * 2;
const clamp = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const HOME = 81.5; // the recording's relaxed pulse (also counted in double time)

// Vote for a pulse using *pairs* of attacks up to a bar apart. This works across
// rests and offbeats. A run of sixteenths still has the same quarter-note spacing.
function tempo(hits, bpm) {
  let best = 0, next = bpm;
  for (let b = 66; b <= 108; b++) {
    let sum = 0;
    for (let i = 1; i < hits.length; i++) {
      for (let j = i - 1; j >= 0; j--) {
        const beats = (hits[i].t - hits[j].t) * b / 60, n = Math.round(beats);
        if (n > 4) break;
        if (n) sum += hits[i].w * hits[j].w * clamp(1 - Math.abs(beats - n) * 9);
      }
    }
    const score = sum / (1 + 0.012 * Math.abs(b - bpm) + 0.008 * Math.abs(b - HOME));
    if (score > best) { best = score; next = b; }
  }
  return best > 1 ? next : bpm;
}

function groove(m, dt, f) {
  m.time += dt;
  m.beat += dt * m.bpm / 60;
  const hits = m.hits;
  while (hits.length && m.time - hits[0].t > 5) hits.shift();
  if (f.onset) {
    const weight = 0.45 + f.attackStrength + 0.4 * f.low;
    m.glint = 0.5 + 0.5 * f.attackStrength + 0.45 * f.attackSharpness;
    // Nudge the rolling waves into phase, without jumping to every syncopation.
    const error = Math.round(m.beat) - m.beat;
    if (!hits.length || Math.abs(error) < 0.15) m.correction = error * (hits.length ? 0.24 * weight : 1);
    hits.push({ t: m.time, w: weight });
    if (hits.length >= 4 && m.time - hits[0].t > 2 && m.time > m.nextVote) {
      m.targetBpm = tempo(hits, m.bpm);
      m.nextVote = m.time + 0.32;
    }
  } else m.glint *= Math.exp(-dt / 0.105);
  if (!hits.length) m.targetBpm = HOME;
  m.bpm = follow(m.bpm, m.targetBpm, 1.6, 1.6, dt);
  const nudge = m.correction * (1 - Math.exp(-dt / 0.38));
  m.beat += nudge;
  m.correction -= nudge;
  m.bass = follow(m.bass, f.playing ? f.low * f.volume : 0, 0.055, 0.23, dt);
}

// In a band the single-pitch detector can hear the bass perfectly and miss
// the tune. Look for a prominent upper voice in the fast spectrum. Interpolate
// on the dB parabola so slides and vibrato aren't quantised to notes or FFT bins.
function voice(m, f, dt) {
  m.other = 0;
  m.solo = false;
  if (!f.playing) {
    if (m.gap > 0.5) m.reference = -150;
    return 0;
  }
  const db = f.spectrum, hz = f.binHz;
  m.presence = 1;
  if (!db || !hz) return f.hasPitch ? f.midi : 0;
  let top = -150, pitch = 0, best = -Infinity, level = -150, second = 0, runnerUp = -Infinity;
  for (let i = 1; i * hz < 1200; i++) top = Math.max(top, db[i]);
  m.reference = Math.max(top, m.reference - 3 * dt);
  // Keep the low strings too. A strummed triad can be nearly periodic at
  // a subharmonic, so check that the proposed fundamental is really there.
  const fundamental = f.pitchHz / hz;
  let alone = f.hasPitch && (!f.chord || f.clarity > 0.98 || harmony.count < 2) && db[Math.round(fundamental)] > top - 5;
  for (let i = Math.ceil(174 / hz); i * hz < 1350; i++) {
    const a = db[i - 1], b = db[i], c = db[i + 1];
    if (b < top - 23 || b <= a || b < c || !isFinite(a + c)) continue;
    const bin = i + 0.5 * (a - c) / (a + c - 2 * b);
    if (alone && b > top - 17) {
      const h = Math.round(bin / fundamental);
      if (Math.abs(bin - h * fundamental) > 0.65 || (h > 1 && b > top - 6)) alone = false;
    }
    const midi = 69 + 12 * Math.log2(bin * hz / 440);
    const pc = Math.round(midi) % 12;
    // Prefer peaks with their own overtones, especially when they also
    // register as a separate string. Discount partials of a much louder bass.
    let score = b + (Math.abs(f.noteMidi[pc] - midi) < 0.8 ? 4 * f.notes[pc] : 0);
    for (let h = 2; h <= 4; h++) {
      const overtone = db[Math.round(bin * h)];
      score += 2 * clamp((overtone - b + 27) / 15);
      const lower = db[Math.round(bin / h)];
      score -= 8 * clamp((lower - b - 4) / 12);
    }
    // Don't trade the sustain of a high note for the bass player's octave.
    if (f.bass && Math.abs(midi - f.bass - 12) < 0.65 && db[Math.round(bin / 2)] > b + 3) score -= 7;
    if (m.gap < 0.12) {
      score += 6 * clamp(1 - Math.abs(midi - m.pitch) / 1.8);
      score -= 4 * clamp((m.pitch - midi - 8) / 5);
    }
    if (score > best) {
      runnerUp = best; second = pitch;
      best = score; pitch = midi; level = b;
    } else if (score > runnerUp) { runnerUp = score; second = midi; }
  }
  if (alone) { m.solo = true; return f.midi; }
  // A close pair of strong fundamentals can open a second strand (double stops).
  const interval = Math.abs(second - pitch);
  if (runnerUp > best - 10 && interval > 2.4 && interval < 8.5 && best > top - 4) m.other = second;
  if (f.hasPitch && Math.abs(pitch - f.midi) < 0.6) return f.midi;
  m.presence = 0.18 + 0.82 * clamp((level - m.reference + 15) / 11);
  return best > top - 12 ? pitch : 0;
}

function melody(m, dt, f) {
  let pitch = voice(m, f, dt);
  // One stray peak (often the snare) mustn't wrench a phrase up an octave.
  if (pitch && Math.abs(pitch - m.pitch) > 0.8 && m.gap < 0.12) {
    const prev = m.candidate;
    m.candidate = pitch;
    if (Math.abs(pitch - prev) > 0.85) pitch = 0;
  } else m.candidate = pitch;
  const start = pitch > 0 && m.gap > 0.17;
  const picked = pitch > 0 && (start || Math.abs(pitch - m.pitch) > 0.85 || f.onset);
  m.gap = pitch ? 0 : m.gap + dt;
  if (pitch) { m.pitch = pitch; m.ink = m.presence * clamp(0.28 + f.volume); }
  const ink = m.gap < 0.055 ? m.ink : 0;
  m.strength = follow(m.strength, ink, 0.025, 0.065, dt);
  const y = 0.218 - 0.145 * Math.tanh((m.pitch - 64) / 14);
  m.y = start ? y : follow(m.y, y, 0.035, 0.035, dt);
  const split = pitch && m.other ? (pitch - m.other) * 0.008 : 0;
  m.split = follow(m.split, split, 0.085, 0.085, dt);
  if (m.strength > 0.01) m.lastInk = m.beat;
  m.trail.push({ beat: m.beat, y: m.y, strength: m.strength, split: m.split, picked });
  while (m.beat - m.trail[0].beat > 9) m.trail.shift();
}

// Zenith, middle sky, low sky, horizon, distant water and near water.
// D opens to apricot, Bm to rose, Em to sea green, G/A to violet and gold.
const D = [[12,42,83],[86,98,151],[249,125,118],[255,203,121],[206,104,113],[12,86,119]];
const Bm = [[24,18,66],[92,65,133],[216,91,143],[255,169,123],[177,93,135],[38,53,102]];
const Em = [[6,39,70],[41,110,139],[172,137,156],[255,196,143],[152,132,146],[5,99,116]];
const A = [[29,29,83],[112,79,153],[234,112,137],[255,189,103],[186,104,129],[24,77,123]];
// Give other chords intermediate shades. A root a fifth away travels nearly
// all the way to the opposite end, a chromatic passing chord only a little.
function skies(root, a, b) {
  return Array.from({ length: 12 }, (_, pc) => {
    const t = (1 - Math.cos((pc - root) * TAU / 12)) / 2;
    return a.map((colour, i) => colour.map((v, k) => mix(v, b[i][k], t)));
  });
}
const majorSkies = skies(2, D, A), minorSkies = skies(4, Em, Bm);

function lighting(m, dt, f) {
  // The shared chord vocabulary doesn't include slash chords. Remember the
  // bass under the chord for a moment. G over A can read as G, Dsus2 or Em7;
  // likewise D6 and Bm7 have exactly the same four pitch classes.
  let low = 0;
  for (let i = 0; i < 12; i++) {
    m.roots[i] = follow(m.roots[i], f.bass && f.bass % 12 === i ? 1 : 0, 0.18, 0.38, dt);
    if (m.roots[i] > m.roots[low]) low = i;
  }
  if (f.playing && !m.solo && f.chordRoot >= 0 && f.chordConfidence > 0.65) {
    const c = f.chroma;
    let root = f.chordRoot, minor = /^(min|m7|m6|dim)/.test(f.chordQuality);
    // The upper four notes of Dmaj9 can be heard as F#m7 or A6. Likewise
    // Gmaj7 is the top of Em9. Only supply a root when it's ringing too.
    if ((f.chord === 'F#m7' || f.chord === 'A6') && c[2] > 0.66 && c[1] > c[7] && c[6] > 0.45) {
      root = 2; minor = false;
    }
    if (f.chord === 'Gmaj7' && c[4] > 0.64 && c[7] > c[1]) { root = 4; minor = true; }
    if (m.roots[low] > 0.46) {
      if (low === 9 && c[2] > 0.38 && c[11] > 0.35 && c[7] > 0.19) { root = 9; minor = false; }
      if (low === 11 && c[11] > 0.48 && c[2] > 0.45 && c[6] > 0.33 && c[6] > c[7]) { root = 11; minor = true; }
    }
    const sky = (minor ? minorSkies : majorSkies)[root];
    if (m.pending !== sky) { m.pending = sky; m.wait = 0; }
    m.wait += dt;
    if (m.wait >= 0.16) m.sky = sky;
  } else m.wait = 0;
  const t = 0.3 + 0.28 * settings.smooth;
  for (let i = 0; i < m.light.length; i++) {
    for (let k = 0; k < 3; k++) m.light[i][k] = follow(m.light[i][k], m.sky[i][k], t, t, dt);
  }

  // Wide, sustained upper partials (strings, ringing chords). Let each bin
  // build up slowly and fall away quickly so a loud hi-hat doesn't fill the sky.
  let body = 0;
  if (f.playing && f.spectrum && f.binHz) {
    const threshold = Math.max(-90, Math.max(f.volume - 0.08, f.intensity) * 54 - 105) - f.boost;
    for (let i = Math.ceil(650 / f.binHz); i * f.binHz < 3100; i++) {
      const energy = clamp((f.spectrum[i] - threshold) / 13);
      m.held[i] = follow(m.held[i], energy, 0.18, 0.045, dt);
      body += m.held[i] ** 2;
    }
  } else m.held.fill(0);
  m.swell = follow(m.swell, clamp(body / 8), 0.38, 0.85, dt);
}

// Draw in units of 1/1000 of the height. The coast, fine cloud edges and print
// grain are made once at each resolution. Everything else moves with the music.
const SEA = 562;
const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
const blend = (a, b, t, shade) => rgb(a.map((v, i) => mix(mix(v, b[i], t), [4,17,52][i], shade)));
function gradient(g, y, end, ...colours) {
  const grad = g.createLinearGradient(0, y, 0, end);
  colours.forEach((c, i) => grad.addColorStop(i / (colours.length - 1), c));
  return grad;
}
function glow(g, x, y, r, colour) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, colour); grad.addColorStop(1, colour.slice(0, 7) + '00');
  g.fillStyle = grad; g.fillRect(x - r, y - r, r * 2, r * 2);
}
function random(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

function scenery(m, w, h) {
  const rand = random(76), layer = document.createElement('canvas');
  layer.width = m.g.canvas.width; layer.height = Math.ceil(h * (SEA + 2) / 1000);
  const g = layer.getContext('2d');
  g.scale(h / 1000, h / 1000);
  const x = m.sun, r = m.radius, y = SEA - 0.86 * r;
  const haze = g.createRadialGradient(x, y, r * 0.8, x, y, r * 3.9);
  haze.addColorStop(0, '#ffe279'); haze.addColorStop(0.18, '#ff975aab');
  haze.addColorStop(0.53, '#ff755e56'); haze.addColorStop(1, '#ff777000');
  g.fillStyle = haze; g.fillRect(0, 0, w, SEA);
  glow(g, x, y, r * 1.42, '#fff89a');
  g.beginPath(); g.arc(x, y, r, 0, TAU);
  g.fillStyle = gradient(g, y - r, SEA, '#fffde3', '#fff2ab', '#ffb555'); g.fill();
  // Gold dust high in the twilight.
  for (let i = 0; i < w / 8; i++) {
    const x = rand() * w, y = rand() * 330, r = 0.4 + rand() ** 4 * 1.3;
    g.fillStyle = `rgba(255,238,202,${(1 - y / 330) * (0.25 + rand() * 0.65)})`;
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    if (r > 1.45) glow(g, x, y, r * 5, '#ffe79c3a');
  }
  // Thin banks of cloud, in broken horizontal brush strokes.
  for (let i = 0; i < w / 45; i++) {
    const x = rand() * w, y = 328 + rand() * 217;
    const width = (70 + rand() * 340) * Math.min(1, w / 950), a = 2 + rand() * 15;
    if (Math.abs(x - m.sun) < m.radius && y < 490) continue;
    for (let j = 0; j < 22; j++) {
      const dy = rand() ** 2, left = x + (rand() - 0.5) * width * (1 - dy);
      g.fillStyle = dy < 0.12 ? '#ffdd9e4a' : j % 2 ? '#ff827535' : '#ffb78228';
      g.beginPath();
      g.ellipse(left, y - dy * a, width * (0.05 + rand() * 0.26), (0.4 + rand() * 1.9), -0.008, 0, TAU);
      g.fill();
    }
  }
  // Successive headlands dissolve into the haze towards the sun.
  function cape(right, length, height, colour, seed) {
    g.save();
    if (right) { g.translate(w, 0); g.scale(-1, 1); }
    g.beginPath(); g.moveTo(0, SEA + 1);
    for (let x = 0; x <= length; x++) {
      const u = x / length;
      let ridge = 0.79 + 0.19 * Math.sin(u * 10 + seed) + 0.061 * Math.sin(u * 24 - seed);
      for (let f = 1; f <= 32; f *= 2) ridge += 0.033 / f ** 0.8 * Math.sin(u * 54 * f + f * seed);
      g.lineTo(x, SEA - (height * ridge + rand() * 2.2) * (1 - u) ** 0.68);
    }
    g.lineTo(length, SEA + 1); g.fillStyle = colour; g.fill(); g.restore();
  }
  cape(false, w * 0.51, 109, '#b8536d54', 3);
  cape(true, w * 0.27, 86, '#aa486765', 7);
  cape(false, w * 0.39, 138, '#803d6887', 6);
  cape(true, w * 0.19, 70, '#533461ab', 5);
  cape(false, w * 0.28, 115, '#392e5be8', 9);
  cape(true, w * 0.09, 48, '#18244b', 12);
  cape(false, w * 0.19, 91, '#122449', 2);
  m.coast = layer;

  const tile = document.createElement('canvas');
  tile.width = tile.height = 192;
  const paper = tile.getContext('2d'), img = paper.createImageData(192, 192);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = rand() < 0.5 ? 255 : 0;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = rand() * 12;
  }
  paper.putImageData(img, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = g.createPattern(tile, 'repeat'); g.fillRect(0, 0, layer.width, layer.height);
  m.grain = m.g.createPattern(tile, 'repeat');
}

// Long, bowed streaks of light rise and fan apart as the strings swell.
function wind(m, w) {
  const g = m.g, s = m.swell, t = m.beat * 0.11;
  for (let i = 0; i < 2; i++) {
    g.save();
    if (i) { g.translate(w, 0); g.scale(-1, 1); }
    const y = 370 - i * 14 - 58 * s + 27 * Math.sin(t + i * 4);
    const length = w * (0.58 - 0.19 * i + 0.09 * s);
    for (let j = 0; j < 18; j++) {
      const u = j / 18, end = length * (1 - 0.66 * u);
      const startY = y - u * (68 + 70 * s);
      const endY = 391 - 39 * i - u * 48 - s * 32;
      const mid = startY + 68 * Math.cos(t + i * 2.8 + u) - 12;
      g.beginPath(); g.moveTo(0, startY);
      g.bezierCurveTo(end * 0.4, mid, end * 0.48, endY, end, endY);
      g.bezierCurveTo(end * 0.5, endY - 7, end * 0.38, mid - 14, 0, startY - (j % 4 ? 10 : 19));
      g.fillStyle = j % 5 ? '#ffb89b' : '#ffe3ae';
      g.globalAlpha = (1 - u) * (0.045 + s * 0.14) * (j % 5 ? 1 : 1.7); g.fill();
    }
    g.restore();
  }
}

function sunset(m, w) {
  const g = m.g;
  const [top, mid, low, rim] = m.light;
  const sky = g.createLinearGradient(0, 0, 0, SEA);
  sky.addColorStop(0, rgb(top)); sky.addColorStop(0.48, rgb(mid));
  sky.addColorStop(0.79, rgb(low)); sky.addColorStop(1, rgb(rim));
  g.fillStyle = sky; g.fillRect(0, 0, w, SEA + 1);
  wind(m, w);
  g.drawImage(m.coast, 0, 0, w, m.coast.height * 1000 / g.canvas.height);
}

// Rows of waves travel towards the listener, getting wider and further apart
// in perspective. Keep the same crest and flecks of sunlight as a row advances.
function ocean(m, w) {
  const g = m.g, [,,,rim,far,near] = m.light;
  const beat = m.beat, roll = beat / 2, sun = m.sun;
  const flash = settings.punch * m.glint, scale = Math.min(1, w / 950);
  g.fillStyle = rgb(far); g.fillRect(0, SEA, w, 1000 - SEA);
  const rows = 31, steps = Math.ceil(w / 12);
  for (let row = 0; row <= rows + 3; row++) {
    const id = row - Math.floor(roll);
    const z = (id + roll) / rows, depth = z ** 2.35;
    const y = SEA + 438 * depth, t = beat * 0.72 + id * 76.3;
    const height = (2 + depth * 31) * (0.8 + 0.5 * m.bass + 0.1 * Math.cos(beat * TAU));
    const freq = 1 / (22 + z * 66);
    const crest = x => {
      const a = (x - sun) * freq;
      return y + height * (0.67 * Math.sin(a + t * 0.51)
        + 0.24 * Math.sin(a * 2.1 - t * 0.72) + 0.09 * Math.sin(a * 4.7 + t));
    };
    const center = sun + (12 + depth * 140) * Math.sin(t * 1.2) * scale;
    const spread = m.radius * (1.32 + depth * 1.8);
    const shade = clamp(0.02 + z * (0.33 + 0.23 * Math.sin(4.6 * id)) + depth * 0.34);
    const base = blend(far, near, clamp(z * 1.5), shade);
    const wash = g.createLinearGradient(center - spread, 0, center + spread, 0);
    wash.addColorStop(0, base);
    wash.addColorStop(0.5, blend(rim, near, clamp(z * 1.13), shade * 0.85));
    wash.addColorStop(1, base);
    g.beginPath(); g.moveTo(0, crest(0));
    for (let i = 1; i <= steps; i++) g.lineTo(i * 12, crest(i * 12));
    g.lineTo(w + 12, y + height * 4 + 8); g.lineTo(0, y + height * 4 + 8);
    g.fillStyle = wash; g.fill();

    const rand = random(1 + ((id + 100000) * 23893 % 104729));
    // Broken crests away from the sun carry the reflected sky colours.
    for (let i = 0; i < w / (35 + 76 * depth); i++) {
      const x = rand() * (w + 200) - 100 + 28 * Math.sin(t + i * 2);
      const len = (24 + rand() * 170) * (0.24 + depth);
      const a = crest(x), b = crest(x + len), mid = crest(x + len * 0.5);
      const d = height * (0.08 + rand() * 0.35);
      g.beginPath(); g.moveTo(x, a);
      g.quadraticCurveTo(x + len / 2, mid * 2 - (a + b) * 0.5, x + len, b);
      g.quadraticCurveTo(x + len * 0.54, mid * 2 - (a + b) * 0.5 + d, x, a);
      g.fillStyle = i % 4 ? '#7ad4dd' : '#ffcf96';
      g.globalAlpha = 0.06 + rand() * 0.34 + (i % 4 ? 0 : 0.38 * flash); g.fill();
    }
    // The sun path breaks into hundreds of small, individually moving glints.
    const sparkle = random(1 + ((id + 100000) * 39251 % 104729));
    for (let i = 0; i < 25; i++) {
      const u = sparkle() * 2 - 1, twinkle = 0.5 + 0.5 * Math.sin(t * 2.3 + i * 19);
      const x = center + u * (spread * 0.89 + 18) + (7 + z * 13) * Math.cos(i - t);
      const v = crest(x) + sparkle() * (2.4 + height * 0.77);
      const light = clamp(1.24 - Math.abs(u) - depth * 0.63 + (twinkle - 0.5) * 0.73);
      const len = scale * (6 + sparkle() ** 2 * 39) * (0.6 + z) * (0.48 + light);
      const size = (0.47 + sparkle() * (1.1 + 3.2 * depth)) * (1 + flash * twinkle);
      if (light < 0.03) continue;
      g.globalAlpha = clamp(light * (0.81 + flash));
      g.fillStyle = light > 0.66 ? '#fffac9' : light > 0.36 ? '#ffbc60' : '#ff7360';
      g.beginPath(); g.moveTo(x - len, v); g.lineTo(x, v - size);
      g.lineTo(x + len, v); g.lineTo(x - len * 0.28, v + size); g.fill();
    }
    g.globalAlpha = 1;
  }
}

// A small sloop for scale. Its wake and broken reflection move with the hull.
function boat(m, w) {
  const g = m.g, b = m.beat, x = w * (0.294 + 0.043 * Math.sin(b * 0.03));
  const y = 663 + 3 * Math.sin(b * Math.PI), scale = Math.min(1.16, w / 810);
  g.save(); g.translate(x, y); g.scale(scale, scale);
  for (let j = 0; j < 34; j++) {
    const dx = (4 + j * 0.44) * Math.sin(j * 16 + b), z = j * 2.9;
    const len = (1.25 + Math.sin(j * 43 + b * 0.8) * 0.66) * (24 - j * 0.55);
    g.fillStyle = j < 4 ? '#11184488' : j % 3 ? '#ffae705c' : '#fff8bc7a';
    g.beginPath(); g.moveTo(dx - len, z); g.lineTo(dx, z - 1.6);
    g.lineTo(dx + len, z); g.lineTo(dx - 4, z + 1); g.fill();
  }
  g.fillStyle = '#ffedc686';
  g.beginPath(); g.moveTo(-137, 4); g.lineTo(-34, 0); g.lineTo(47, -1); g.lineTo(-38, 2); g.fill();
  g.rotate(0.035 * Math.sin(b * Math.PI + 0.8));
  g.fillStyle = '#101633';
  g.beginPath(); g.moveTo(-41, -10); g.quadraticCurveTo(2, -8, 45, -14);
  g.quadraticCurveTo(33, 1, 20, 1); g.lineTo(-31, 1); g.closePath(); g.fill();
  g.fillRect(-3, -122, 1.8, 114);
  g.beginPath(); g.moveTo(-16, -7); g.lineTo(-9, -16); g.lineTo(7, -17); g.lineTo(15, -9); g.fill();
  g.fillStyle = '#ffb979'; g.fillRect(-7, -14, 5, 2); g.fillRect(1, -14, 5, 2);
  g.beginPath(); g.moveTo(-41, -10); g.lineTo(-3, -119); g.lineTo(43, -13);
  g.strokeStyle = '#182146a0'; g.lineWidth = 0.7; g.stroke();
  // The mainsail is in shadow, the jib catches the last direct light.
  g.beginPath(); g.moveTo(-5, -113); g.quadraticCurveTo(-39, -65, -38, -24);
  g.lineTo(-5, -20); g.fillStyle = gradient(g, -113, -20, '#fff6be', '#ffbf7f', '#ea6154'); g.fill();
  g.beginPath(); g.moveTo(-5, -113); g.quadraticCurveTo(-15, -57, -5, -20);
  g.fillStyle = '#81324f55'; g.fill();
  g.beginPath(); g.moveTo(0, -108); g.quadraticCurveTo(29, -57, 38, -17);
  g.quadraticCurveTo(24, -24, 0, -21); g.quadraticCurveTo(11, -48, 0, -108);
  g.fillStyle = gradient(g, -99, -17, '#fffbd3', '#ffe395', '#ffac5e'); g.fill();
  g.strokeStyle = '#fff8cfa1'; g.lineWidth = 0.8;
  g.beginPath(); g.moveTo(-33, -54); g.lineTo(-5, -50); g.moveTo(-22, -80); g.lineTo(-5, -77);
  g.moveTo(5, -45); g.lineTo(29, -42); g.moveTo(-33, -7); g.lineTo(36, -10); g.stroke();
  g.fillStyle = '#da4742'; g.beginPath(); g.moveTo(-4, -121); g.lineTo(-24, -118); g.lineTo(-4, -114); g.fill();
  g.restore();
}

// The right tip is the pitch now. Comb older samples into a brushstroke,
// widening the window with age. Keep small bends inside the larger gesture.
function ribbon(m, w) {
  const g = m.g, trail = m.trail, span = 2.6 + 6 * settings.smooth;
  if (m.beat - m.lastInk > span) return;
  const end = w * 0.844, points = [];
  let from = trail.length - 1, to = from;
  for (let i = trail.length - 1; i >= 0; i--) {
    const p = trail[i], age = m.beat - p.beat, u = age / span;
    const x = end - age * w * 0.141;
    if (u >= 1 || x < -20) break;

    const reach = 0.03 + 0.23 * Math.min(age * 3, 1) + 0.19 * u;
    while (from > 0 && p.beat - trail[from - 1].beat < reach) from--;
    while (to > i && trail[to].beat - p.beat > reach) to--;
    let y = 0, mass = 0, weight = 0, split = 0, accent = 0;
    for (let j = from; j <= to; j++) {
      const q = trail[j], k = (1 - ((p.beat - q.beat) / reach) ** 2) ** 2;
      weight += k; mass += q.strength * k;
      y += q.y * q.strength * k; split += q.split * k;
      if (q.picked) accent = Math.max(accent, clamp(1 - Math.abs(p.beat - q.beat) * 14));
    }
    y = mass > 0.001 ? y / mass : p.y;
    const detail = Math.tanh((p.y - y) * 330) * 1.9;
    const breeze = Math.sin(age * 1.48 + m.beat * 0.35);
    y = y * 1000 + detail + (26 + 17 * m.swell) * (1 - Math.exp(-age)) * breeze;
    const amp = Math.sqrt(mass / weight) * (1 - u ** 3) * (1 - Math.exp(-age * 10));
    const curl = (29 + 22 * m.swell) * Math.sin(age * 2.42 - m.beat * 0.42);
    points.push({ x, y, d: amp * (curl + split * 1000 / weight), amp, accent });
  }
  if (points.length < 2) return;
  const stroke = g.createLinearGradient(end, 0, end - span * w * 0.141, 0);
  stroke.addColorStop(0, '#ffffe4'); stroke.addColorStop(0.23, '#ffe299');
  stroke.addColorStop(0.5, '#ff9a74'); stroke.addColorStop(0.8, '#ff93b4c4');
  stroke.addColorStop(1, '#ff93b400');
  g.fillStyle = stroke;
  function band(k, width, alpha, attack = 0) {
    g.beginPath();
    for (const p of points) g.lineTo(p.x, p.y + k * p.d - (width + attack * p.accent) * p.amp);
    for (let i = points.length - 1; i >= 0; i--) {
      const p = points[i];
      g.lineTo(p.x, p.y + k * p.d + (width + attack * p.accent) * p.amp);
    }
    g.globalAlpha = alpha; g.fill();
  }
  band(0, 15, 0.04); band(0, 7, 0.11); band(0, 3.5, 0.25);
  for (let j = 1; j <= 9; j++) band((j / 9) ** 1.5, 1.75, 0.48 - 0.04 * j);
  band(1, 0.8, 0.68); band(0.79, 0.55, 0.45); band(-0.34, 0.85, 0.7);
  band(0, 1.7, 1, settings.punch * 3.9);
  const y = points[0].y, size = 5.8 + settings.punch * harmony.hit * 5;
  g.globalAlpha = m.strength;
  glow(g, end, y, 8 * size, '#ff9358cc'); glow(g, end, y, 3 * size, '#fff09d');
  g.fillStyle = '#fffce4'; g.beginPath(); g.arc(end, y, size * 0.72, 0, TAU); g.fill();
  g.globalAlpha = 1;
}

export default {
  name: 'Breezin’',
  init(c) {
    this.g = c.getContext('2d', { desynchronized: true, alpha: false });
    this.quality = makeQuality();
    this.time = this.beat = this.correction = this.nextVote = this.bass = this.glint = 0;
    this.bpm = this.targetBpm = HOME;
    this.hits = [];
    this.trail = [];
    this.lastInk = -Infinity;
    this.roots = new Float32Array(12);
    this.held = new Float32Array(1024);
    this.light = D.map(c => [...c]); this.sky = D;
    this.swell = this.split = 0; this.reference = -150;
    this.gap = 1; this.pitch = this.candidate = this.strength = 0; this.y = 0.22;
  },
  draw(dt, f) {
    groove(this, dt, f);
    melody(this, dt, f);
    lighting(this, dt, f);

    const g = this.g, c = g.canvas;
    fit(c, this.q = this.quality.step(dt));
    if (!c.width || !c.height) return;
    const h = c.height, w = c.width * 1000 / h;
    if (this.w !== w || this.h !== h) {
      this.w = w; this.h = h;
      this.sun = w * 0.643; this.radius = Math.min(104, w * 0.153);
      scenery(this, w, h);
    }
    g.setTransform(h / 1000, 0, 0, h / 1000, 0, 0);
    sunset(this, w);
    ocean(this, w);
    boat(this, w);
    ribbon(this, w);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = this.grain; g.fillRect(0, h * SEA / 1000, c.width, h);
  },
};
