# Chord backing tracks

Generate a short, self-contained MIDI arrangement from chord symbols. Each symbol fills one 4/4 bar. Supported chords are major (`C`, `F#`, `Bb`), minor (`Am`, `F#m`, `Bbm`), dominant seventh (`G7`, `Bb7`), and rests (`N.C.` or `-`). Use `|` to make bar boundaries easier to read; it does not add a bar. Chord extensions, slash chords, and alternate meters are not part of this initial vocabulary.

```sh
python -m music_composer_agent.backing_tracks --chords 'C Am F G' --style straight --bpm 100 --out backing-track.mid
python -m music_composer_agent.backing_tracks --chords 'Dm' --style swing --bpm 120 --out swing.mid
```

A generated file has three named tracks: **Bass**, **Accompaniment**, and **Drums**. Its instruments and rhythm are synthesized from MIDI events; no recordings or soundfont are required. Straight uses even eighth-note hats and held chord blocks. Swing uses triplet offbeats, a ride-cymbal pattern, and shorter chord comping.

Edit the symbols between the quotes to make a new progression. For example, `C | Am | F | G7 | -` is a five-bar progression ending with a silent bar. Example, self-written progressions are in [examples/progressions.txt](examples/progressions.txt).

To play the file, open `backing-track.mid` in any MIDI-capable workstation or notation app, assign sounds to the three named tracks, and press Play. A quick first listen is `C Am F G` at 100 BPM in straight time; then generate the same progression with `--style swing` to hear the ride pattern and delayed triplet subdivisions.
