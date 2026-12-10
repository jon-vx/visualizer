# visualizer

Live visuals in the browser that react to a guitar (or any audio input).

Made with an acoustic guitar going into a Yamaha THR30II (as a USB audio interface) on Linux.

## Run it

```
python3 -m http.server 8000
```

Open http://localhost:8000, click **☰** (top right), pick your input, press **start**.

## Menu

- **☰** or **Esc** opens and closes it. The button hides when the mouse is still.
- **Mode**: pick a visual.
- **Smoothing**: 0 = instant, 1 = calm.
- **Punch**: how hard each strum flashes.
- The rest is live info: device, level, what the code hears, latency.

## Modes

- **Mandelbrot**: zooms into the Mandelbrot set. Play faster = zoom faster, strum = flash, chord = colours.
- **Ink (jazz ballad)**: ink in water. Every note has its own colour and its own place on a ring. A new note lands as a bright drop with a ripple, then blooms into ink; a held note keeps a small light on. Tense chords churn the water and cool the light. When the tension resolves, it settles and warms. Smoothing = how long the ink lingers, punch = how big each drop is.
- **Constellation (jazz ballad)**: goes with Ink. Same notes and colours, but shows the harmony itself: a sky of stars where each star is a note. Chords join up into lines and glowing triangles (pointing up = major, down = minor), clashing notes pull a thin thread tight, and the view glides across the sky as the tune changes key. Smoothing = how slowly the view glides, punch = how big each flare is.
- **Deep space**: slow and wide, for long notes and big swells. A dark world in a drifting nebula with a ring of light round it: every note lights its own part of the ring in its own colour and sends an arc of light sailing outward, and held notes keep glowing while they ring. A single-note melody draws a ribbon across the sky that bends with bends and waves with vibrato. Smoothing = how long the light lingers, punch = how big each flare is.
- **Graph**: a Cartesian plane that plots what you play. Every note is a sine wave in its own colour and the white curve is their sum, so calm chords draw regular waves and clashing ones restless waves. Single notes draw a Lissajous figure from the interval just played, and the formula is written out in the corner. Smoothing = how long old curves linger, punch = how big each new note flares.
- **Test ring**: a circle that grows with volume. Quick check that sound is getting in.

## Code

- `features.js`: turns the sound into values every frame (volume, attacks, speed, pitch, tone, chord). The full list is at the top of the file.
- `modes/`: one file per mode. To add one, copy `modes/ring.js` and add it to `modes/index.js`.
- `modes/harmony.js`: shared by Ink, Constellation, Deep space and Graph. Note colours, which notes are sounding, how tense they are.
- `main.js`, `menu.js`, `input.js`, `style.css`: the page itself.
- `test/`: run `node test/features.test.mjs` and `node test/chords.test.mjs`. No browser needed.

## Testing chords on real recordings

`node test/guitarset.test.mjs` scores the chord detector on [GuitarSet](https://zenodo.org/records/3371780): 180 chord-only takes of acoustic guitar with the chords written down (CC BY 4.0). Get the data once (about 720 MB, not kept in git):

```
mkdir -p test/recordings/guitarset && cd test/recordings/guitarset
curl -LO https://zenodo.org/records/3371780/files/annotation.zip
curl -LO https://zenodo.org/records/3371780/files/audio_mono-pickup_mix.zip
unzip annotation.zip -d annotation
unzip audio_mono-pickup_mix.zip '*_comp_mix.wav' -d audio
```

- `node test/notes.test.mjs` scores the separate notes (the `notes` value the jazz modes draw from): how often they are right and how fast a new note shows up. For the solo takes too: `unzip audio_mono-pickup_mix.zip '*Jazz*_solo_mix.wav' -d audio`.
- Default is the jazz and bossa nova takes. Pass part of a file name to pick others: `node test/guitarset.test.mjs Rock`, or `.` for all.
- Check `node test/chords.test.mjs` too after changing the detector, so one doesn't get better at the cost of the other.

## Tips

- Turn off reverb and delay on the amp. They smear the attacks.
- Keep the **CLIP** light in the menu from turning red.
- Less delay on Linux (PipeWire):

```
pw-metadata -n settings 0 clock.force-quantum 256   # resets on reboot
PULSE_LATENCY_MSEC=5 firefox                        # Firefox-based browsers
```
