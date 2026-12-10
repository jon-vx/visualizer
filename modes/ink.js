import { makeQuality, settings, follow, fit } from './shared.js';
import { harmony, fifths, NOTE_COLOUR } from './harmony.js';

// Ink in water, made for jazz ballads. Reads the separate notes that are sounding (f.notes,
// through harmony.js), not chord names, so any voicing works: 9ths, 13ths, altered, rootless.
// What drives what, fastest first:
//   every attack      ← all the ink brightens for a moment and the water gives a small push
//                       outward (same frame the attack is heard)
//   a new note        ← a bright drop lands at that note's place, a ripple runs out from it,
//                       and ink blooms from the drop (as soon as the note is recognised)
//   a held note       ← a small light stays lit at its place and ink keeps seeping while it rings
//   where             ← the 12 notes sit on a ring in circle-of-fifths order, so notes that
//                       belong together sit side by side. A chord is a cluster on the ring;
//                       a key change moves the cluster round.
//   ink colour        ← each note has its own colour, also in fifths order: notes in one key
//                       give neighbouring colours, "outside" notes give opposite ones
//   melody            ← a clear single note is a pen that draws a thin bright line and drags
//                       the water with it (higher note = further out, vibrato = wiggle)
//   tension           ← how dissonant the sounding notes are (tritones, semitones). Tense
//                       chords churn the water and cool the light; when the tension
//                       resolves the water breathes out, settles, and warms.
//   fade              ← smoothing slider (higher = ink lingers longer)
//   drop size         ← punch slider

const SIM_H = 160;    // fluid grid, cells top to bottom (the water's motion)
const DYE_H = 1024;   // ink picture, pixels top to bottom
const JACOBI = 22;    // pressure solver passes (more = rounder swirls)
const MAX_SPLATS = 26; // 12 held notes + 12 drops + the pen + spare
const RIPPLES = 8;

