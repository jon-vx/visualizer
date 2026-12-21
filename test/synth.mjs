// synthetic guitar + mock AnalyserNode for testing features.js in node
import { ROOM_HIGHPASS_HZ } from '../features.js';
export const SR = 48000;
let signal = new Float32Array(0), pos = 0;
function fft(re, im) { const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), xr = re[i+k+len/2], xi = im[i+k+len/2];
      const tr = xr * c - xi * s, ti = xr * s + xi * c;
      re[i+k+len/2] = re[i+k] - tr; im[i+k+len/2] = im[i+k] - ti; re[i+k] += tr; im[i+k] += ti; } } }
class MockAnalyser { constructor(){ this.fftSize = 2048; this.smoothingTimeConstant = 0; }
  get frequencyBinCount(){ return this.fftSize/2; }
  getFloatTimeDomainData(out){ const N=out.length; for(let i=0;i<N;i++){ const k=pos-N+i; out[i]= k>=0 && k<signal.length ? signal[k] : 0; } }
  getFloatFrequencyData(out){ const N=this.fftSize, re=new Float64Array(N), im=new Float64Array(N), t=new Float32Array(N); this.getFloatTimeDomainData(t);
    for(let i=0;i<N;i++){ const w=0.42-0.5*Math.cos(2*Math.PI*i/N)+0.08*Math.cos(4*Math.PI*i/N); re[i]=t[i]*w; }
    fft(re,im); for(let i=0;i<N/2;i++){ const m=Math.hypot(re[i],im[i])/N; out[i]=m>0?20*Math.log10(m):-200; } }
  connect(){} }
export const ctx = { sampleRate: SR, createAnalyser: () => new MockAnalyser() };
// seeded random so runs are repeatable
let seed = 1; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const hz = m => 440 * 2 ** ((m - 69) / 12);
export function pluck(buf, start, midi, amp=0.4, dur=1.5, bright=1) {
  const f0 = hz(midi);
  for (let i = 0; i < dur * SR && start + i < buf.length; i++) { const t = i / SR; let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f0 * h * t) * Math.exp(-t * (1.5 + h * 0.8 / bright)) / h ** (1.2 / bright);
    buf[start + i] += amp * v * Math.min(1, t * 2000) + amp * 0.3 * (rand()*2-1) * Math.exp(-t * 300) * bright; } }
