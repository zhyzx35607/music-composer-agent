# Tap-rhythm patterns

Pattern JSON contains a loop length in quarter-note beats and recorded hits:

```json
{
  "loop_beats": 4,
  "tempo_bpm": 112,
  "quantization": "sixteenth",
  "retain_original": false,
  "hits": [
    {"drum": "kick", "beat": 0.02, "velocity": 108},
    {"drum": "hat", "beat": 0.48, "velocity": 68},
    {"drum": "snare", "beat": 1.04, "velocity": 100}
  ]
}
```

`kick`, `snare`, and `hat` export as General MIDI percussion pitches 36, 38,
and 42 on channel 10. Loop positions wrap; eighth-note quantization snaps to
0.5-beat subdivisions and sixteenth-note quantization to 0.25-beat subdivisions.

```sh
python -m music_composer_agent.tap_rhythm preview pattern.tap.json
python -m music_composer_agent.tap_rhythm export pattern.tap.json --out drums.mid
music-composer tap-rhythm apply pattern.tap.json score.music.json --out arranged.music.json
```

When quantization is enabled, choose `retain_original` in the JSON or pass
`--timing original` / `--timing quantized` to `apply` or `export`. The browser
workstation uses the same pattern data in its existing score and MIDI paths.
