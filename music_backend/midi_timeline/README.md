# MIDI Timeline

`midi_timeline` is a dependency-free Standard MIDI File parser, writer, and deterministic timeline transformation package. It supports SMF formats 0 and 1 with PPQN timing, running status, meta events, and opaque SysEx payloads. Format 2 and SMPTE division are rejected explicitly.

From this directory, run:

```sh
python -m midi_timeline inspect song.mid
python -m midi_timeline transform song.mid quantized.mid --grid 120 --strength 1 --swing 1/8 --min-duration 12
python -m midi_timeline verify --seed 56 --files 500
```

`--grid` is in ticks. `--strength` ranges from zero (leave note boundaries in place) to one (move fully to the grid); `--swing` shifts odd grid points as a fraction of the grid spacing. `--same-pitch-overlap` chooses whether quantized same-pitch overlaps are allowed, truncated, or rejected. `--pairing-policy` selects FIFO or LIFO pairing for ambiguous overlapping same-pitch note streams, or rejects ambiguity.

The verifier uses only seeded, generated MIDI data. It checks semantic parse/write stability, exact tempo-map conversions at tempo boundaries, opaque event payload preservation, and duration/overlap constraints after quantization.
