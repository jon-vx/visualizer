// synthetic guitar + mock AnalyserNode for testing features.js in node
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
export function run(Features, sig, onFrame, sr = SR, opts = null) {
  signal = sig; pos = 0;
  const feat = new Features({ ...ctx, sampleRate: sr }, { connect(){} });
  if (opts) Object.assign(feat.chordOpts, opts);
  if (run.noteOpts) Object.assign(feat.noteOpts, run.noteOpts);
  let tMs = 0; const fps = 60, step = sr / fps;
  while (pos + step < sig.length) { pos += Math.round(step); tMs += 1000 / fps; onFrame(feat.update(tMs), tMs / 1000); }
}
// score detected onset times against truth
export function score(on, tr) {
  let miss = 0, lat = [];
  for (const x of tr) { const h = on.find(t => t - x >= -0.005 && t - x < 0.08); if (h === undefined) miss++; else lat.push(h - x); }
  const fp = on.filter(t => !tr.some(x => t - x >= -0.005 && t - x < 0.08)).length;
  return { miss, fp, latMs: lat.length ? Math.round(1000 * lat.reduce((a, b) => a + b) / lat.length) : null };
}
