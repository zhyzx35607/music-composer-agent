# Piano-roll project files

Import a melodic track into an editable JSON project, update its `notes` array, then export it back to Standard MIDI. The project embeds the exact source file and its tempo map. Export replaces note events in the selected track while retaining its metadata and all other tracks.

```sh
python -m music_composer_agent.piano_roll import examples/piano_roll/short-melody.mid --track 1 --out song.pianoroll.json
python -m music_composer_agent.piano_roll export song.pianoroll.json --out edited.mid
```

Each note has an `id`, MIDI `channel`, `pitch`, `velocity`, start tick, and duration in ticks. The source file and tempo map stay unchanged when notes are edited.
