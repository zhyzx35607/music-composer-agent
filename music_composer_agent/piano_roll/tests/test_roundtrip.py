from __future__ import annotations

from pathlib import Path

from music_backend.midi_timeline.midi_timeline import (
    MidiFile,
    pair_notes,
    read_smf,
)
from music_composer_agent.piano_roll import (
    export_midi,
    import_midi,
    load_project,
    save_project,
)

EXAMPLE = Path(__file__).parents[3] / "examples" / "piano_roll" / "short-melody.mid"


def _signature(track: object) -> tuple[tuple[object, ...], ...]:
    return tuple(
        (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)
        for event in track.events
    )


def _tempo_events(midi: MidiFile) -> tuple[tuple[int, int, int, bytes], ...]:
    return tuple(
        (track_index, event.tick, event.meta_type, event.payload)
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    )


def test_edit_save_reopen_and_export_preserves_other_tracks_and_tempo(tmp_path: Path) -> None:
    source = read_smf(EXAMPLE.read_bytes())
    project = import_midi(EXAMPLE.read_bytes(), selected_track=1)
    assert project["track_name"] == "Morning Sketch - Melody"
    assert len(project["notes"]) == 16

    first = project["notes"][0]
    first["pitch"] = 72
    first["duration"] = 320
    first["velocity"] = 101
    project["notes"].pop(1)
    project["notes"].append({
        "id": "added-note",
        "channel": 0,
        "pitch": 55,
        "velocity": 64,
        "start": 3900,
        "duration": 180,
    })

    path = tmp_path / "sketch.pianoroll.json"
    save_project(project, path)
    reopened = load_project(path)
    exported = read_smf(export_midi(reopened))

    assert _signature(exported.tracks[0]) == _signature(source.tracks[0])
    assert _signature(exported.tracks[2]) == _signature(source.tracks[2])
    assert _tempo_events(exported) == _tempo_events(source)
    notes, findings = pair_notes(MidiFile(exported.format, exported.division, [exported.tracks[1]]))
    assert not findings
    assert len(notes) == 16
    assert (notes[0].pitch, notes[0].velocity, notes[0].start, notes[0].duration) == (72, 101, 0, 320)
    assert (notes[-1].pitch, notes[-1].velocity, notes[-1].start, notes[-1].duration) == (55, 64, 3900, 180)


def test_example_contains_original_two_tempo_sections_and_untouched_track() -> None:
    midi = read_smf(EXAMPLE.read_bytes())
    assert midi.format == 1
    assert len(midi.tracks) == 3
    assert len(_tempo_events(midi)) == 2
    notes, findings = pair_notes(MidiFile(midi.format, midi.division, [midi.tracks[1]]))
    assert not findings
    assert len(notes) == 16
    bass, bass_findings = pair_notes(MidiFile(midi.format, midi.division, [midi.tracks[2]]))
    assert not bass_findings
    assert len(bass) == 4
