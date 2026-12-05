// The menu: opening and closing it, messages, and the live readouts inside it.
import { FEATURE_GROUPS, NOTE_NAMES } from './features.js';

export const $ = id => document.getElementById(id);
export const panel = $('panel');

export function setMsg(t, err) { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; }

/* ---------- open / close ---------- */
$('toggle').onclick = () => { panel.hidden = !panel.hidden; };
addEventListener('keydown', e => { if (e.key === 'Escape') panel.hidden = !panel.hidden; });
// the menu button goes away after a second without mouse movement (stays while the menu is open)
let awayTimer = 0;
function wake() {
  $('toggle').classList.remove('away');
  clearTimeout(awayTimer);
  awayTimer = setTimeout(() => { if (panel.hidden) $('toggle').classList.add('away'); else wake(); }, 1000);
}
for (const ev of ['mousemove', 'mousedown', 'touchstart', 'keydown']) addEventListener(ev, wake);
wake();

/* ---------- feature readouts ---------- */
const readouts = []; // { key, kind, el }
for (const [group, items] of FEATURE_GROUPS) {
  const h = document.createElement('h2'); h.textContent = group; $('feats').appendChild(h);
  const rows = document.createElement('div'); rows.className = 'rows'; $('feats').appendChild(rows);
  for (const [key, kind] of items) {
    const k = document.createElement('div'); k.className = 'k'; k.textContent = key;
    const v = document.createElement('div'); v.className = 'v';
    if (kind === 'bar') v.innerHTML = '<div class="fbar"><i></i></div>';
    if (kind === 'chroma') v.innerHTML = '<div class="chroma">' + NOTE_NAMES.map(n => `<span><i></i>${n}</span>`).join('') + '</div>';
    rows.append(k, v);
    readouts.push({ key, kind, el: v, fill: v.querySelector('i'), cells: v.querySelectorAll('.chroma i') });
  }
}

export function showFeatures(f) {
  for (const r of readouts) {
    const x = f[r.key];
    switch (r.kind) {
      case 'bar': r.fill.style.width = (x * 100).toFixed(1) + '%'; break;
      case 'chroma': r.cells.forEach((c, i) => { c.style.height = (x[i] * 100).toFixed(0) + '%'; }); break;
      case 'db': r.el.textContent = x > -120 ? x.toFixed(1) + ' dB' : 'silence'; break;
      case 'bool': r.el.textContent = x ? 'yes' : 'no'; break;
      case 'sec': r.el.textContent = isFinite(x) ? x.toFixed(2) + ' s' : '-'; break;
      case 'num': r.el.textContent = x.toFixed(1); break;
      case 'int': r.el.textContent = String(x); break;
      case 'bpm': r.el.textContent = x ? Math.round(x) + ' bpm' : '-'; break;
      case 'hz': r.el.textContent = x ? x.toFixed(1) + ' Hz' : '-'; break;
      case 'cents': r.el.textContent = (x >= 0 ? '+' : '') + x + '¢'; break;
      default: r.el.textContent = x || '-';
    }
  }
}

/* ---------- level meter ---------- */
let peakHold = 0, clipUntil = 0;
export function showLevel(f, now) {
  const pct = d => Math.max(0, Math.min(100, (d + 60) / 60 * 100));
  if (f.clipping) clipUntil = now + 1000;
  peakHold = Math.max(f.peak, peakHold * 0.97);
  $('bar').style.width = pct(f.volumeDb) + '%';
  $('bar').style.background = f.volumeDb > -6 ? '#e55' : f.volumeDb > -14 ? '#dc5' : '#6c6';
  $('peakMark').style.left = pct(20 * Math.log10(peakHold + 1e-9)) + '%';
  $('clip').className = now < clipUntil ? 'on' : '';
}
