// Helpers shared by all modes.

// Sliders in the menu. smooth: 0 = raw and twitchy, 1 = slow and calm. punch: how hard strums hit (0 = off).
export const settings = { smooth: 0.6, punch: 0.6 };

// ease toward target; separate time constants (seconds) for going up and coming down
export const follow = (cur, target, up, down, dt) =>
  cur + (target - cur) * (1 - Math.exp(-dt / (target > cur ? up : down)));

// make the canvas match the window. maxDpr caps the resolution (lower = cheaper).
export function fit(c, maxDpr = 2) {
  const d = Math.min(devicePixelRatio || 1, maxDpr);
  const w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
}

/* ---------- chord colours ----------
   Every note name has its own colour (C red → round the colour wheel → B).
   A chord's palette comes from its root and whether it's major or minor:
   root on half the bands, plus its third and fifth. Root or major/minor changes
   = a clearly different palette. Extensions (7, maj7, sus...) only nudge it, so
   the colour stays steady while you hold a chord even if the name wobbles. */
const MINOR = new Set(['min', 'm7', 'dim', 'm7b5', 'dim7', 'm6']);
const QUALITY_NUDGE = {
  //        saturation, lightness, accent (0..1: how much the extra note tints one band)
  '7':  [+0.05, -0.02, 0.35],
  m7:   [-0.05, +0.00, 0.35],
  maj7: [-0.12, +0.06, 0.35],
  sus2: [-0.15, +0.03, 0.25],
  sus4: [-0.15, +0.00, 0.25],
  dim:  [-0.10, -0.06, 0.25],
  m7b5: [-0.10, -0.04, 0.35],
  dim7: [-0.12, -0.06, 0.35],
  6:    [-0.08, +0.04, 0.35],
  m6:   [-0.05, +0.02, 0.35],
};
const hsl = (h, s, l) => { // h 0..1 → [r,g,b] 0..1
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = n => { const k = (n + h * 12) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
};
const mixRgb = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);

export function chordPalette(notes, quality) {
  const root = notes[0], hue = pc => pc / 12;
  if (quality === 'note') // single note: its colour plus close neighbours
    return [hsl(hue(root), 0.7, 0.5), hsl(hue(root) + 0.04, 0.7, 0.4), hsl(hue(root), 0.7, 0.6), hsl(hue(root) - 0.04, 0.7, 0.4)];
  const minor = MINOR.has(quality);
  const [ds, dl, accent] = QUALITY_NUDGE[quality] || [0, 0, 0];
  const sat = (minor ? 0.62 : 0.85) + ds, light = (minor ? 0.38 : 0.55) + dl;
  const third = (root + (minor ? 3 : 4)) % 12, fifth = (root + 7) % 12;
  const pal = [
    hsl(hue(root), sat, light),
    hsl(hue(third), sat, light * 0.85),
    hsl(hue(root), sat * 0.9, light * 1.15),
    hsl(hue(fifth), sat, light * 0.85),
  ];
  // the chord's extra note (7th, sus note...) tints one band a little
  const extra = notes.find(n => n !== root && n !== third && n !== fifth);
  if (extra !== undefined && accent) pal[3] = mixRgb(pal[3], hsl(hue(extra), sat, light), accent);
  return pal;
}

