# Backing band example

`short-melody.mid` is an original four-bar monophonic melody in 4/4 at 100 BPM. Try it from the repository root:

```sh
python -m music_composer_agent.backing_band arrange examples/backing_band/short-melody.mid --chords "C Am F G" --style pop --out ./song
```

The result is `song.mid` with the melody, bass, chords, and drums on named tracks, plus a locally synthesized `song.wav`. Try `--style rock` and `--style swing` to compare grooves.
