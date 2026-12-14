from __future__ import annotations

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    read_smf,
    write_smf,
)
from music_composer_agent.stem_export import export_midi_track


def _source() -> bytes:
    return write_smf(MidiFile(1, 480, [
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Song"),
            Event(0, "meta", meta_type=0x51, payload=b"\x07\xa1\x20"),
            Event(0, "meta", meta_type=0x58, payload=b"\x03\x02\x18\x08"),
            Event(960, "meta", meta_type=0x51, payload=b"\x06\x1a\x80"),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Bass"),
            Event(0, "midi", status=0xC1, data=bytes((32,))),
            Event(120, "midi", status=0x91, data=bytes((43, 87))),
            Event(360, "midi", status=0x81, data=bytes((43, 17))),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Drums"),
            Event(0, "midi", status=0x99, data=bytes((36, 110))),
            Event(60, "midi", status=0x89, data=bytes((36, 7))),
        ]),
    ]))


def _signature(track: Track) -> tuple[tuple[object, ...], ...]:
    return tuple(
        (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)
        for event in track.events
        if not (event.kind == "meta" and event.meta_type == 0x2F)
    )


def test_export_selected_track_preserves_timing_instrument_and_global_metadata() -> None:
    original = read_smf(_source())

    exported = read_smf(export_midi_track(_source(), 1))

    assert exported.format == 0
    assert exported.division == original.division
    assert len(exported.tracks) == 1
    assert _signature(exported.tracks[0]) == (
        (0, "meta", 0, b"", 0x51, b"\x07\xa1\x20"),
        (0, "meta", 0, b"", 0x58, b"\x03\x02\x18\x08"),
        (0, "meta", 0, b"", 0x03, b"Bass"),
        (0, "midi", 0xC1, b"\x20", None, b""),
        (120, "midi", 0x91, b"+W", None, b""),
        (360, "midi", 0x81, b"+\x11", None, b""),
        (960, "meta", 0, b"", 0x51, b"\x06\x1a\x80"),
    )
    end_event = next(
        event for event in exported.tracks[0].events
        if event.kind == "meta" and event.meta_type == 0x2F
    )
    assert end_event.tick == 960
    assert not any(event.kind == "midi" and event.status & 0x0F == 9 for event in exported.tracks[0].events)


def test_export_drum_track_keeps_channel_timing_and_track_name() -> None:
    exported = read_smf(export_midi_track(_source(), 2))

    assert _signature(exported.tracks[0]) == (
        (0, "meta", 0, b"", 0x51, b"\x07\xa1\x20"),
        (0, "meta", 0, b"", 0x58, b"\x03\x02\x18\x08"),
        (0, "meta", 0, b"", 0x03, b"Drums"),
        (0, "midi", 0x99, b"$n", None, b""),
        (60, "midi", 0x89, b"$\x07", None, b""),
        (960, "meta", 0, b"", 0x51, b"\x06\x1a\x80"),
    )


def test_export_preserves_selected_track_end_after_last_event() -> None:
    source = write_smf(MidiFile(1, 480, [
        Track([
            Event(0, "meta", meta_type=0x51, payload=b"\x07\xa1\x20"),
        ]),
        Track([
            Event(120, "midi", status=0x91, data=bytes((43, 87))),
            Event(360, "midi", status=0x81, data=bytes((43, 17))),
            Event(840, "meta", meta_type=0x2F),
        ]),
    ]))

    exported = read_smf(export_midi_track(source, 1))

    end_event = next(
        event for event in exported.tracks[0].events
        if event.kind == "meta" and event.meta_type == 0x2F
    )
    assert end_event.tick == 840


def test_export_accepts_paths_and_rejects_invalid_track_indexes(tmp_path) -> None:
    source_path = tmp_path / "source.mid"
    source_path.write_bytes(_source())

    assert read_smf(export_midi_track(source_path, 1)).tracks[0].events
    for invalid_index in (-1, 3):
        with pytest.raises(ValueError):
            export_midi_track(_source(), invalid_index)
    for invalid_index in (True, 1.0):
        with pytest.raises(TypeError):
            export_midi_track(_source(), invalid_index)
