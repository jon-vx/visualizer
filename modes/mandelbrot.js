import { settings, follow, colours, shader, paint, makeQuality } from './shared.js';

export default {
  name: 'Mandelbrot',
  // What drives what:
  //   zoom speed   ← how fast you play (notes/strums per second, averaged over a few seconds)
  //   colour       ← the chord's own notes make the palette (root = half the bands);
  //                  chord quality sets the mood (major bright, minor dark, maj7 pastel ...)
  //   pulse        ← each strum: the edges of the set flash at once and a wave of light
  //                  runs outward from them (bigger hit = brighter). Instant, no zoom/colour jump.
  //   warp         ← each strum adds a twist + ripple that swells and fades (bigger hit = more)
  //   glow         ← overall playing level (slow)
  // Places to zoom into, one after another. All sit on the edge of the set where the
  // detail never runs out.
  targets: [
    [-0.743643887037151, 0.131825904205330],    // seahorse valley
    [0.2759353, 0.0069166],                     // elephant valley
    [-0.1010963638456222, 0.9562865108091415],  // branching stars at the top
    [0.3605963939992901, 0.3583850207274927],   // five-armed spirals
    [-0.7756837702, 0.1364673736],              // seahorse spiral
    [-0.7451580638016195, 0.1125749162054165],  // double spiral
  ],
  init(c) {
    const fs = `
      uniform vec2 res, center;
      uniform float scale, rot, glow, cycle, warp, wobble, time, light, flash;
      uniform vec3 inside, pulseAt, pulseAmp;
      float ring(float x, float at) { float d = (x - at) / 1.3; return exp(-d * d); }
      uniform int maxIt;
      void main() {
        vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
        // warp: twist that grows toward the edges + a soft ripple
        float r = length(uv);
        float tw = warp * 0.35 * r + wobble * 0.05 * sin(time * 6.0);
        float ct = cos(tw), st = sin(tw);
        uv = mat2(ct, -st, st, ct) * uv;
        uv *= 1.0 + (warp * 0.03 + wobble * 0.01) * sin(r * 18.0 - time * 3.0);
        float cs = cos(rot), sn = sin(rot);
        uv = mat2(cs, -sn, sn, cs) * uv;
        vec2 c = center + uv * scale, z = vec2(0.), dz = vec2(0.);
        float n = -1.;
        for (int k = 0; k < 1000; k++) {
          if (k >= maxIt) break;
          // dz = how fast z changes as c changes: gives the distance to the set and the slope
          dz = 2. * vec2(z.x * dz.x - z.y * dz.y, z.x * dz.y + z.y * dz.x) + vec2(1., 0.);
          z = vec2(z.x * z.x - z.y * z.y, 2. * z.x * z.y) + c;
          if (dot(z, z) > 256.) { n = float(k); break; }
        }
        float m2 = dot(z, z), d2 = dot(dz, dz);
        vec3 hot = pal2 * 1.3 + 0.1;                           // colour of the glowing edge
        if (n < 0.) {
          // never escaped: truly inside the set, or tangled edge too fine to resolve
          // (there dz explodes). Draw the second as edge, not as black specks.
          bool tangled = !(sqrt(d2) * scale < 300.);
          vec3 col = tangled ? hot * (0.8 + pulseAmp.x * ring(0., pulseAt.x) + pulseAmp.y * ring(0., pulseAt.y) + pulseAmp.z * ring(0., pulseAt.z)) * glow
                             : inside * (1. + flash);
          gl_FragColor = vec4(col, 1.); return;
        }
        float sm = n - log2(log2(m2)) + 4.;                    // smooth iteration count
        // distance from this pixel to the set, measured in screen pixels
        float px = 0.5 * sqrt(m2 / d2) * log(m2) * res.y / scale;
        float lp = log2(1. + px);
        // bands get wider the deeper they are, so the busy area near the edge stays clean;
        // the distance bends them a little so wide open areas aren't one flat colour
        vec3 col = palette(sqrt(sm) * 0.22 + lp * 0.035 - cycle);
        // relief: light the slopes as if the bands were a landscape
        vec2 slope = normalize(vec2(z.x * dz.x + z.y * dz.y, z.y * dz.x - z.x * dz.y));
        float shade = (dot(slope, vec2(cos(light), sin(light))) + 1.3) / 2.3;
        col *= 0.3 + 0.9 * shade;
        col *= 0.55 + 0.6 / (1. + px * 0.04);                  // brighter close to the set
        // detail finer than a pixel turns into glowing threads instead of noise
        float thread = exp(-px * px * 1.5);
        col = mix(col * (1. + thread), hot, thread * 0.6);
        // strum pulses: light that starts on the edge of the set and runs outward
        float wave = pulseAmp.x * ring(lp, pulseAt.x) + pulseAmp.y * ring(lp, pulseAt.y) + pulseAmp.z * ring(lp, pulseAt.z);
        col += (col * 1.3 + hot * 0.1) * wave;
        gl_FragColor = vec4(col * glow, 1.);
      }`;
    const { gl, u } = shader(c, fs);
    this.gl = gl; this.u = u;
    this.phase = 0; this.rot = 0; this.cycle = 0; this.sway = 0; this.time = 0;
    this.pace = 0; this.level = 0; this.warp = 0; this.warpTarget = 0; this.wobble = 0; this.flash = 0;
    this.pulses = [0, 1, 2].map(() => ({ age: 9, amp: 0 }));
    this.inside = [0, 0, 0];
    this.quality = makeQuality(); // render resolution adapts to keep the frame rate up
  },
  draw(dt, f) {
    const gl = this.gl;
    const S = settings.smooth, k = x => 0.2 + x * S; // time constants grow with the smoothing slider
    this.time += dt;

    // pace: how fast you're playing, 0..1 (6 notes/s = full). Long time constants = no jumps.
    this.pace = follow(this.pace, Math.min(1, f.notesPerSec / 6), k(2), k(4), dt);
    this.level = follow(this.level, f.intensity, k(1), k(3), dt);

    // zoom in and back out; while zoomed right out, glide over to the next place
    this.phase += dt * (0.01 + this.pace * 0.09);
    const tri = 1 - Math.abs((this.phase % 2) - 1);              // 0 → 1 → 0
    const ease = tri * tri * (3 - 2 * tri);
    const scale = Math.exp(Math.log(3) + (Math.log(this.deepest) - Math.log(3)) * ease);
    const T = this.targets, PAN = 0.14;
    const trip = Math.floor((this.phase + PAN) / 2);              // which place we're visiting
    let g = Math.min(1, (this.phase + PAN - 2 * trip) / (2 * PAN)); g = g * g * (3 - 2 * g);
    const to = T[trip % T.length], from = trip ? T[(trip - 1) % T.length] : to;
    this.rot += dt * (0.01 + this.pace * 0.05);
    // colours sway gently around a fixed spot instead of drifting, so coming back
    // to a chord looks the same as the last time you played it
    this.sway += dt * (0.15 + this.level * 0.3);
    this.cycle = 0.04 * Math.sin(this.sway);

    for (let j = 0; j < 3; j++) this.inside[j] = colours.pal[0][j] * 0.12; // deep tint of the root

    // strum: a pulse of light, on the same frame the attack is heard
    const P = this.pulses;
    for (const p of P) p.age += dt;
    if (f.onset && settings.punch > 0) {
      const p = P.reduce((a, b) => (b.age > a.age ? b : a));     // reuse the oldest
      p.age = 0; p.amp = settings.punch * (0.4 + 0.9 * f.attackStrength);
      this.flash = Math.max(this.flash, p.amp);
    }
    this.flash *= Math.exp(-dt / 0.12);
    // warp: each strum adds to it (stronger hit = more), then it fades out
    if (f.onset) this.warpTarget = Math.min(1.5, this.warpTarget + 0.25 + f.attackStrength * 0.5);
    this.warpTarget *= Math.exp(-dt / k(1));
    this.warp = follow(this.warp, this.warpTarget, 0.15 + 0.3 * S, k(1), dt); // swells in, never snaps
    this.wobble = follow(this.wobble, f.vibrato, 0.3, 1, dt);

    const maxIt = Math.round(Math.min(800, 80 + 60 * Math.log2(3 / scale)));
    const u = this.u;
    gl.uniform2f(u.center, from[0] + (to[0] - from[0]) * g, from[1] + (to[1] - from[1]) * g);
    gl.uniform1f(u.scale, scale); gl.uniform1f(u.rot, this.rot);
    gl.uniform3fv(u.inside, this.inside);
    gl.uniform1f(u.glow, 0.8 + 0.4 * this.level);
    gl.uniform1f(u.cycle, this.cycle);
    gl.uniform1f(u.warp, this.warp); gl.uniform1f(u.wobble, this.wobble);
    gl.uniform1f(u.time, this.time);
    gl.uniform1f(u.light, 2.2 - this.rot);                        // light stays top-left on screen
    gl.uniform1f(u.flash, this.flash);
    // each pulse runs outward (in log-distance from the set) and fades in about half a second
    gl.uniform3f(u.pulseAt, P[0].age * 16, P[1].age * 16, P[2].age * 16);
    gl.uniform3f(u.pulseAmp, ...P.map(p => p.amp * Math.exp(-p.age / 0.3)));
    gl.uniform1i(u.maxIt, maxIt);
    paint(gl, u, this.q = this.quality.step(dt, maxIt));
  },
  deepest: 5e-5, // smallest view width: past this, 32-bit numbers on the GPU run out of precision
};