// The live palette: 4 colours that follow what you play. Every mode reads colours.pal.
//   [0] root, [1] third, [2] lighter root, [3] fifth
// Follows the chord (or the single note, once there's been no chord for a moment, so a
// chord doesn't flash to a note colour when one string rings out). Updated once per frame.
export const colours = {
  pal: chordPalette([4, 7, 11], 'min').map(c => [...c]), // starts on Em
  time: 0, lastChordT: -10,
  root: 4, minor: true, // what the palette is following: note 0..11, and major or minor
  step(dt, f) {
    this.time += dt;
    let target = null;
    this.quick = Math.max(0, (this.quick || 0) - dt);
    if (f.chordRoot >= 0) {
      this.lastChordT = this.time;
      const minor = MINOR.has(f.chordQuality);
      if (f.chordRoot !== this.root || minor !== this.minor) {
        // a new root or major/minor must last a moment before the colours follow: the chord
        // name often flips for a few frames, and following every flip made the colours twitch
        if (f.chordRoot !== this.candRoot || minor !== this.candMinor) { this.candRoot = f.chordRoot; this.candMinor = minor; this.candT = 0; }
        this.candT += dt;
        if (this.candT >= 0.1 || f.onset) { this.root = f.chordRoot; this.minor = minor; this.quick = 0.3; }
      } else this.candRoot = -1;
      if (f.chordRoot === this.root && minor === this.minor) target = chordPalette(f.chordNotes, f.chordQuality);
    } else if (f.hasPitch && this.time - this.lastChordT > 0.6) {
      target = chordPalette([f.pitchClass], 'note');
      if (f.pitchClass !== this.root) this.quick = 0.3;
      this.root = f.pitchClass; this.minor = false;
    }
    if (!target) return;
    // A new root or major/minor: crossfade in ~0.1 s. The same chord heard under another name
    // (E7 / Em7 / Esus4 flickering): drift there slowly, so the colours don't twitch.
    const e = 1 - Math.exp(-dt / (this.quick > 0 ? 0.04 + 0.1 * settings.smooth : 0.5 + 0.7 * settings.smooth));
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) this.pal[i][j] += (target[i][j] - this.pal[i][j]) * e;
  },
};

/* ---------- full-screen shader modes ---------- */

// GLSL that every shader mode starts with: the live palette as a colour loop.
export const GLSL_HEAD = `
  precision highp float;
  uniform vec3 pal0, pal1, pal2, pal3;
  // 4 colours spread round a loop; x wraps 0..1
  vec3 palette(float x) {
    x = fract(x) * 4.;
    float w0 = max(0., 1. - min(x, 4. - x));
    float w1 = max(0., 1. - abs(x - 1.));
    float w2 = max(0., 1. - abs(x - 2.));
    float w3 = max(0., 1. - abs(x - 3.));
    return pal0 * w0 + pal1 * w1 + pal2 * w2 + pal3 * w3;
  }`;

// Set up a canvas to run one fragment shader over the whole screen.
// Returns { gl, u } where u.name is the location of each uniform in the shader.
export function shader(canvas, frag) {
  const gl = canvas.getContext('webgl', { antialias: false, desynchronized: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL not available');
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, `attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, GLSL_HEAD + frag));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // one big triangle
  const loc = gl.getAttribLocation(pr, 'p');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(pr, i).name.replace('[0]', '');
    u[name] = gl.getUniformLocation(pr, name);
  }
  return { gl, u };
}

// Call at the end of a shader mode's draw(): sizes the picture, sends the palette, draws.
export function paint(gl, u, detail = 1.5) {
  const c = gl.canvas;
  fit(c, detail);
  gl.viewport(0, 0, c.width, c.height);
  if (u.res) gl.uniform2f(u.res, c.width, c.height);
  const p = colours.pal;
  gl.uniform3fv(u.pal0, p[0]); gl.uniform3fv(u.pal1, p[1]); gl.uniform3fv(u.pal2, p[2]); gl.uniform3fv(u.pal3, p[3]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// Adaptive detail for heavy shaders. The picture costs about (pixels × load). If frames
// start arriving late, remember that this much work was too much and render at a lower
// resolution; creep back up slowly. step() returns the resolution to use (0.5 .. 1.5).
export function makeQuality() {
  return {
    q: 1, budget: Infinity, t: 0, n: 0, refresh: 1 / 60,
    step(dt, load = 100) {
      const top = Math.min(1.5, devicePixelRatio || 1);
      this.t += dt; this.n++;
      if (this.t >= 0.5) {
        const avg = this.t / this.n; this.t = 0; this.n = 0;
        this.refresh = Math.max(1 / 240, Math.min(this.refresh, avg)); // the screen's own frame time
        if (avg > this.refresh * 1.15) this.budget = Math.max(0.25 * load, Math.min(this.budget, this.q * this.q * load) * 0.85);
        else this.budget *= 1.02;
      }
      const want = Math.max(0.5, Math.min(top, Math.sqrt(this.budget / load)));
      // only change in clear steps: resizing the canvas every frame would cost more than it saves
      if (want < this.q - 0.05 || want > this.q + 0.15 || (want === top && this.q !== top)) this.q = Math.round(want * 10) / 10;
      return this.q;
    },
  };
}
