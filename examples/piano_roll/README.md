# Piano-roll example

`short-melody.mid` is an original four-bar MIDI arrangement. Its named melody track can be edited independently from the accompaniment, and the tempo changes from 100 to 120 BPM at tick 1920 to exercise tempo-preserving export.

Import the melody into a project from the repository root:

```sh
python -m music_composer_agent.piano_roll import examples/piano_roll/short-melody.mid --track 1 --out short-melody.pianoroll.json
```
