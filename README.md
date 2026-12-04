# visualizer

Live visuals in the browser that react to a guitar (or any audio input).

Built and tested with an acoustic guitar going into a Yamaha THR30II used as a USB audio interface, on Linux.

## Run it

The browser only allows audio input on `localhost` or `https`, so serve the folder:

```
python3 -m http.server 8000
```

Open http://localhost:8000, click **☰** (top right), pick your input, press **start**.

## Controls

- **☰ button** or **Esc**: show/hide the menu. The button hides after a second without mouse movement; move the mouse to bring it back.
- **Mode**: pick a visual
- **Smoothing**: 0 = reacts instantly, 1 = slow and calm
- **Punch**: how hard each strum flashes (0 = off)
- **Input**: pick the audio device, start/stop
- **Device / Level / features / Latency**: live info to check everything is working

## Modes

- **Mandelbrot**: zooms into the Mandelbrot set, visiting six different places in turn
  - play faster = zoom speeds up, slow down = it eases back (no jumps per strum)
  - each strum = the edges flash at once and a wave of light runs outward (see **Punch**)
  - each note name has its own colour; the chord's root, third and fifth make the palette
  - minor = darker and muted, major = bright; extensions (7, maj7, sus) only nudge it,
    so colours stay steady while you hold a chord and change clearly when you switch
  - each strum also adds a soft twist/ripple that fades; harder hit = more warp
  - vibrato = wobble, playing harder = more glow
- **Test ring**: a circle that grows with volume. Quick check that sound is getting in.

## What the code measures

`features.js` turns the sound into values every frame. Modes read them from `f`.
Values marked 0..1 can go straight into a visual. All of them are listed live in the menu.

- **Volume**: `volume` 0..1, `intensity` (how hard over the last few seconds), `playing`, `clipping`
- **Attack**: `onset` (true on the frame a note starts), `attack` (1 on a hit, then fades), `attackStrength`, `attackSharpness` (pick vs thumb), `decay` (how faded the note is), `sinceOnset`
- **Speed**: `speed` 0..1, `notesPerSec`, `tempo` (BPM guess), `regularity` (how steady)
- **Pitch**: `hasPitch`, `note` ('A3'), `pitchClass` (0..11), `pitch` 0..1 (low E to high E), `cents`, `clarity`, `vibrato`
- **Timbre**: `brightness`, `warmth`, `noisiness`, `low` / `mid` / `high`
- **Harmony**: `chroma` (12 values, one per note name), `notesCount`, `chord` ('G', 'Am', 'E7'...)

Full descriptions are at the top of `features.js`.

Good to know:
- Pitch works on single notes. On chords `hasPitch` is false; use `chord` / `chroma` instead.
- Chords: about 94% right root + major/minor on a real acoustic recording (85% exact name),
  named about 0.16 s after you strum. Changes without a new strum (letting notes ring) follow in about 0.2 s.
  Knows major, minor, 7, m7, maj7, sus2, sus4, dim. Extensions are the shaky part (D vs Dmaj7, A vs Amaj7).
- Chord settings live in `feat.chordOpts` (tuned on a real recording, see Test).
- If attacks double-trigger or miss soft notes, change `feat.sensitivity` (default 1).

## Add a mode

Add an entry to `MODES` in `index.html`:

```js
myMode: {
  name: 'My mode',
  init(canvas) { /* runs once */ },
  draw(dt, f) { /* every frame: f.volume, f.attack, f.pitchClass ... */ },
},
```

## Test

```
node test/features.test.mjs
```

Plays fake guitar sounds into `features.js` and checks attacks, notes, chords and tempo. No browser needed.

```
node test/chords.test.mjs [recording.wav]
```

Scores chord detection on a real recording: Em7, A, Cmaj7, Bm7, G, D, C, Am, E, Em, Dsus2, E7,
each strummed 4 times with a short silence between. Record one from your interface with:

```
parecord --channels=1 --format=s16le --file-format=wav test/recordings/chords.wav
```

## Tips

- Turn off reverb/delay on the amp/interface. They smear the attacks.
- Keep the level so the **CLIP** light in the menu never turns red.
- On the THR30II use a clean model (Flat or Acoustic).

## Lower latency (Linux + PipeWire)

The default audio buffers add a noticeable delay. To shrink them:

```
# smaller system audio buffer (resets on reboot; set back with 0)
pw-metadata -n settings 0 clock.force-quantum 256

# Firefox-based browsers (Firefox, Zen): start with small buffers
PULSE_LATENCY_MSEC=5 firefox
```

The **Latency** section in the menu shows the buffer sizes and frame time.
Mandelbrot lowers its own resolution when frames run late ("detail 0.8×" next to the frame time) and raises it again when there is room.
