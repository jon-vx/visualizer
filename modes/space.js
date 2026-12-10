import { settings, follow, fit, makeQuality } from './shared.js';
import { harmony, fifths, NOTE_COLOUR } from './harmony.js';

// Deep space: slow, wide and dark, for long sustained notes and big swells.
// A dark world hangs in the middle of a drifting nebula with a ring of light (a corona) round
// it. The 12 note names sit round that ring in circle-of-fifths order, C at the top.
// What drives what, fastest first:
//   every attack      ← the pale halo round the world brightens and the stars sparkle a little
//                       (same frame the attack is heard). Never the whole screen.
//   a new note        ← its part of the corona flares in the note's colour at once, and an arc
//                       of light leaves it and sails slowly outward
//   a held note       ← its part of the corona stays lit, with long streamers, for as long as
//                       the note rings, and fades as the note fades. Clouds near it catch the light.
//   melody            ← a clear single note draws an aurora ribbon that drifts off to the left:
//                       higher note = higher up. A bend bends the ribbon, vibrato makes it wave
//                       and shimmer. The note's light on the corona also slides round with the bend.
//   loudness          ← the halo and the world swell a little
//   how hard you've been playing (slow) ← how fast we travel through the stars and clouds
//   the notes lately (slow)             ← the nebula takes on their colour
//   tension           ← the streamers get ragged; when it resolves one wide warm ring runs out
//   how long light lingers (arcs, ribbon, colour) ← smoothing slider
//   size of flares, arcs and sparkle              ← punch slider

const NEB_H = 300;    // nebula picture, pixels top to bottom (it's soft, so it's drawn small and stretched)
const PROF = 64;      // corona colour, this many steps round the ring
const TRAIL = 512;    // ribbon memory, in samples
const RATE = 32;      // ribbon samples per second (512 / 32 = 16 s of memory)
const SPEED = 0.15;   // how fast the ribbon drifts left, in screen heights per second
const PULSES = 8;     // arcs of light in flight at once
const SEMI = 0.024;   // ribbon: screen heights per semitone
const TAU = Math.PI * 2;

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// soft random field
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
`;
// the clouds: drawn small into a picture, the main shader stretches it over the screen
const NEBULA = HEAD + `
uniform vec2 res, drift; uniform float time; uniform vec3 tint;
float fbm(vec2 p) {
  float a = 0.5, s = 0.;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}
void main() {
  vec2 p = (uv - 0.5) * vec2(res.x / res.y, 1.);
  vec2 q = p * 1.5 + drift;
  // clouds folded through themselves: slow, never repeats
  vec2 w = vec2(fbm(q + vec2(0., time * 0.013)), fbm(q + vec2(5.2, 1.3) - vec2(time * 0.010, 0.)));
  float d = fbm(q + 2.4 * w + vec2(1.7, 9.2));
  float lanes = fbm(q * 2.3 - 1.6 * w + 3.1);            // dark dust lanes
  float dens = smoothstep(0.42, 0.82, d) * (0.25 + 0.75 * smoothstep(0.32, 0.64, lanes));
  vec3 col = mix(vec3(0.03, 0.06, 0.24), vec3(0.30, 0.06, 0.26), smoothstep(0.35, 0.68, w.x));
  col = mix(col, vec3(0.03, 0.24, 0.28), 0.75 * smoothstep(0.45, 0.72, w.y));
  col = col * (0.5 + 0.9 * d * d) + tint;
  // stored as a square root so the dark end keeps its fine steps
  o = vec4(sqrt(col * dens), dens) + (hash(gl_FragCoord.xy) - 0.5) / 255.;
}`;
const MAIN = HEAD + `
uniform sampler2D neb, prof, trail;
uniform vec2 res, centre, headAt;
uniform float time, travel, R, halo, sparkle, tension, head, xHead, tail, headGlow, drift;
uniform vec3 headCol;
uniform vec4 pulseA[${PULSES}], pulseC[${PULSES}];

