# Guitar visualizer

![Graph mode](docs/images/graph.jpg)

# Description

This browser app draws the notes, chords and rhythm you play on guitar. It works with a mic, an audio interface or a song you drop onto the page. Your audio stays on your device.

It listens for loudness, attacks, pitch, separate notes and chords, then hands them to one of seven visual modes. Chords set the colours in every mode.

Try **Constellation**. Strum D major and three stars light up in a triangle. Switch to D minor and the triangle flips.

To run the code yourself, go to [Installation](#installation). To just play, go to [Usage](#usage).

# Installation

You only need a browser and Python 3. There is nothing to build or install.

1. Clone the repo: `git clone https://github.com/jon-vx/visualizer.git`
2. Go into the folder: `cd visualizer`
3. Start a local server: `python3 -m http.server 8000`
4. Open [localhost:8000](http://localhost:8000) in Chrome or Firefox.

The audio analysis has its own tests that run in Node.js. See [test/README.md](test/README.md).

# Usage

Open the live app: [jon-vx.github.io/visualizer](https://jon-vx.github.io/visualizer/)

1. Press **Start** under **Guitar** and allow mic access.
2. Choose your input: a pickup through an audio interface, or a mic.
3. Using a laptop or room mic? Turn on **Room mic** and stay quiet for two seconds while it measures the background noise. Leave it off for a pickup.
4. Pick a mode from the menu and play.

You can also open or drop an audio file under **Track**. To play along with it, uncheck **Visuals follow the track** and wear headphones, so only your guitar drives the visuals.

| Key | Action |
| --- | --- |
| **Esc** | Show or hide the menu |
| **Space** | Play or pause the track |

# Visuals

## Breezin’

Traces the melody over a rolling sea. Chords colour the sky. **Smoothing** lengthens the trail and **Punch** brightens the reflections.

![Breezin’ mode](docs/images/breezin.jpg)

## Ink

Each note is a drop of colour that spreads through water.

![Ink mode](docs/images/ink.jpg)

## Deep space

Traces bends and vibrato across the sky.

![Deep space mode](docs/images/space.jpg)

## Mandelbrot

Zooms into the fractal. It zooms faster as you pick faster.

![Mandelbrot mode](docs/images/mandelbrot.jpg)

## Graph

Shows each note as a sine wave and their sum in white. (Screenshot at the top.)

## Constellation and Test ring

**Constellation** lights up the notes of each chord as stars on a grid, so chord shapes become triangles. **Test ring** grows with volume. Use it to check your input.

# Common problems and solutions

1. **Q:** The visuals barely react, or the chords are wrong.

   **A:** Turn off reverb and delay on your amp or interface. They smear the attacks. If you use a laptop or room mic, turn on **Room mic**.

2. **Q:** The **CLIP** light in the menu turns red.

   **A:** Your input is too loud. Turn down the gain on your interface until it stays off.

3. **Q:** The visuals react to the track, not my guitar.

   **A:** Uncheck **Visuals follow the track** and wear headphones, so the mic doesn't pick up the speakers.

4. **Q:** There is a noticeable delay on Linux.

   **A:** With PipeWire, lower the buffer size (this resets on reboot). For Firefox-based browsers, also start the browser with a low Pulse latency:

   ```
   pw-metadata -n settings 0 clock.force-quantum 256
   PULSE_LATENCY_MSEC=5 firefox
   ```

5. **Q:** I don't see any input devices.

   **A:** Press **Start** first. The browser only lists inputs after you allow mic access.

# Authors and acknowledgment

Thanks to:
- [GuitarSet](https://zenodo.org/records/3371780) (CC BY 4.0) for the acoustic guitar recordings with written chords, used to test and tune the chord and note detection.
- The Web Audio API, which does all the audio work in the browser with no libraries.

To add your own mode, copy [modes/ring.js](modes/ring.js) and add it to [modes/index.js](modes/index.js).
