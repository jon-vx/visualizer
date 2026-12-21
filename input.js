// Audio input: the guitar (a live input) and a dropped-in track. Both can feed the visuals.
import { Features } from './features.js';
import { $, setMsg, setStatus, setTrackState, paintRange } from './menu.js';

let ctx = null;                    // one AudioContext for everything, made on first use
let stream = null, micSrc = null;  // the live input, while listening
let tap = null;                    // what the current Features listens to (the mic and/or the track go in here)
const isThr = label => /thr|yamaha/i.test(label);
let roomPicked = false; // the user set the room mic box by hand: leave it alone
// input.feat is the live Features object while anything feeds the visuals, null otherwise
export const input = { feat: null };

const audioCtx = () => ctx || (ctx = new AudioContext({ latencyHint: 'interactive' }));

// (re)make the Features object over whatever should drive the visuals right now
function rebuild() {
  if (tap) {
    tap.disconnect();
    for (const s of [micSrc, track.src]) if (s) try { s.disconnect(tap); } catch {}
    tap = null;
  }
  const useTrack = !!track.src && $('react').checked;
  input.feat = null;
  if (micSrc || useTrack) {
    tap = ctx.createGain();
    if (micSrc) micSrc.connect(tap);
    if (useTrack) track.src.connect(tap);
    input.feat = new Features(ctx, tap, { room: !!micSrc && $('room').checked }); // the tap isn't routed to speakers
    const ms = x => (x * 1000).toFixed(1) + ' ms';
    const feat = input.feat;
    $('latWin').textContent = `${ms(256 / ctx.sampleRate)} level · ${ms(feat.fast.fftSize / ctx.sampleRate)} pitch · ${ms(feat.slow.fftSize / ctx.sampleRate)} chords`;
  }
  setStatus([micSrc && 'listening', useTrack && 'track'].filter(Boolean).join(' + ') || 'idle');
}

/* ---------- the live input ---------- */
async function listDevices(selectId) {
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  const sel = $('devices');
  sel.innerHTML = '';
  for (const d of inputs) {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || '(unnamed input)';
    sel.appendChild(o);
  }
  const thr = inputs.find(d => isThr(d.label));
  if (selectId && inputs.some(d => d.deviceId === selectId)) sel.value = selectId;
  else if (thr) sel.value = thr.deviceId;
  setMsg(thr ? '' : 'THR30II not in the list (check USB + amp power). A mic works too: keep "room mic" ticked.', !thr);
  return inputs;
}

async function start() {
  stop();
  try {
    const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, latency: { ideal: 0 } };
    const deviceId = $('devices').value;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { ...base, deviceId: { exact: deviceId } } : base });
    } catch (e) {
      if (e.name !== 'OverconstrainedError') throw e;
      stream = await navigator.mediaDevices.getUserMedia({ audio: base });
    }
    let mic = stream.getAudioTracks()[0];
    const inputs = await listDevices(mic.getSettings().deviceId);
    const thr = inputs.find(d => isThr(d.label));
    if (!deviceId && thr && thr.deviceId !== mic.getSettings().deviceId) {
      stream.getTracks().forEach(t => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: thr.deviceId } } });
      mic = stream.getAudioTracks()[0];
      $('devices').value = thr.deviceId;
    }

    await audioCtx().resume();
    micSrc = ctx.createMediaStreamSource(stream);
    // a pickup needs no help; anything else is taken to be a mic in a room (unless the box was set by hand)
    if (!roomPicked) $('room').checked = !isThr(mic.label);
    rebuild();
    if (input.feat.room) setMsg('room mic: stay quiet for 2 s so it can learn the room.');

    const s = mic.getSettings();
    $('dev').textContent = mic.label;
    $('sr').textContent = ctx.sampleRate + ' Hz';
    $('ch').textContent = s.channelCount ?? '?';
    $('proc').textContent = (s.echoCancellation || s.noiseSuppression || s.autoGainControl) ? 'ON (bad)' : 'off';
    const ms = x => (x * 1000).toFixed(1) + ' ms';
    $('latIn').textContent = s.latency != null ? ms(s.latency) : 'n/a';
    $('latCtx').textContent = ctx.baseLatency != null ? ms(ctx.baseLatency) : 'n/a';
  } catch (e) {
    stop();
    setStatus('error');
    setMsg(e.name + ': ' + e.message, true);
  }
}

function stop() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (micSrc) micSrc.disconnect();
  stream = micSrc = null;
  if (ctx) rebuild();
  else setStatus('idle');
}

