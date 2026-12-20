from __future__ import annotations

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)
from music_composer_agent.midi_minus_one import export_minus_one, inspect_tracks


def _source() -> bytes:
    return write_smf(MidiFile(1, 960, [
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Conductor", order=0),
            Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big"), order=1),
            Event(0, "meta", meta_type=0x58, payload=bytes((3, 2, 24, 8)), order=2),
            Event(1920, "meta", meta_type=0x2F, order=3),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Lead", order=0),
            Event(0, "midi", status=0xC0, data=bytes((5,)), order=1),
            Event(120, "midi", status=0x90, data=bytes((60, 90)), order=2),
            Event(240, "midi", status=0xB0, data=bytes((64, 127)), order=3),
            Event(360, "sysex", status=0xF0, payload=b"\x7d\x01\xf7", order=4),
            Event(480, "midi", status=0x80, data=bytes((60, 0)), order=5),
            Event(600, "midi", status=0x90, data=bytes((62, 70)), order=6),
            Event(720, "midi", status=0x90, data=bytes((62, 0)), order=7),
            Event(1920, "meta", meta_type=0x2F, order=8),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Bass", order=0),
            Event(0, "midi", status=0xC2, data=bytes((34,)), order=1),
            Event(0, "midi", status=0x92, data=bytes((40, 77)), order=2),
            Event(960, "midi", status=0x82, data=bytes((40, 0)), order=3),
            Event(1920, "meta", meta_type=0x2F, order=4),
        ]),
        Track([
            Event(1920, "meta", meta_type=0x03, payload=b"Empty", order=0),
            Event(1920, "meta", meta_type=0x2F, order=1),
        ]),
    ]))


def _event_signature(event: Event) -> tuple[object, ...]:
    return (
        event.tick,
        event.kind,
        event.status,
        event.data,
        event.meta_type,
        event.payload,
    )


def test_inspect_tracks_keeps_physical_indices_and_aggregates_notes() -> None:
    tracks = inspect_tracks(_source())

    assert [(track["track_index"], track["name"], track["note_count"])
            for track in tracks] == [
                (0, "Conductor", 0),
                (1, "Lead", 2),
                (2, "Bass", 1),
                (3, "Empty", 0),
            ]
    assert tracks[1]["instrument"] == "electric"
    assert tracks[2]["instrument"] == "bass"


def test_export_removes_only_selected_note_messages_and_preserves_global_events(tmp_path) -> None:
    source = _source()
    destination = tmp_path / "nested" / "minus-one.mid"

    excluded = export_minus_one(source, destination, [1])

    assert excluded == [{
        "track_index": 1,
        "name": "Lead",
        "instrument": "electric",
        "note_count": 2,
    }]
    output = read_smf(destination.read_bytes())
    original = read_smf(source)
    assert (output.format, output.division, len(output.tracks)) == (1, 960, 4)
    assert [
        (track_index, _event_signature(event))
        for track_index, track in enumerate(output.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type in (0x51, 0x58)
    ] == [
        (track_index, _event_signature(event))
        for track_index, track in enumerate(original.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type in (0x51, 0x58)
    ]
    assert [
        _event_signature(event)
        for event in output.tracks[1].events
    ] == [
        _event_signature(event)
        for event in original.tracks[1].events
        if not (event.kind == "midi" and event.status & 0xF0 in (0x80, 0x90))
    ]
    assert [note.track for note in pair_notes(output)[0]] == [2]
    assert [(note.pitch, note.start, note.end) for note in pair_notes(output)[0]] == [
        (40, 0, 960),
    ]
    assert [(event.tick, event.kind) for event in output.tracks[1].events] == [
        (0, "meta"),
        (0, "midi"),
        (240, "midi"),
        (360, "sysex"),
        (1920, "meta"),
    ]


def test_export_accepts_path_source_and_rejects_same_destination(tmp_path) -> None:
    source_path = tmp_path / "input.mid"
    source_path.write_bytes(_source())

    excluded = export_minus_one(source_path, tmp_path / "output.mid", [2])

    assert excluded[0]["name"] == "Bass"
    with pytest.raises(ValueError, match="不能相同"):
        export_minus_one(source_path, source_path, [2])


@pytest.mark.parametrize("indices", [[-1], [4], [1, 1]])
def test_export_rejects_out_of_range_or_duplicate_indices_without_writing(tmp_path, indices) -> None:
    destination = tmp_path / "out.mid"

    with pytest.raises(ValueError):
        export_minus_one(_source(), destination, indices)

    assert not destination.exists()


@pytest.mark.parametrize("indices", [[True], [1.0], "1"])
def test_export_rejects_non_integer_index_values(tmp_path, indices) -> None:
    with pytest.raises(TypeError):
        export_minus_one(_source(), tmp_path / "out.mid", indices)
