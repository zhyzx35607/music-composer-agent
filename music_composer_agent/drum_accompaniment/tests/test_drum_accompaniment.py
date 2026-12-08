from __future__ import annotations

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    read_smf,
    write_smf,
)
from music_composer_agent.drum_accompaniment import create_project, export_midi


def _source_midi(numerator: int = 4) -> bytes:
    division = 480
    end = 8 * 4 * division
    melody = Track([
        Event(0, "meta", meta_type=0x51, payload=(625_000).to_bytes(3, "big"), order=0),
        Event(0, "meta", meta_type=0x58, payload=bytes((numerator, 2, 24, 8)), order=1),
        Event(0, "midi", status=0x90, data=bytes((60, 90)), order=2),
        Event(end, "midi", status=0x80, data=bytes((60, 0)), order=3),
        Event(end, "meta", meta_type=0x2F, order=4),
    ])
    return write_smf(MidiFile(1, division, [melody]))


def test_three_patterns_generate_distinct_hits_in_selected_bars_and_export_on_channel_10() -> None:
    source = _source_midi()
    projects = {
        pattern: create_project(source, {"pattern": pattern, "startBar": 2, "endBar": 3, "bpm": 132})
        for pattern in ("pop", "rock", "light")
    }
    signatures = {
        pattern: {(note["tick"], note["pitch"]) for note in project["drum_notes"]}
        for pattern, project in projects.items()
    }
    assert signatures["pop"] != signatures["rock"]
    assert signatures["light"] != signatures["pop"]
    assert all(1_920 <= note["tick"] < 5_760 for project in projects.values() for note in project["drum_notes"])

    midi = read_smf(export_midi(projects["rock"]))
    hits = [
        event for event in midi.tracks[-1].events
        if event.kind == "midi" and event.status & 0xF0 == 0x90 and event.data[1] > 0
    ]
    assert len(hits) == len(projects["rock"]["drum_notes"])
    assert all(event.status & 0x0F == 9 for event in hits)
    original_events = read_smf(source).tracks[0].events
    exported_events = midi.tracks[0].events
    assert [event for event in exported_events if event.kind == "midi"] == [
        event for event in original_events if event.kind == "midi"
    ]
    tempo = next(event for event in exported_events if event.kind == "meta" and event.meta_type == 0x51)
    assert round(60_000_000 / int.from_bytes(tempo.payload, "big")) == 132


def test_rejects_non_4_4_and_replaces_only_its_marked_track() -> None:
    with pytest.raises(ValueError, match="仅支持 4/4"):
        create_project(_source_midi(3), {"pattern": "light"})

    source = read_smf(_source_midi())
    source.tracks.append(Track([
        Event(0, "meta", meta_type=0x03, payload="用户鼓轨".encode(), order=0),
        Event(0, "midi", status=0x99, data=bytes((40, 80)), order=1),
        Event(120, "midi", status=0x89, data=bytes((40, 0)), order=2),
        Event(120, "meta", meta_type=0x2F, order=3),
    ]))
    first = export_midi(create_project(write_smf(source), {"pattern": "pop"}))
    replacement = export_midi(create_project(first, {"pattern": "rock"}))
    midi = read_smf(replacement)

    assert len(midi.tracks) == 3
    assert midi.tracks[1].events == source.tracks[1].events
    assert sum(
        event.kind == "meta" and event.meta_type == 0x7F
        for event in midi.tracks[-1].events
    ) == 1

