# Guitar visualizer

[Open the visualizer](https://jon-vx.github.io/visualizer/)

This browser app draws the notes, chords and rhythm you play on guitar. It works with a mic, an audio interface or a song you drop onto the page. Your audio stays on your device.

Try **Constellation**. Strum D major and three stars light up in a triangle. Switch to D minor and the triangle flips.

## Playing live

Press **Start** under **Guitar**, allow mic access and choose your input. Give **Room mic** two quiet seconds to measure background noise. Turn it off for a pickup.

Playing along? Uncheck **Visuals follow the track** and wear headphones so only your guitar drives the visuals.

**Esc** toggles the menu. **Space** plays or pauses the track.

## Other modes

- **Breezin’** traces the melody over a rolling sea. Chords colour the sky. **Smoothing** lengthens the trail and **Punch** brightens the reflections.
- **Ink** turns each note into a drop of colour that spreads through water.
- **Deep space** traces bends and vibrato across the sky.
- **Mandelbrot** zooms faster as you pick faster.
- **Graph** shows each note as a wave and their sum in white.
- **Test ring** grows with volume. Use it to check your input.

## Run locally

Run `python3 -m http.server 8000` in the project folder and open [localhost:8000](http://localhost:8000).

[Audio analysis tests](test/README.md) · [Mode template](modes/ring.js)
