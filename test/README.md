# Audio analysis tests

Run the commands from the project root with a recent version of Node.js. The scripts print scores so you can compare changes to the detector.

## Generated audio

`node test/features.test.mjs` checks single notes, strums, held chords, fast runs and soft picking. It needs no recordings.

## Your own guitar

Record a 16-bit PCM WAV. Strum each chord a few times and leave about two seconds of silence between chords. Pass the file and the chords in the order you played them.

```sh
node test/chords.test.mjs take.wav Em7 A Cmaj7 Bm7 G D C Am E Em Dsus2 E7
```

Without arguments the script expects `test/recordings/chords.wav` in the order above. Git ignores `test/recordings/`.

## GuitarSet

[GuitarSet](https://zenodo.org/records/3371780) includes 180 acoustic guitar accompaniment takes with chord labels (CC BY 4.0). Download the pickup mixes and annotations once, about 720 MB in total.

```sh
(
  mkdir -p test/recordings/guitarset
  cd test/recordings/guitarset || exit 1
  curl -fLO https://zenodo.org/records/3371780/files/annotation.zip
  curl -fLO https://zenodo.org/records/3371780/files/audio_mono-pickup_mix.zip
  unzip annotation.zip -d annotation
  unzip audio_mono-pickup_mix.zip '*_comp_mix.wav' -d audio
)
```

- `node test/guitarset.test.mjs` scores jazz and bossa nova chords. Append `Rock` to pick a genre or `.` for all takes.
- `KEY=notes node test/notes.test.mjs` checks which notes the visual modes receive and how quickly they appear. The default genre is jazz. Omit `KEY=notes` to score chroma.
- To include jazz solos, run `unzip audio_mono-pickup_mix.zip '*Jazz*_solo_mix.wav' -d audio` inside `test/recordings/guitarset/`.

Run both the GuitarSet and the single-recording checks after changing the chord detector. A change that helps with one can hurt the other.

## Room mic

Prefix a command with `MIC=1` to simulate a quiet laptop mic with echo, weak bass and fan noise. This also turns on room mic processing. Use `MIC=-55` for a louder fan or add `ROOM=0` to compare the same signal without processing.

```sh
MIC=1 node test/chords.test.mjs
MIC=1 ROOM=0 node test/chords.test.mjs
```
