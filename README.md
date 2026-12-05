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
- **Test ring**: a circle that grows with volume. Quick check that sound is getting in.

## Code

- `features.js`: turns the sound into values every frame (volume, attacks, speed, pitch, tone, chord). The full list is at the top of the file.
- `modes/`: one file per mode. To add one, copy `modes/ring.js` and add it to `modes/index.js`.
- `main.js`, `menu.js`, `input.js`, `style.css`: the page itself.
- `test/`: run `node test/features.test.mjs` and `node test/chords.test.mjs`. No browser needed.

## Tips

- Turn off reverb and delay on the amp. They smear the attacks.
- Keep the **CLIP** light in the menu from turning red.
- Less delay on Linux (PipeWire):

```
pw-metadata -n settings 0 clock.force-quantum 256   # resets on reboot
PULSE_LATENCY_MSEC=5 firefox                        # Firefox-based browsers
```