// one layer of stars: a grid with one star somewhere in each square. px = size of a pixel in squares.
float stars(vec2 g, float px) {
  vec2 id = floor(g), f = fract(g);
  float h = hash(id);
  vec2 at = 0.15 + 0.7 * vec2(hash(id + 17.3), hash(id + 41.7));
  float b = h * h * h; b *= b;                              // most are faint, a few are bright
  float r = px * (1.0 + 1.5 * b);
  float tw = 0.75 + 0.25 * sin(time * (0.7 + 2.5 * h) + h * 40.);
  return (0.07 + b) * (1. - smoothstep(r * 0.35, r, length(f - at))) * tw;
}
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / res.y;
  vec4 nb = texture(neb, uv); nb.rgb *= nb.rgb * 0.8;   // kept dim so the notes' light stands out
  vec3 col = nb.rgb;

  // stars: one far layer that barely moves, three that we fly through (they open out from
  // behind the world, fading in far away and out as they pass)
  float st = 0.55 * stars(p * 34. + vec2(drift * 6., 3.), 34. / res.y);
  for (int i = 0; i < 3; i++) {
    float z = fract(travel + float(i) / 3.), s = 26. * exp(-2.3 * z);
    st += stars((p - centre) * s + float(i) * 7.31 + 2.5, s / res.y) * smoothstep(0., 0.2, z) * (1. - smoothstep(0.7, 1., z)) * (0.6 + z);
  }
  col += vec3(0.82, 0.88, 1.) * st * (1. - 0.6 * nb.a) * (1. + sparkle);

  // melody ribbon: each column of the screen looks up where the note was when that column was "now"
  float age = (xHead - p.x) / ${SPEED.toFixed(3)};
  if (age > 0.) {
    float now = head / ${TRAIL}., u = now - age * ${(RATE / TRAIL).toFixed(6)};   // never read past the newest sample
    vec4 h = texture(trail, vec2(u, 0.25));
    // a jump from one note to another leaves a gap instead of a streak
    float jump = abs(texture(trail, vec2(u - ${(1 / TRAIL).toFixed(6)}, 0.25)).x - texture(trail, vec2(min(u + ${(1 / TRAIL).toFixed(6)}, now), 0.25)).x);
    float I = h.y * exp(-age / tail) * step(age, ${((TRAIL - 3) / RATE).toFixed(2)}) * (1. - smoothstep(0.02, 0.045, jump));
    if (I > 0.002) {
      vec3 hc = texture(trail, vec2(u, 0.75)).rgb;
      float dy = p.y - h.x;
      float line = exp(-dy * dy / 0.000016);
      // the hanging light belongs to long notes: it is as strong as the weakest moment within
      // a third of a second either side, so it swells in along a held note and quick notes stay thin
      float body = h.y;
      for (int k = -2; k <= 2; k++) {
        vec4 n = texture(trail, vec2(min(u + float(k) * ${(6 / TRAIL).toFixed(6)}, now), 0.25));
        body = min(body, n.y * (1. - smoothstep(0.006, 0.03, abs(n.x - h.x))));   // a different note nearby doesn't count
      }
      body = body / max(h.y, 0.001) * smoothstep(0., 0.12, age);
      float curtain = dy > 0. ? body * exp(-dy / (0.01 + 0.07 * h.y * body)) : (0.3 + 0.7 * body) * exp(dy / 0.008);
      float rays = 0.35 + 1.3 * noise(vec2(age * 6. + h.x * 40., time * 0.25)) * noise(vec2(age * 23., 5. - time * 0.4));
      float shimmer = 1. + 0.6 * h.z * sin(age * 55. - time * 9.);                  // vibrato
      col += hc * I * shimmer * (1.3 * line + 0.3 * curtain * rays * rays);
    }
  }
  vec2 hd = p - headAt; float hr = dot(hd, hd);
  col += headCol * headGlow * (1.6 * exp(-hr / 0.00003) + 0.3 * exp(-sqrt(hr) / 0.025));

  // the dark world hides what's behind it
  vec2 d = p - centre; float r = length(d); vec2 dir = d / max(r, 1e-4);
  float outside = smoothstep(R - 1.5 / res.y, R + 1.5 / res.y, r);
  col *= outside;

  // corona: colour and strength round the ring come from the notes (a small picture made in JS)
  vec4 pr = texture(prof, vec2(atan(d.y, d.x) / 6.2831853 + 0.5, 0.5));
  float x = max(r - R, 0.), a = min(pr.a, 1.5);
  float rays = noise(dir * 4. + vec2(time * 0.04, 7.)) * (0.6 + 0.8 * noise(dir * (11. + 8. * tension) - vec2(3., time * (0.07 + 0.2 * tension))));
  rays = 0.35 + 2.2 * rays * rays;
  vec3 pale = vec3(0.72, 0.82, 1.);
  vec3 cor = pr.rgb * (1.2 * exp(-x / 0.016) + 0.4 * rays * exp(-x / (0.04 + 0.07 * a)))
           + pale * halo * (exp(-x / 0.012) + 0.3 * rays * exp(-x / 0.08));
  col += cor * outside;
  col += pr.rgb * nb.a * 0.3 * exp(-x / 0.3) * outside;                              // clouds catch the light
  // a thin lit edge on the world itself
  col += (pr.rgb * 0.9 + pale * halo * 0.5) * exp(-max(R - r, 0.) / 0.01) * (1. - outside);

  // arcs of light sailing outward from new notes
  for (int i = 0; i < ${PULSES}; i++) {
    vec4 A = pulseA[i], C = pulseC[i];
    float dr = (r - A.z) / A.w;
    col += C.rgb * exp(-dr * dr) * exp((dot(dir, A.xy) - 1.) * C.a) * outside;
  }

  col *= 1. - 0.4 * dot(p, p);                                                       // dark corners
  col = 1. - exp(-col * 1.7);
  o = vec4(pow(col, vec3(1. / 2.2)) + (hash(gl_FragCoord.xy + 7.) - 0.5) / 255., 1.);
}`;

export default {
  name: 'Deep space',
  init(c) {
    const gl = c.getContext('webgl2', { antialias: false, desynchronized: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    const program = frag => {
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, frag));
      gl.bindAttribLocation(pr, 0, 'p'); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      const u = {};
      for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
        const name = gl.getActiveUniform(pr, i).name.replace('[0]', '');
        u[name] = gl.getUniformLocation(pr, name);
      }
      return { pr, u };
    };
    this.nebula = program(NEBULA); this.main = program(MAIN);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one big triangle
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const texture = (unit, wrap) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    // texture 0 = the clouds, 1 = corona colours round the ring, 2 = ribbon memory
    this.nebTex = texture(0, gl.CLAMP_TO_EDGE); this.nebW = 0;
    this.fbo = gl.createFramebuffer();
    this.profTex = texture(1, gl.REPEAT); this.prof = new Float32Array(PROF * 4);
    // ribbon memory, two rows: [height, strength, vibrato, -] and [colour]
    this.trailTex = texture(2, gl.REPEAT); this.trail = new Float32Array(TRAIL * 2 * 4);

    this.time = 0; this.travel = 0; this.drift = 0;
    this.tint = [0, 0, 0];
    this.pulses = Array.from({ length: PULSES }, () => ({ age: 99, amp: 0, ang: 0, pc: 0, wide: false }));
    this.lastRelease = 0;
    this.bend = 0;                       // how far the single note is bent, in semitones (eased)
    this.pen = { y: 0, lv: 0, vib: 0, mid: 0, note: -1, col: [1, 1, 1], last: -1 };
    this.quality = makeQuality();        // render resolution adapts to keep the frame rate up
  },
  draw(dt, f) {
    const gl = this.gl, H = harmony, S = settings.smooth, P = settings.punch;
    fit(gl.canvas, this.quality.step(dt, 100));
    const w = gl.canvas.width, h = gl.canvas.height, aspect = w / h;
    this.time += dt;
    const time = this.time;

    // travel: always drifting a little, faster when you've been playing hard
    this.travel += dt * (0.006 + 0.03 * H.mood);
    this.drift += dt * (0.004 + 0.012 * H.mood);
    // the world sways very slowly, and swells a touch with loudness
    const cx = 0.03 * Math.sin(time * 0.021), cy = 0.02 * Math.sin(time * 0.017 + 1);
    const R = 0.105 + 0.012 * H.level + 0.004 * P * H.hit;

    // ── corona: every sounding note lights its own part of the ring ──
    // a bent single note slides its light round the ring (a full semitone = a third of the way to the next note)
    this.bend = follow(this.bend, f.hasPitch ? f.cents / 100 : 0, 0.03, 0.15, dt);
    const prof = this.prof; prof.fill(0);
    const sum = [0, 0, 0]; let mass = 0;
    for (let pc = 0; pc < 12; pc++) {
      const lv = Math.min(1, H.note[pc] * 1.6) ** 0.75;
      const flare = H.strike[pc] * Math.exp(-H.age[pc] / 0.25) * (0.3 + 0.9 * P);   // full on the frame the note starts
      if (lv < 0.004 && flare < 0.004) continue;
      const col = NOTE_COLOUR[pc];
      let ang = Math.PI / 2 - fifths(pc) * (TAU / 12);
      if (f.hasPitch && f.pitchClass === pc) ang -= this.bend * 0.7;
      const amount = lv + flare, width = 0.2 + 0.1 * lv;
      for (let j = 0; j < PROF; j++) {
        let d = ((j + 0.5) / PROF - 0.5) * TAU - ang;
        d -= TAU * Math.round(d / TAU);
        if (d > 1.2 || d < -1.2) continue;
        const g = amount * Math.exp(-d * d / (2 * width * width));
        prof[j * 4] += col[0] * g; prof[j * 4 + 1] += col[1] * g; prof[j * 4 + 2] += col[2] * g; prof[j * 4 + 3] += g;
      }
      for (let k = 0; k < 3; k++) sum[k] += col[k] * lv;
      mass += lv;
      // a new note: an arc of light leaves its part of the ring
      if (H.on[pc]) {
        const p = this.pulses.reduce((a, b) => (b.age > a.age ? b : a));   // reuse the oldest
        p.age = 0; p.amp = H.strike[pc]; p.ang = ang; p.pc = pc; p.wide = false;
      }
    }
    // tension lets go: one wide warm ring
    if (H.release > this.lastRelease + 0.2) {
      const p = this.pulses.reduce((a, b) => (b.age > a.age ? b : a));
      p.age = 0; p.amp = 0.3; p.wide = true;
    }
    this.lastRelease = H.release;
    // the nebula slowly takes the colour of what's being played
    const tc = 1.5 + 3 * S, e = 1 - Math.exp(-dt / tc), glow = Math.min(1, mass) * 0.05;
    for (let k = 0; k < 3; k++) this.tint[k] += ((mass > 0 ? sum[k] / mass : 0) * glow - this.tint[k]) * e;

    // ── melody ribbon ──
    const pen = this.pen, xHead = 0.33 * aspect;
    if (f.hasPitch) {
      const n = Math.round(f.midi);
      if (pen.note < 0) pen.mid = f.midi;                         // first note ever: centre on it
      pen.mid = follow(pen.mid, f.midi, 30, 30, dt);              // the ribbon slowly settles round the middle of what you play
      const y = 0.38 * Math.tanh((f.midi - pen.mid) * SEMI / 0.38);          // far-off notes squeeze in at the edges
      // a new note starts at its own height; within a note the ribbon follows every bend
      pen.y = n !== pen.note || pen.lv < 0.02 ? y : follow(pen.y, y, 0.02, 0.02, dt);
      pen.note = n;
      const c = NOTE_COLOUR[f.pitchClass];
      for (let k = 0; k < 3; k++) pen.col[k] = 0.25 + 0.9 * c[k];
    }
    pen.lv = follow(pen.lv, f.hasPitch ? 0.3 + 0.7 * Math.min(1, f.volume * 1.5) : 0, 0.03, 0.12, dt);
    pen.vib = follow(pen.vib, f.hasPitch ? f.vibrato : 0, 0.05, 0.2, dt);
    // write "now" into the memory (and one sample ahead, so the newest end is never stale)
    const head = time * RATE, top = Math.floor(head) + 1, T = this.trail;
    for (let i = Math.max(pen.last + 1, top - TRAIL + 1); i <= top; i++) {
      const j = (i % TRAIL) * 4, j2 = j + TRAIL * 4;
      T[j] = pen.y; T[j + 1] = pen.lv; T[j + 2] = pen.vib;
      T[j2] = pen.col[0]; T[j2 + 1] = pen.col[1]; T[j2 + 2] = pen.col[2];
    }
    pen.last = top - 2;   // the last two samples are rewritten every frame until time passes them

    // ── clouds: drawn small into their own picture ──
    const nw = Math.round(NEB_H * aspect);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.nebTex);
    if (nw !== this.nebW) { this.nebW = nw; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, nw, NEB_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.nebTex, 0);
    gl.viewport(0, 0, nw, NEB_H);
    let u = this.nebula.u;
    gl.useProgram(this.nebula.pr);
    gl.uniform2f(u.res, nw, NEB_H); gl.uniform2f(u.drift, this.drift, this.drift * 0.35);
    gl.uniform1f(u.time, time); gl.uniform3fv(u.tint, this.tint);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // ── the picture ──
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    u = this.main.u;
    gl.useProgram(this.main.pr);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.profTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, PROF, 1, 0, gl.RGBA, gl.FLOAT, prof);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, TRAIL, 2, 0, gl.RGBA, gl.FLOAT, T);
    gl.uniform1i(u.neb, 0); gl.uniform1i(u.prof, 1); gl.uniform1i(u.trail, 2);
    gl.uniform2f(u.res, w, h); gl.uniform2f(u.centre, cx, cy);
    gl.uniform1f(u.time, time); gl.uniform1f(u.travel, this.travel); gl.uniform1f(u.drift, this.drift);
    gl.uniform1f(u.R, R);
    // the pale halo: breathes on its own in silence, swells with loudness, jumps on every attack
    gl.uniform1f(u.halo, 0.11 + 0.03 * Math.sin(time * 0.31) + 0.22 * H.level + 0.55 * P * H.hit);
    gl.uniform1f(u.sparkle, 0.9 * P * H.hit + 0.3 * H.level);
    gl.uniform1f(u.tension, H.tension);
    gl.uniform1f(u.head, head); gl.uniform1f(u.xHead, xHead);
    gl.uniform1f(u.tail, 2.5 + 5 * S);
    gl.uniform2f(u.headAt, xHead, pen.y); gl.uniform3fv(u.headCol, pen.col);
    gl.uniform1f(u.headGlow, pen.lv * (0.7 + 0.8 * P * H.hit));
    const A = [], C = [];
    for (const p of this.pulses) {
      p.age += dt;
      const fade = Math.exp(-p.age / (1.2 + 2.4 * S)) * Math.min(1, p.age / 0.05 + 0.5);
      const amp = p.age < 30 ? p.amp * fade * (p.wide ? 0.3 : 0.3 + 0.7 * P) : 0;
      const col = p.wide ? [1, 0.8, 0.55] : NOTE_COLOUR[p.pc];
      // it leaves quickly and slows down as it goes, getting wider and softer
      A.push(Math.cos(p.ang), Math.sin(p.ang), R + 0.012 + 0.8 * (1 - Math.exp(-p.age * 0.3)), (p.wide ? 0.02 : 0.007) + 0.009 * p.age);
      C.push(col[0] * amp, col[1] * amp, col[2] * amp, p.wide ? 0 : 5 / (1 + 0.4 * p.age));
    }
    gl.uniform4fv(u.pulseA, A); gl.uniform4fv(u.pulseC, C);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  },
};