const VERT = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0., 1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 uv; out vec4 o;
`;
const SHADERS = {
  // how much the water is spinning at each point
  curl: `uniform sampler2D vel; uniform vec2 tx;
    void main() {
      float L = texture(vel, uv - vec2(tx.x, 0.)).y, R = texture(vel, uv + vec2(tx.x, 0.)).y;
      float B = texture(vel, uv - vec2(0., tx.y)).x, T = texture(vel, uv + vec2(0., tx.y)).x;
      o = vec4(0.5 * (R - L - T + B));
    }`,
  // everything that pushes the water this frame
  force: `uniform sampler2D vel, curl; uniform vec2 tx;
    uniform float dt, aspect, simH, confine, stir, sigh, time;
    uniform vec3 sp[${MAX_SPLATS}]; uniform vec2 sv[${MAX_SPLATS}]; uniform int n;
    void main() {
      vec2 v = texture(vel, uv).xy;
      // keep small swirls alive (they blur away otherwise)
      float L = texture(curl, uv - vec2(tx.x, 0.)).x, R = texture(curl, uv + vec2(tx.x, 0.)).x;
      float B = texture(curl, uv - vec2(0., tx.y)).x, T = texture(curl, uv + vec2(0., tx.y)).x;
      vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
      f = f / (length(f) + 1e-4) * confine * texture(curl, uv).x;
      f.y = -f.y;
      v += f * dt;
      // tension: slow rolling currents that never repeat
      vec2 q = vec2(uv.x * aspect, uv.y), t = time * vec2(0.31, 0.23);
      vec2 c = vec2(
         sin(q.x * 3.1 + t.x) * cos(q.y * 2.7 - t.y) * 2.7 + sin(q.x * 6.3 - t.y * 1.7 + 1.7) * cos(q.y * 5.9 + t.x * 1.3) * 2.95,
        -cos(q.x * 3.1 + t.x) * sin(q.y * 2.7 - t.y) * 3.1 - cos(q.x * 6.3 - t.y * 1.7 + 1.7) * sin(q.y * 5.9 + t.x * 1.3) * 3.15);
      v += c * stir * simH * dt;
      // release: one slow breath outward from the middle
      vec2 m = (uv - 0.5) * vec2(aspect, 1.); float r = length(m);
      v += m / (r + 1e-3) * sigh * simH * dt * exp(-(r - 0.2) * (r - 0.2) / 0.05);
      // notes and the melody pen
      for (int i = 0; i < ${MAX_SPLATS}; i++) {
        if (i >= n) break;
        vec2 d = (uv - sp[i].xy) * vec2(aspect, 1.);
        v += sv[i] * exp(-dot(d, d) / (sp[i].z * sp[i].z));
      }
      // still water at the edges
      vec2 e = min(uv, 1. - uv);
      o = vec4(v * smoothstep(0., 0.03, min(e.x, e.y)), 0., 1.);
    }`,
  divergence: `uniform sampler2D vel; uniform vec2 tx;
    void main() {
      float L = texture(vel, uv - vec2(tx.x, 0.)).x, R = texture(vel, uv + vec2(tx.x, 0.)).x;
      float B = texture(vel, uv - vec2(0., tx.y)).y, T = texture(vel, uv + vec2(0., tx.y)).y;
      o = vec4(0.5 * (R - L + T - B));
    }`,
  pressure: `uniform sampler2D prs, div; uniform vec2 tx; uniform float keep;
    void main() {
      float L = texture(prs, uv - vec2(tx.x, 0.)).x, R = texture(prs, uv + vec2(tx.x, 0.)).x;
      float B = texture(prs, uv - vec2(0., tx.y)).x, T = texture(prs, uv + vec2(0., tx.y)).x;
      o = vec4((L + R + B + T) * keep - texture(div, uv).x) * 0.25;
    }`,
  // water can't pile up: take out the part of the motion that would squash it
  project: `uniform sampler2D vel, prs; uniform vec2 tx;
    void main() {
      float L = texture(prs, uv - vec2(tx.x, 0.)).x, R = texture(prs, uv + vec2(tx.x, 0.)).x;
      float B = texture(prs, uv - vec2(0., tx.y)).x, T = texture(prs, uv + vec2(0., tx.y)).x;
      o = vec4(texture(vel, uv).xy - 0.5 * vec2(R - L, T - B), 0., 1.);
    }`,
  // carry something (the ink, or the motion itself) along with the water
  advect: `uniform sampler2D vel, src; uniform vec2 tx; uniform float dt, keep, edge;
    void main() {
      vec2 from = uv - dt * textureLod(vel, uv, 0.).xy * tx;
      vec2 e = abs(uv - 0.5);                                // fades faster toward the edges (in a soft oval, not a box), so nothing piles up there
      o = keep * exp(-dt * edge * smoothstep(0.36, 0.53, length(e))) * textureLod(src, from, 0.);
    }`,
  ink: `uniform sampler2D src; uniform float aspect;
    uniform vec3 sp[${MAX_SPLATS}], sc[${MAX_SPLATS}]; uniform int n;
    void main() {
      vec3 c = textureLod(src, uv, 0.).rgb;
      for (int i = 0; i < ${MAX_SPLATS}; i++) {
        if (i >= n) break;
        vec2 d = (uv - sp[i].xy) * vec2(aspect, 1.);
        c += sc[i] * exp(-dot(d, d) / (sp[i].z * sp[i].z));
      }
      o = vec4(c, 1.);
    }`,
  show: `uniform sampler2D dye; uniform vec2 tx; uniform float tension, glow, mood, time, hit, aspect;
    uniform vec4 rp[${RIPPLES}]; uniform vec3 rc[${RIPPLES}];   // ripples: x, y, age, strength + colour
    uniform vec4 em[12]; uniform vec3 ec[12];                   // the 12 note lights: x, y, level, flash + colour
    float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 A = vec2(aspect, 1.);
      // ripples: thin rings running out from each new note. They bend the picture a little
      // (like a ring on water) and carry a line of light.
      vec2 bend = vec2(0.); vec3 ringLight = vec3(0.);
      for (int i = 0; i < ${RIPPLES}; i++) {
        if (rp[i].w <= 0.) continue;
        vec2 d = (uv - rp[i].xy) * A; float r = length(d), age = rp[i].z;
        float at = 0.012 + 0.2 * (1. - exp(-age * 2.6)), wide = 0.004 + 0.018 * age;
        float g = exp(-(r - at) * (r - at) / (wide * wide)) * rp[i].w * exp(-age * 3.6);
        bend += d / (r + 1e-4) * g * (r - at) / wide;
        ringLight += rc[i] * g;
      }
      vec2 p = uv - bend * 0.006 / A;
      vec3 d = textureLod(dye, p, 0.).rgb;
      // soft light spilling from the ink (blurred copies of the picture)
      vec3 halo = textureLod(dye, p, 2.).rgb * 0.35 + textureLod(dye, p, 4.).rgb * 0.35 + textureLod(dye, p, 5.5).rgb * 0.3;
      // light the ink from the top left as if it had thickness
      float e = 2.;
      float hx = lum(textureLod(dye, p + vec2(tx.x * e, 0.), 1.).rgb) - lum(textureLod(dye, p - vec2(tx.x * e, 0.), 1.).rgb);
      float hy = lum(textureLod(dye, p + vec2(0., tx.y * e), 1.).rgb) - lum(textureLod(dye, p - vec2(0., tx.y * e), 1.).rgb);
      vec3 n = normalize(vec3(-hx, -hy, 0.1));
      float lit = dot(n, normalize(vec3(-0.5, 0.6, 0.62)));
      float spec = pow(max(0., dot(n, normalize(vec3(-0.35, 0.45, 0.82)))), 24.) * smoothstep(0.02, 0.3, lum(d));
      vec3 c = d * (0.8 + 0.4 * lit) + halo * (0.5 + 0.6 * glow);
      // every attack: the ink itself lights up for a moment
      c *= 1.0 + 0.45 * mood + 0.5 * glow + 0.55 * hit;
      // keep the ink's own colour as it gets dense (only the very densest goes pale)
      float l = lum(c), t = 1. - exp(-l * 1.5);
      c = c / (l + 1e-5) * t;
      c = mix(c, vec3(t), 0.45 * smoothstep(0.9, 2.4, l));
      c += spec * 0.1 * (0.6 + 0.4 * c);
      c += ringLight * (0.25 + 0.75 * smoothstep(0., 0.25, lum(halo) + lum(d))) * 0.4;
      // the 12 note lights: a faint dot each, bright while its note sounds, a flash when it starts
      for (int i = 0; i < 12; i++) {
        vec2 q = (uv - em[i].xy) * A; float r2 = dot(q, q), lv = em[i].z, fl = em[i].w;
        // at rest: a small dim light that breathes slowly, so the ring is there before you play
        float dot0 = (0.75 + 0.25 * sin(time * 0.6 + float(i) * 2.4)) * (exp(-r2 / 0.000009) + 0.16 * exp(-r2 / 0.00035));
        float core = exp(-r2 / (0.000012 + 0.00007 * lv + 0.00018 * fl));
        float bloom = exp(-r2 / (0.0006 + 0.004 * fl));
        c += ec[i] * (0.3 * dot0 + (0.9 * lv + 1.6 * fl) * core + (0.1 * lv + 0.45 * fl) * bloom) + vec3(0.9 * fl + 0.35 * lv) * core * core;
      }
      // the dark water: warm at rest, cold under tension
      vec2 q = uv - 0.5; float vig = max(0., 1. - dot(q * vec2(1., 1.15), q * vec2(1., 1.15)) * 1.7);
      float drift = 0.5 + 0.5 * sin(uv.x * 2.3 + time * 0.05) * sin(uv.y * 1.9 - time * 0.04);
      c += mix(vec3(0.003, 0.002, 0.0026), vec3(0.001, 0.002, 0.005), tension) * vig * (0.7 + 0.6 * drift);
      c += vec3(0.02, 0.012, 0.006) * glow * vig * vig;
      c *= mix(vec3(1.06, 1.0, 0.92), vec3(0.84, 0.95, 1.14), tension);
      c = mix(vec3(lum(c)), c, 1.06 - 0.18 * tension);
      c = pow(max(c, 0.), vec3(1. / 2.2));
      o = vec4(c + (hash(gl_FragCoord.xy + fract(time) * 61.) - 0.5) / 255., 1.);
    }`,
};

export default {
  name: 'Ink (jazz ballad)',
  init(c) {
    const gl = c.getContext('webgl2', { antialias: false, desynchronized: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 not available');
    this.quality = makeQuality();   // fewer pixels if frames start arriving late
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('this GPU cannot draw to float textures');
    this.gl = gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const vs = sh(gl.VERTEX_SHADER, VERT);
    this.prog = {};
    for (const name in SHADERS) {
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, HEAD + SHADERS[name]));
      gl.bindAttribLocation(pr, 0, 'p');
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      const u = {};
      for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
        const n = gl.getActiveUniform(pr, i).name.replace('[0]', '');
        u[n] = gl.getUniformLocation(pr, n);
      }
      this.prog[name] = { pr, u };
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one big triangle
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.time = 0; this.spin = 0;
    this.pen = { x: 0.5, y: 0.5, on: 0, phase: 0, wobble: 0 };
    this.sp = new Float32Array(MAX_SPLATS * 3);            // x, y, radius
    this.sv = new Float32Array(MAX_SPLATS * 2);            // push on the water
    this.sc = new Float32Array(MAX_SPLATS * 3);            // ink colour
    this.ripples = Array.from({ length: RIPPLES }, () => ({ x: 0, y: 0, age: 9, amp: 0, col: [0, 0, 0] }));
    this.rp = new Float32Array(RIPPLES * 4); this.rc = new Float32Array(RIPPLES * 3);
    this.em = new Float32Array(48); this.ec = new Float32Array(36);
    for (let pc = 0; pc < 12; pc++) this.ec.set(NOTE_COLOUR[pc], pc * 3);
  },

  // (re)build the textures when the window shape changes
  resize() {
    const gl = this.gl, c = gl.canvas, aspect = c.width / c.height;
    if (this.aspect && Math.abs(aspect - this.aspect) < 0.01) return;
    this.aspect = aspect;
    for (const t of this.targets || []) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.targets = [];
    const target = (w, h, internal, format, mips) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('float framebuffer not supported');
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
      const t = { tex, fb, w, h, tx: [1 / w, 1 / h] };
      this.targets.push(t);
      return t;
    };
    const pair = (...a) => { const p = { a: target(...a), b: target(...a), swap() { const x = this.a; this.a = this.b; this.b = x; } }; return p; };
    const sw = Math.round(SIM_H * aspect), dw = Math.round(DYE_H * aspect);
    this.vel = pair(sw, SIM_H, gl.RG16F, gl.RG);
    this.prs = pair(sw, SIM_H, gl.R16F, gl.RED);
    this.div = target(sw, SIM_H, gl.R16F, gl.RED);
    this.curl = target(sw, SIM_H, gl.R16F, gl.RED);
    this.dye = pair(dw, DYE_H, gl.RGBA16F, gl.RGBA, true);
  },

  // run one shader into a target (null = the screen). textures: { uniformName: target }
  pass(name, out, textures, set) {
    const gl = this.gl, { pr, u } = this.prog[name];
    gl.useProgram(pr);
    let unit = 0;
    for (const k in textures) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[k].tex);
      gl.uniform1i(u[k], unit++);
    }
    if (set) set(u);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null);
    gl.viewport(0, 0, out ? out.w : gl.canvas.width, out ? out.h : gl.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  },

  ripple(x, y, amp, col) {
    const r = this.ripples.reduce((a, b) => (b.age * (1 - b.amp * 0.3) > a.age * (1 - a.amp * 0.3) ? b : a)); // reuse the most faded
    r.x = x; r.y = y; r.age = 0; r.amp = amp; r.col = col;
  },

  draw(dt, f) {
    const gl = this.gl;
    fit(gl.canvas, this.q = this.quality.step(dt));   // fewer pixels if frames start arriving late
    this.resize();
    const S = settings.smooth, P = settings.punch, aspect = this.aspect, H = harmony;
    const step = Math.min(dt, 1 / 30);                     // the water never takes a big jump
    this.time += dt;
    this.spin += dt * (Math.PI * 2) / 400;                 // the ring turns once in ~7 minutes
    const T = H.tension;

    // the 12 notes on their ring
    const { sp, sv, sc, em } = this;
    const rx = 0.3 / Math.max(1, aspect / 1.6), ry = 0.29; // as a share of width and height
    const drop = 0.35 + 1.1 * P;
    let n = 0;
    const splat = (x, y, r, vx, vy, col, ink) => {
      sp[n * 3] = x; sp[n * 3 + 1] = y; sp[n * 3 + 2] = r;
      sv[n * 2] = vx * SIM_H; sv[n * 2 + 1] = vy * SIM_H;
      sc[n * 3] = col[0] * ink; sc[n * 3 + 1] = col[1] * ink; sc[n * 3 + 2] = col[2] * ink;
      n++;
    };
    for (let pc = 0; pc < 12; pc++) {
      const a = Math.PI / 2 - (fifths(pc) / 12) * Math.PI * 2 + this.spin; // C at the top, fifths clockwise
      const cx = Math.cos(a), cy = Math.sin(a), x = 0.5 + rx * cx, y = 0.5 + ry * cy;
      const lv = H.note[pc], col = NOTE_COLOUR[pc];
      // its light: level now, plus a flash that dies in a fifth of a second
      const flash = H.pulse[pc];   // new note, or the same note struck again
      em[pc * 4] = x; em[pc * 4 + 1] = y; em[pc * 4 + 2] = Math.min(1, lv * 1.3); em[pc * 4 + 3] = flash;
      // ink heads for the middle, a little to one side so it all slowly turns; tension makes it restless
      const aim = Math.atan2(-cy, -cx) + 0.45 + 0.45 * Math.sin(this.time * 0.13 + pc * 2.4) + T * 0.9 * Math.sin(this.time * 1.3 + pc * 1.9);
      const ax = Math.cos(aim), ay = Math.sin(aim);
      if (H.on[pc]) {
        // a new note: one bright drop, a ripple, and a push that carries the ink inward
        const k = H.strike[pc] * drop;
        splat(x, y, 0.016 + 0.012 * k, ax * 0.4 * k, ay * 0.4 * k, col, 0.7 * k);
        this.ripple(x, y, 0.35 + 0.65 * H.strike[pc], col);
      }
      if (lv > 0.004) {
        // a held note seeps; the first half second after it starts it pours
        const pour = 1 + 3 * Math.exp(-H.age[pc] / 0.25);
        splat(x, y, 0.02 + 0.02 * lv, ax * 0.12 * lv * pour * step, ay * 0.12 * lv * pour * step, col, 0.12 * lv * pour * step);
      }
    }

    // the melody pen: follows single notes round the same ring, low notes inside, high outside
    const pen = this.pen;
    pen.on = follow(pen.on, f.hasPitch ? 1 : 0, 0.04, 0.35, dt);
    if (f.hasPitch) {
      const a = Math.PI / 2 - (fifths(f.pitchClass) / 12) * Math.PI * 2 + this.spin, r = 0.25 + 0.6 * f.pitch;
      pen.tx = 0.5 + rx * r * Math.cos(a); pen.ty = 0.5 + ry * r * Math.sin(a); pen.pc = f.pitchClass;
    }
    if (pen.on > 0.01 && pen.tx !== undefined) {
      const e = 1 - Math.exp(-dt / (0.06 + 0.12 * S)), ox = pen.x, oy = pen.y;
      pen.x += (pen.tx - pen.x) * e; pen.y += (pen.ty - pen.y) * e;
      // how fast the pen is moving, in screen heights per second
      let vx = ((pen.x - ox) * aspect) / Math.max(dt, 1e-3), vy = (pen.y - oy) / Math.max(dt, 1e-3);
      const sp2 = Math.hypot(vx, vy), cap = 1;
      if (sp2 > cap) { vx *= cap / sp2; vy *= cap / sp2; }
      // vibrato wiggles the line sideways
      pen.wobble = follow(pen.wobble, f.vibrato, 0.1, 0.4, dt);
      pen.phase += dt * 34;
      const w = pen.wobble * 0.5 * Math.sin(pen.phase), dx = pen.tx - 0.5, dy = pen.ty - 0.5, dl = Math.hypot(dx, dy) || 1;
      vx += (-dy / dl) * w; vy += (dx / dl) * w;
      const amt = pen.on * H.level, col = NOTE_COLOUR[pen.pc], k = 0.3 * amt * Math.min(1, step * 20);
      splat(pen.x, pen.y, 0.011, vx * k, vy * k, [col[0] + 0.25, col[1] + 0.25, col[2] + 0.25], 0.8 * amt * step);
    }

    // ripples (drawn in the last pass)
    this.ripples.forEach((r, i) => {
      r.age += dt;
      this.rp[i * 4] = r.x; this.rp[i * 4 + 1] = r.y; this.rp[i * 4 + 2] = r.age; this.rp[i * 4 + 3] = r.age < 2.5 ? r.amp : 0;
      this.rc.set(r.col, i * 3);
    });
    if (H.release > (this.lastRelease || 0) + 0.2) this.ripple(0.5, 0.5, 0.9, [1.0, 0.8, 0.55]); // tension let go: one wide warm ring
    this.lastRelease = H.release;

    // ── move the water ──
    const { vel, prs, div, curl, dye } = this, tx = vel.a.tx;
    this.pass('curl', curl, { vel: vel.a }, u => gl.uniform2fv(u.tx, tx));
    this.pass('force', vel.b, { vel: vel.a, curl }, u => {
      gl.uniform2fv(u.tx, tx); gl.uniform1f(u.dt, step); gl.uniform1f(u.aspect, aspect); gl.uniform1f(u.simH, SIM_H);
      gl.uniform1f(u.confine, 1 + 2 * T);
      gl.uniform1f(u.stir, (0.003 + 0.045 * T * T) * (0.15 + H.level));
      // release = one slow breath outward; every attack = a small quick one
      gl.uniform1f(u.sigh, H.sigh * 0.3 + (f.onset ? (H.hit * (0.006 + 0.016 * P)) / step : 0));
      gl.uniform1f(u.time, this.time);
      gl.uniform3fv(u.sp, sp); gl.uniform2fv(u.sv, sv); gl.uniform1i(u.n, n);
    });
    vel.swap();
    this.pass('divergence', div, { vel: vel.a }, u => gl.uniform2fv(u.tx, tx));
    for (let i = 0; i < JACOBI; i++) {
      this.pass('pressure', prs.b, { prs: prs.a, div }, u => { gl.uniform2fv(u.tx, tx); gl.uniform1f(u.keep, i ? 1 : 0.8); });
      prs.swap();
    }
    this.pass('project', vel.b, { vel: vel.a, prs: prs.a }, u => gl.uniform2fv(u.tx, tx));
    vel.swap();
    this.pass('advect', vel.b, { vel: vel.a, src: vel.a }, u => {
      gl.uniform2fv(u.tx, tx); gl.uniform1f(u.dt, step); gl.uniform1f(u.keep, Math.exp(-step / (0.8 + 1.6 * S))); gl.uniform1f(u.edge, 5);
    });
    vel.swap();

    // ── add ink, carry it along, let it thin out ──
    if (n) {
      this.pass('ink', dye.b, { src: dye.a }, u => {
        gl.uniform1f(u.aspect, aspect); gl.uniform3fv(u.sp, sp); gl.uniform3fv(u.sc, sc); gl.uniform1i(u.n, n);
      });
      dye.swap();
    }
    this.pass('advect', dye.b, { vel: vel.a, src: dye.a }, u => {
      gl.uniform2fv(u.tx, tx); gl.uniform1f(u.dt, step); gl.uniform1f(u.keep, Math.exp(-step / (2 + 6.5 * S))); gl.uniform1f(u.edge, 2.5);
    });
    dye.swap();
    gl.bindTexture(gl.TEXTURE_2D, dye.a.tex); gl.generateMipmap(gl.TEXTURE_2D);

    this.pass('show', null, { dye: dye.a }, u => {
      gl.uniform2fv(u.tx, dye.a.tx); gl.uniform1f(u.tension, T); gl.uniform1f(u.glow, H.release);
      gl.uniform1f(u.mood, H.mood); gl.uniform1f(u.time, this.time); gl.uniform1f(u.hit, H.hit); gl.uniform1f(u.aspect, aspect);
      gl.uniform4fv(u.rp, this.rp); gl.uniform3fv(u.rc, this.rc); gl.uniform4fv(u.em, em); gl.uniform3fv(u.ec, this.ec);
    });
  },
};
