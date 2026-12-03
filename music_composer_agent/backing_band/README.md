# Melody backing band

Add a deterministic bass line, chord part, and drum groove to a monophonic MIDI melody. The workflow uses **one chord per four-beat 4/4 bar**: `C Am F G` means four bars. Use `|` as a visual separator; it does not add a bar. Major, minor (`Am` or `Amin`), dominant seventh (`G7`), and rests (`N.C.` or `-`) are supported.

```sh
python -m music_composer_agent.backing_band arrange melody.mid --chords "C Am F G" --style pop --out ./song
```

The command writes `song.mid` and `song.wav`. The MIDI keeps the source tracks, including the original melody, and appends named **Bass**, **Chords**, and **Drums** tracks. The WAV includes the source MIDI plus backing parts and is generated as 22.05 kHz, 16-bit PCM with a small procedural synthesizer; no proprietary samples or downloaded SoundFont are needed.

Choose `--style pop`, `--style rock`, or `--style swing`. Pop uses a steady drum backbeat and eighth-note hi-hats, rock adds a busier bass pulse and offbeat chords, and swing uses walking bass, triplet ride cymbal, and short chord comping. Every style places notes on a deterministic four-beat bar grid.

`--bpm 112` sets the tempo (40–240 BPM); if omitted, the source MIDI tempo is used, then 100 BPM if the file has none. `--volume 0.65` sets the backing part volume from 0 to 1. `--track 1` selects a zero-based melody track when the first track containing notes is not the melody. A `.mid`/`.wav` suffix on `--out` is accepted and removed before writing both files.

The browser workstation has the same chord, style, tempo, and backing-volume controls. Import a melody in **Variations**, choose the progression, then click **Arrange & play**; use the separate-track MIDI and playable WAV downloads to keep the arrangement.

Run the end-to-end smoke with `python scripts/smoke-backing-band.py`. It arranges the included [short melody](../../examples/backing_band/short-melody.mid) in all three styles, checks track labels, melody note preservation, rhythm positions, and WAV duration, then plays the pop WAV with `ffplay` when available.
