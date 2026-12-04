# Chord accompaniment examples

`progressions.json` contains three original progressions for trying the accompaniment form. Each entry includes suggested tempo and meter, a shared bar count per chord, and chord symbols you can paste into the progression field.

| Progression | Feel | Chords | Meter / tempo | Bars per chord |
| --- | --- | --- | --- | --- |
| Window Light | Warm pop | `C Am F G7` | 4/4 · 100 BPM | 1 |
| Blue Stair | Lilting | `Dm G7 C A7` | 3/4 · 84 BPM | 2 |
| Low Tide | Minor, resolving | `Em C Am B7` | 4/4 · 92 BPM | 1 |

Choose **Block chords** for piano harmony, **Broken chords** for a moving piano pattern, or **Root bass** for a low backing line. Adjust register and density to fit the melody. **Generate & play** adds the part as its own editable track and auditions the full composition through the transport; **Add track** inserts it without starting playback. The accompaniment follows the composition's current tempo and meter.

The same deterministic engine is available from the command line:

```sh
python -m music_composer_agent accompaniment --chords "C Am F G7" \
  --style broken --meter 4/4 --bars-per-chord 1 --out accompaniment.mid
```