export function makeSignals() {
  seed = 1;
  const s1 = new Float32Array(SR * 4.2); [40, 45, 55, 64].forEach((m, i) => pluck(s1, Math.round((0.1 + i) * SR), m));
  const s2 = new Float32Array(SR * 4); for (let k = 0; k < 7; k++) { const st = Math.round((0.1 + k * 0.5) * SR); [43,47,50,55,59,67].forEach((m,j)=>pluck(s2, st + j*300, m, 0.15, 0.6)); }
  const s3 = new Float32Array(SR * 2); [45,52,57,60,64].forEach((m,j)=>pluck(s3, Math.round(0.1*SR)+j*250, m, 0.15, 2));
  const s4 = new Float32Array(SR * 3); for (let k = 0; k < 22; k++) pluck(s4, Math.round((0.1 + k * 0.125) * SR), [52,55,57,59][k%4], 0.3, 0.3);
  // soft fingerpicking: quiet notes, 3 per second, letting each ring into the next
  const s5 = new Float32Array(SR * 3); for (let k = 0; k < 8; k++) pluck(s5, Math.round((0.1 + k * 0.33) * SR), [45,52,57,52][k%4], 0.05, 1.2, 0.5);
  return { s1, s2, s3, s4, s5 };
}
export const truth = { s1: [0.1,1.1,2.1,3.1], s2: [0.1,0.6,1.1,1.6,2.1,2.6,3.1], s3: [0.1], s4: Array.from({length:22},(_,k)=>0.1+k*0.125), s5: Array.from({length:8},(_,k)=>0.1+k*0.33) };
// What a laptop mic a step away from the guitar hears, instead of a pickup: 20 dB quieter,
// thin bass, a bit of room echo, fan noise, mains hum and a fan whine.
//   MIC=1 node test/guitarset.test.mjs     (works for every test that uses run)
//   MIC=-55 sets the noise level in dBFS (default -65, a quiet room; -55 is a loud fan. The guitar peaks around -25)
// The take then starts with 3 s of just the room, and room mode is on (ROOM=0 to switch it off,
// ROOM=1 to try room mode on the clean recording).
export function laptopMic(x, sr, noiseDb = -65) {
  const n = x.length, y = new Float32Array(n);
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1;
  // room: a handful of echoes over 150 ms
  const taps = [];
  for (let k = 0; k < 24; k++) { const d = 0.004 + 0.15 * ((k + 1) / 24) ** 1.5; taps.push([Math.round(d * sr), 0.5 * Math.exp(-d / 0.05) * (rnd() > 0 ? 1 : -1)]); }
  for (let i = 0; i < n; i++) { let v = x[i]; for (const [d, g] of taps) if (i >= d) v += g * x[i - d]; y[i] = v * 0.1; }
  // the room's noise, as loud as noiseDb: hiss with more lows than highs, a little mains hum, a fan whine at 1130 Hz
  const g = 10 ** (noiseDb / 20); let b0 = 0, b1 = 0;
  for (let i = 0; i < n; i++) {
    const w = rnd(), t = i / sr;
    b0 = 0.99 * b0 + 0.1 * w; b1 = 0.9 * b1 + 0.3 * w;
    y[i] += g * (0.8 * b0 + 0.8 * b1 + 0.6 * w)
      + g * 0.3 * (Math.sin(2 * Math.PI * 60 * t) + 0.5 * Math.sin(2 * Math.PI * 120 * t) + 0.3 * Math.sin(2 * Math.PI * 180 * t))
      + g * 0.4 * Math.sin(2 * Math.PI * 1130 * t);
  }
  // the mic's thin bass (guitar and room noise alike): two gentle high-passes at 150 Hz
  const a = Math.exp((-2 * Math.PI * 150) / sr);
  for (let pass = 0; pass < 2; pass++) { let lp = 0; for (let i = 0; i < n; i++) { lp = a * lp + (1 - a) * y[i]; y[i] -= lp; } }
  // the mic's own hiss
  for (let i = 0; i < n; i++) y[i] += g * 0.3 * rnd();
  return y;
}
const MIC = typeof process !== 'undefined' && process.env.MIC ? (+process.env.MIC < 0 ? +process.env.MIC : -65) : 0;
// what room mode's rumble filter does in the browser (two high-pass filters), done to a whole signal
function highpass(x, sr, hz) {
  const w = (2 * Math.PI * hz) / sr, c = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0, y = Float32Array.from(x);
  for (let pass = 0; pass < 2; pass++) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < y.length; i++) { const v = b0 * y[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; y[i] = v; }
  }
  return y;
}
const ROOM = typeof process !== 'undefined' && process.env.ROOM ? +process.env.ROOM : MIC ? 1 : 0;
export function run(Features, sig, onFrame, sr = SR, opts = null) {
  const lead = MIC ? 3 : 0; // seconds of room noise before the take
  if (MIC) { const x = new Float32Array(sig.length + lead * sr); x.set(sig, lead * sr); sig = laptopMic(x, sr, MIC); }
  if (ROOM) sig = highpass(sig, sr, ROOM_HIGHPASS_HZ);
  signal = sig; pos = 0;
  const feat = new Features({ ...ctx, sampleRate: sr }, { connect(){} }, { room: !!ROOM });
  if (opts) Object.assign(feat.chordOpts, opts);
  if (run.noteOpts) Object.assign(feat.noteOpts, run.noteOpts);
  if (typeof process !== 'undefined' && process.env.ROPTS) Object.assign(feat.roomOpts, JSON.parse(process.env.ROPTS)); // try room settings
  if (typeof process !== 'undefined' && process.env.NOPTS) Object.assign(feat.noteOpts, JSON.parse(process.env.NOPTS));
  let tMs = 0; const fps = 60, step = sr / fps;
  while (pos + step < sig.length) { pos += Math.round(step); tMs += 1000 / fps; const f = feat.update(tMs); if (tMs >= lead * 1000) onFrame(f, tMs / 1000 - lead); }
}
// score detected onset times against truth
export function score(on, tr) {
  let miss = 0, lat = [];
  for (const x of tr) { const h = on.find(t => t - x >= -0.005 && t - x < 0.08); if (h === undefined) miss++; else lat.push(h - x); }
  const fp = on.filter(t => !tr.some(x => t - x >= -0.005 && t - x < 0.08)).length;
  return { miss, fp, latMs: lat.length ? Math.round(1000 * lat.reduce((a, b) => a + b) / lat.length) : null };
}
