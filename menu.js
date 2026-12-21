// The menu: opening and closing it, messages, and the live readouts inside it.
import { FEATURE_GROUPS, NOTE_NAMES } from './features.js';

export const $ = id => document.getElementById(id);
export const panel = $('panel');

export function setMsg(t, err) { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; }

// the state line at the top of the menu, e.g. "Listening · Track playing"
let base = 'idle', trackState = ''; // base: idle / listening / track / listening + track / error (from input.js)
export function setStatus(t) { base = t; drawStatus(); }
export function setTrackState(t) { trackState = t; drawStatus(); } // '', 'playing' or 'paused'
function drawStatus() {
  const live = base.includes('listening');
  const state = base === 'error' ? 'error' : live ? 'live' : trackState === 'playing' ? 'track' : 'idle';
  $('status').textContent = base === 'error' ? 'Error'
    : [live && 'Listening', trackState && 'Track ' + trackState].filter(Boolean).join(' · ') || 'Idle';
  $('status').dataset.state = panel.dataset.state = state; // the panel shows start or stop from this
}

/* ---------- open / close ---------- */
function setOpen(open) {
  panel.hidden = !open;
  $('toggle').setAttribute('aria-expanded', open);
  if (!open && panel.contains(document.activeElement)) document.activeElement.blur(); // so Space plays/pauses again
}
$('toggle').onclick = () => setOpen(panel.hidden);
addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(panel.hidden); });
// the menu button goes away after a second without mouse movement (stays while the menu is open)
let awayTimer = 0;
function wake() {
  $('toggle').classList.remove('away');
  clearTimeout(awayTimer);
  awayTimer = setTimeout(() => { if (panel.hidden) $('toggle').classList.add('away'); else wake(); }, 1000);
}
for (const ev of ['mousemove', 'mousedown', 'touchstart', 'keydown']) addEventListener(ev, wake);
wake();

// range inputs fill up to the thumb (style.css reads --p)
export function paintRange(el) {
  const span = el.max - el.min;
  el.style.setProperty('--p', (span > 0 ? (el.value - el.min) / span * 100 : 0) + '%');
}
export const paintRanges = () => panel.querySelectorAll('input[type=range]').forEach(paintRange);
addEventListener('input', e => { if (e.target.type === 'range') paintRange(e.target); });

// the file picker, and the diagnostics section remembering whether it was open
$('trackOpen').onclick = () => $('trackFile').click();
try { $('diag').open = localStorage.getItem('diag') === '1'; } catch {}
$('diag').ontoggle = () => { try { localStorage.setItem('diag', $('diag').open ? '1' : '0'); } catch {} };

/* ---------- feature readouts ---------- */
const readouts = []; // { key, kind, el }
for (const [group, items] of FEATURE_GROUPS) {
  const h = document.createElement('h3'); h.textContent = group; $('feats').appendChild(h);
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
      case 'noise': r.el.textContent = x > -120 ? x.toFixed(0) + ' dB' : '-'; break;
      case 'gain': r.el.textContent = '+' + x.toFixed(0) + ' dB'; break;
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
  $('bar').style.background = f.volumeDb > -6 ? '#e5614f' : f.volumeDb > -14 ? '#d6b84a' : '#4fc27c';
  $('peakMark').style.left = pct(20 * Math.log10(peakHold + 1e-9)) + '%';
  $('clip').className = now < clipUntil ? 'on' : '';
}
