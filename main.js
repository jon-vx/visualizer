// Ties it together: the mode picker, the sliders, and the loop that draws every frame.
import { initialFeatures } from './features.js';
import { MODES } from './modes/index.js';
import { settings, colours, chordPalette } from './modes/shared.js';
import { harmony } from './modes/harmony.js';
import { $, panel, setMsg, showFeatures, showLevel, paintRanges } from './menu.js';
import { input, initInput } from './input.js';

// handy in the browser console for poking at modes
window.visualizer = { MODES, settings, colours, chordPalette, harmony };

/* ---------- modes ----------
   The modes live in modes/ (one file each, listed in modes/index.js).
   Each gets its own canvas (a canvas can't switch between 2d and webgl). */
function makeCanvas() {
  const c = document.createElement('canvas');
  c.className = 'viz'; c.hidden = true;
  document.body.prepend(c);
  return c;
}

let current = null;
function setMode(key) {
  if (!MODES[key]) key = Object.keys(MODES)[0];
  const m = MODES[key];
  try {
    if (!m.canvas) { m.canvas = makeCanvas(); m.init(m.canvas); }
  } catch (e) { setMsg(`${m.name}: ${e.message}`, true); return; }
  for (const k in MODES) if (MODES[k].canvas) MODES[k].canvas.hidden = k !== key;
  current = m;
  $('mode').value = key;
  try { localStorage.setItem('mode', key); } catch {}
}

const modeSel = $('mode');
for (const k in MODES) {
  const o = document.createElement('option'); o.value = k; o.textContent = MODES[k].name; modeSel.appendChild(o);
}
modeSel.onchange = () => setMode(modeSel.value);

/* ---------- sliders ----------
   Remembered between visits. Modes read them from `settings`.
     smooth: 0 = raw and twitchy, 1 = slow and calm
     punch:  how hard each strum flashes (0 = off) */
for (const key of ['smooth', 'punch']) {
  const el = $(key);
  try { const v = localStorage.getItem(key); if (v !== null) el.value = v; } catch {}
  const read = () => { settings[key] = +el.value; $(key + 'Val').textContent = settings[key].toFixed(2); };
  el.oninput = () => { read(); try { localStorage.setItem(key, el.value); } catch {} };
  read();
}

let saved = null; try { saved = localStorage.getItem('mode'); } catch {}
setMode(saved || 'mandelbrot');

/* ---------- every frame ---------- */
const idle = initialFeatures(); // what modes see while stopped
let last = performance.now(), lastFrame = last, frameMs = 16.7, uiFrame = 0;
function frameLoop(now) {
  requestAnimationFrame(frameLoop);
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const f = input.feat ? input.feat.update(now) : idle;
  colours.step(dt, f);
  harmony.step(dt, f);
  if (current) current.draw(dt, f);
  frameMs += ((now - lastFrame) - frameMs) * 0.05; lastFrame = now;
  if (!panel.hidden && input.feat) {
    showLevel(f, now);
    if (++uiFrame % 3 === 0 && $('diag').open) showFeatures(f); // menu text doesn't need 60 fps
    if (uiFrame % 15 === 0 && $('diag').open) $('latFrame').textContent = `${frameMs.toFixed(1)} ms (${Math.round(1000 / frameMs)} fps)` + (current.q ? ` · detail ${current.q.toFixed(1)}×` : '');
  }
}
requestAnimationFrame(frameLoop);

initInput();
paintRanges();
