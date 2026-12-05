// Audio input: list the devices, start and stop listening.
import { Features } from './features.js';
import { $, setMsg } from './menu.js';

let ctx = null, stream = null;
// input.feat is the live Features object while listening, null while stopped
export const input = { feat: null };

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
  const thr = inputs.find(d => /thr|yamaha/i.test(d.label));
  if (selectId && inputs.some(d => d.deviceId === selectId)) sel.value = selectId;
  else if (thr) sel.value = thr.deviceId;
  setMsg(thr ? '' : 'THR30II not in the list. check USB + amp power.', !thr);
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
    let track = stream.getAudioTracks()[0];
    const inputs = await listDevices(track.getSettings().deviceId);
    const thr = inputs.find(d => /thr|yamaha/i.test(d.label));
    if (!deviceId && thr && thr.deviceId !== track.getSettings().deviceId) {
      stream.getTracks().forEach(t => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: thr.deviceId } } });
      track = stream.getAudioTracks()[0];
      $('devices').value = thr.deviceId;
    }

    ctx = new AudioContext({ latencyHint: 'interactive' });
    const feat = input.feat = new Features(ctx, ctx.createMediaStreamSource(stream)); // not routed to speakers

    const s = track.getSettings();
    $('dev').textContent = track.label;
    $('sr').textContent = ctx.sampleRate + ' Hz';
    $('ch').textContent = s.channelCount ?? '?';
    $('proc').textContent = (s.echoCancellation || s.noiseSuppression || s.autoGainControl) ? 'ON (bad)' : 'off';
    $('status').textContent = 'listening';
    const ms = x => (x * 1000).toFixed(1) + ' ms';
    $('latIn').textContent = s.latency != null ? ms(s.latency) : 'n/a';
    $('latCtx').textContent = ctx.baseLatency != null ? ms(ctx.baseLatency) : 'n/a';
    $('latWin').textContent = `${ms(256 / ctx.sampleRate)} level · ${ms(feat.fast.fftSize / ctx.sampleRate)} pitch · ${ms(feat.slow.fftSize / ctx.sampleRate)} chords`;
  } catch (e) {
    $('status').textContent = 'error';
    setMsg(e.name + ': ' + e.message, true);
  }
}

function stop() {
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (ctx) ctx.close();
  stream = ctx = input.feat = null;
  $('status').textContent = 'idle';
}

// hook up the buttons and the device list
export function initInput() {
  $('start').onclick = start;
  $('stop').onclick = stop;
  $('devices').onchange = () => { if (stream) start(); };
  navigator.mediaDevices.addEventListener('devicechange', () => listDevices($('devices').value));
  if (!window.isSecureContext) setMsg('needs localhost or https for mic access', true);
}
