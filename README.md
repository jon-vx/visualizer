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

- **☰ button** or **Esc**: show/hide the menu
- **Mode**: pick a visual
- **Input**: pick the audio device, start/stop
- **Device / Sound / Latency**: live info to check everything is working

## Modes

- **Mandelbrot**: zooms into the Mandelbrot set
  - louder = faster zoom and brighter
  - each strum/pluck = a push and a flash
  - note played = colour (each note has its own colour)
  - brighter tone = wider colour spread
- **Test ring**: a circle that grows with volume. Quick check that sound is getting in.

## What the code measures

| value | meaning |
|---|---|
| `audio.level` | how loud (0 to 1) |
| `audio.bright` | how bright the tone is (0 to 1) |
| `audio.pitch` | note frequency in Hz (0 if none, e.g. chords) |
| `audio.kick` | jumps to 1 on each strum/pluck, then fades |

New modes go in the `MODES` list in `index.html` and just read these values.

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

The **Latency** section in the menu shows the buffer sizes and frame time. Frame time over ~17 ms means the visual is too heavy for the GPU.