/* ---------- a track (an audio file) ----------
   Always plays through the speakers. With "visuals react" ticked it also goes into the analysis
   (mixed with the guitar if that's on), so you can watch a song or play along to it either way. */
const track = { el: null, src: null, out: null, url: '' };

const clock = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-:--';
function showTrack() {
  const el = track.el;
  const playing = !!el && !el.paused;
  $('trackPlay').classList.toggle('playing', playing);
  $('trackPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  $('panel').classList.toggle('has-track', !!el);
  setTrackState(!el ? '' : playing ? 'playing' : 'paused');
  $('trackPlay').disabled = $('trackPos').disabled = !el;
  if (!el) return;
  $('trackPos').max = el.duration || 0;
  if (!$('trackPos').matches(':active')) $('trackPos').value = el.currentTime;
  paintRange($('trackPos'));
  $('trackTime').textContent = `${clock(el.currentTime)} / ${clock(el.duration)}`;
}

async function playTrack() {
  if (!track.el) return;
  try { await audioCtx().resume(); await track.el.play(); }
  catch { setMsg('press play to start the track'); }
}
function toggleTrack() { if (track.el) track.el.paused ? playTrack() : track.el.pause(); }

function loadTrack(file) {
  if (!file) return;
  if (!/^audio\/|^video\//.test(file.type) && !/\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|webm)$/i.test(file.name)) {
    setMsg(`${file.name}: not an audio file`, true); return;
  }
  audioCtx();
  if (!track.el) {
    // the element is made once: an element can only ever be hooked into one AudioContext
    const el = track.el = new Audio();
    track.src = ctx.createMediaElementSource(el);
    track.out = ctx.createGain();
    track.out.gain.value = +$('trackVol').value;
    track.src.connect(track.out).connect(ctx.destination);
    for (const ev of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'seeked']) el.addEventListener(ev, showTrack);
    el.addEventListener('error', () => setMsg(`can't play ${$('trackName').textContent}`, true));
    rebuild();
  }
  if (track.url) URL.revokeObjectURL(track.url);
  track.el.src = track.url = URL.createObjectURL(file);
  $('trackName').textContent = file.name;
  $('trackName').title = file.name;
  setMsg('');
  playTrack();
}

/* ---------- hooking it all up ---------- */
export function initInput() {
  $('start').onclick = start;
  $('stop').onclick = stop;
  $('devices').onchange = () => { roomPicked = false; if (stream) start(); };
  $('room').onchange = () => {
    roomPicked = true;
    if (micSrc) { rebuild(); if (input.feat.room) setMsg('room mic: stay quiet for 2 s so it can learn the room.'); }
  };
  navigator.mediaDevices.addEventListener('devicechange', () => listDevices($('devices').value));
  if (!window.isSecureContext) setMsg('needs localhost or https for mic access', true);

  // track controls (react and volume are remembered between visits)
  try {
    const r = localStorage.getItem('trackReact'); if (r !== null) $('react').checked = r === '1';
    const v = localStorage.getItem('trackVol'); if (v !== null) $('trackVol').value = v;
  } catch {}
  $('react').onchange = () => { try { localStorage.setItem('trackReact', $('react').checked ? '1' : '0'); } catch {} if (track.src) rebuild(); };
  $('trackVol').oninput = () => {
    if (track.out) track.out.gain.value = +$('trackVol').value; // only what you hear: the analysis gets the track at full level
    try { localStorage.setItem('trackVol', $('trackVol').value); } catch {}
  };
  $('trackFile').onchange = e => { loadTrack(e.target.files[0]); e.target.value = ''; };
  $('trackPlay').onclick = toggleTrack;
  $('trackPos').oninput = () => { if (track.el) track.el.currentTime = +$('trackPos').value; };
  showTrack();

  // drop a file anywhere on the page
  let dragTimer = 0;
  addEventListener('dragover', e => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    document.body.classList.add('dropping');
    clearTimeout(dragTimer);
    dragTimer = setTimeout(() => document.body.classList.remove('dropping'), 150);
  });
  addEventListener('drop', e => {
    e.preventDefault();
    document.body.classList.remove('dropping');
    loadTrack(e.dataTransfer.files[0]);
  });
  // space = play / pause (unless typing in or pressing a control)
  addEventListener('keydown', e => {
    if (e.key !== ' ' || !track.el || e.target.closest('input, select, button, textarea')) return;
    e.preventDefault();
    toggleTrack();
  });
}
