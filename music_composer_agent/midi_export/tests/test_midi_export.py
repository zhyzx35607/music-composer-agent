from __future__ import annotations

from copy import deepcopy

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)
from music_composer_agent.midi_export import write_midi_from_music_json
from music_composer_agent.midi_export.core import write_midi_from_smf
from music_composer_agent.midi_import import import_midi_track, inspect_midi


def _score() -> dict[str, object]:
    return {
        "title": "雨声",
        "tempo_bpm": 100,
        "time_signature": "3/4",
        "ticks_per_beat": 480,
        "total_beats": 4,
        "tracks": [
            {
                "name": "旋律",
                "channel": 0,
                "program": 10,
                "notes": [
                    {"pitch": 60, "start": 0.25, "duration": 1.5, "velocity": 93},
                ],
            },
            {
                "name": "低音",
                "channel": 2,
                "program": 38,
                "notes": [
                    {"pitch": 43, "start": 2, "duration": 0.5, "velocity": 67},
                ],
            },
        ],
    }


def _tempo_mpqn(path) -> int:
    tempo_events = _tempo_events(path)
    assert len(tempo_events) == 1
    return tempo_events[0][1]


def _tempo_events(path) -> list[tuple[int, int]]:
    midi = read_smf(path.read_bytes())
    return [
        (event.tick, int.from_bytes(event.payload, "big"))
        for event in midi.tracks[0].events
        if event.kind == "meta" and event.meta_type == 0x51
    ]


def test_export_preserves_track_metadata_and_note_timing(tmp_path) -> None:
    output = tmp_path / "subdirectory" / "score.mid"

    result = write_midi_from_music_json(_score(), output)

    assert result == output
    midi = read_smf(output.read_bytes())
    assert midi.format == 1
    assert midi.division == 480
    assert len(midi.tracks) == 3
    descriptors = inspect_midi(output)["tracks"]
    assert [(track["name"], track["channel"], track["program"])
            for track in descriptors] == [("旋律", 0, 10), ("低音", 2, 38)]

    notes, findings = pair_notes(midi)
    assert not findings
    assert [(note.track, note.channel, note.pitch, note.velocity, note.start, note.end)
            for note in notes] == [(1, 0, 60, 93, 120, 840), (2, 2, 43, 67, 960, 1200)]

    imported = import_midi_track(output, track_index=1)
    assert imported["tracks"][0]["notes"] == [
        {"pitch": 60, "start": 0.25, "duration": 1.5, "velocity": 93},
    ]


@pytest.mark.parametrize(
    ("ratio", "expected_mpqn"),
    [(0.5, 1_200_000), (1.0, 600_000), (2.0, 300_000)],
)
def test_tempo_ratio_scales_tempo_without_moving_notes(
    tmp_path, ratio: float, expected_mpqn: int
) -> None:
    output = tmp_path / f"score-{ratio}.mid"

    write_midi_from_music_json(_score(), output, tempo_ratio=ratio)

    assert _tempo_mpqn(output) == expected_mpqn
    notes, findings = pair_notes(read_smf(output.read_bytes()))
    assert not findings
    assert [(note.track, note.channel, note.pitch, note.start, note.end)
            for note in notes] == [(1, 0, 60, 120, 840), (2, 2, 43, 960, 1200)]


def test_tempo_events_preserve_ticks_and_scale_every_mpqn(tmp_path) -> None:
    score = _score()
    score.pop("tempo_bpm")
    score["tempo_events"] = [
        {"tick": 0, "microseconds_per_beat": 500_000},
        {"tick": 960, "microseconds_per_beat": 600_000},
        {"tick": 1_920, "microseconds_per_beat": 400_000},
    ]
    output = tmp_path / "tempo-events.mid"

    write_midi_from_music_json(score, output, tempo_ratio=0.5)

    assert _tempo_events(output) == [
        (0, 1_000_000),
        (960, 1_200_000),
        (1_920, 800_000),
    ]


@pytest.mark.parametrize(
    ("ratio", "expected_default", "expected_explicit"),
    [(0.5, 1_000_000, 1_200_000), (1.0, 500_000, 600_000), (2.0, 250_000, 300_000)],
)
def test_late_tempo_events_start_with_scaled_default_without_moving_notes(
    tmp_path, ratio: float, expected_default: int, expected_explicit: int
) -> None:
    score = _score()
    score["tempo_events"] = [{"tick": 960, "microseconds_per_beat": 600_000}]
    original = deepcopy(score)
    output = tmp_path / "late-tempo.mid"

    write_midi_from_music_json(score, output, tempo_ratio=ratio)

    assert _tempo_events(output) == [(0, expected_default), (960, expected_explicit)]
    assert score == original
    notes, findings = pair_notes(read_smf(output.read_bytes()))
    assert not findings
    assert [(note.track, note.channel, note.pitch, note.velocity, note.start, note.end)
            for note in notes] == [(1, 0, 60, 93, 120, 840), (2, 2, 43, 67, 960, 1200)]


def test_unsorted_tempo_events_with_tick_zero_do_not_add_default(tmp_path) -> None:
    score = _score()
    score["tempo_events"] = [
        {"tick": 960, "microseconds_per_beat": 600_000},
        {"tick": 0, "microseconds_per_beat": 400_000},
    ]
    output = tmp_path / "unsorted-tempo.mid"

    write_midi_from_music_json(score, output, tempo_ratio=0.5)

    assert _tempo_events(output) == [(0, 800_000), (960, 1_200_000)]


def test_missing_tempo_defaults_to_500000_mpqn_and_applies_ratio(tmp_path) -> None:
    score = _score()
    score.pop("tempo_bpm")
    output = tmp_path / "default-tempo.mid"

    write_midi_from_music_json(score, output)
    assert _tempo_mpqn(output) == 500_000

    write_midi_from_music_json(score, output, tempo_ratio=0.5)
    assert _tempo_mpqn(output) == 1_000_000


def test_export_does_not_mutate_input_score(tmp_path) -> None:
    score = _score()
    original = deepcopy(score)

    write_midi_from_music_json(score, tmp_path / "score.mid", tempo_ratio=0.5)

    assert score == original


@pytest.mark.parametrize(
    ("ratio", "error_type"),
    [
        (0, ValueError),
        (-1, ValueError),
        (float("nan"), ValueError),
        (float("inf"), ValueError),
        (-float("inf"), ValueError),
        (True, TypeError),
        ("fast", TypeError),
    ],
)
def test_tempo_ratio_must_be_finite_and_positive(tmp_path, ratio, error_type) -> None:
    with pytest.raises(error_type, match="tempo_ratio"):
        write_midi_from_music_json(_score(), tmp_path / "score.mid", tempo_ratio=ratio)


@pytest.mark.parametrize("ratio", [1e-9, 1e9])
def test_tempo_ratio_rejects_scaled_tempo_outside_midi_range(tmp_path, ratio: float) -> None:
    with pytest.raises(ValueError, match="缩放后的 MIDI 速度"):
        write_midi_from_music_json(_score(), tmp_path / "score.mid", tempo_ratio=ratio)


@pytest.mark.parametrize("tempo_bpm", [3, 120_000_000])
def test_export_rejects_tempos_outside_three_byte_midi_range(tmp_path, tempo_bpm) -> None:
    score = _score()
    score["tempo_bpm"] = tempo_bpm

    with pytest.raises(ValueError, match="tempo_bpm 超出 MIDI 支持范围"):
        write_midi_from_music_json(score, tmp_path / "score.mid")


def test_empty_score_does_not_create_output_directory(tmp_path) -> None:
    output = tmp_path / "not-created" / "score.mid"
    score = {"tracks": [{"name": "rest", "notes": []}]}

    with pytest.raises(ValueError, match="当前作品没有可导出的音符"):
        write_midi_from_music_json(score, output)

    assert not output.parent.exists()
    assert not output.exists()


@pytest.mark.parametrize(
    "score",
    [
        {"tracks": "not-an-array"},
        {"tracks": ["not-an-object"]},
        {"tracks": [{"notes": "not-an-array"}]},
        {"tracks": [{"notes": ["not-an-object"]}]},
    ],
)
def test_export_rejects_non_array_or_non_object_parts(tmp_path, score) -> None:
    with pytest.raises(TypeError):
        write_midi_from_music_json(score, tmp_path / "score.mid")


def _event_signature(event: Event) -> tuple[object, ...]:
    return (
        event.tick,
        event.kind,
        event.status,
        event.data,
        event.meta_type,
        event.payload,
    )


def test_smf_tempo_ratio_preserves_format_division_events_and_ticks(tmp_path) -> None:
    source = write_smf(MidiFile(
        1,
        960,
        [
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"tempo map", order=0),
                Event(0, "meta", meta_type=0x51,
                      payload=(600_000).to_bytes(3, "big"), order=1),
                Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=2),
                Event(480, "meta", meta_type=0x51,
                      payload=(400_000).to_bytes(3, "big"), order=3),
                Event(960, "meta", meta_type=0x2F, order=4),
            ]),
            Track([
                Event(0, "midi", status=0x90, data=bytes((60, 90)), order=0),
                Event(240, "sysex", status=0xF0, payload=b"\x7d\x01\xf7", order=1),
                Event(720, "midi", status=0x80, data=bytes((60, 0)), order=2),
                Event(960, "meta", meta_type=0x2F, order=3),
            ]),
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"drums", order=0),
                Event(0, "midi", status=0xB9, data=bytes((7, 100)), order=1),
                Event(120, "midi", status=0x99, data=bytes((36, 110)), order=2),
                Event(360, "midi", status=0x89, data=bytes((36, 64)), order=3),
                Event(960, "meta", meta_type=0x2F, order=4),
            ]),
        ],
    ))
    output = tmp_path / "scaled.mid"

    write_midi_from_smf(source, output, tempo_ratio=0.5)

    original = read_smf(source)
    scaled = read_smf(output.read_bytes())
    assert (scaled.format, scaled.division) == (original.format, original.division)
    assert len(scaled.tracks) == len(original.tracks) == 3
    assert [
        [(event.tick, int.from_bytes(event.payload, "big"))
         for event in track.events
         if event.kind == "meta" and event.meta_type == 0x51]
        for track in scaled.tracks
    ] == [[(0, 1_200_000), (480, 800_000)], [], []]
    for original_track, scaled_track in zip(original.tracks, scaled.tracks):
        original_non_tempo = [
            _event_signature(event)
            for event in original_track.events
            if not (event.kind == "meta" and event.meta_type == 0x51)
        ]
        scaled_non_tempo = [
            _event_signature(event)
            for event in scaled_track.events
            if not (event.kind == "meta" and event.meta_type == 0x51)
        ]
        assert scaled_non_tempo == original_non_tempo
    assert scaled.tracks[2].events == original.tracks[2].events


def test_smf_without_tick_zero_tempo_gets_scaled_default_tempo(tmp_path) -> None:
    source = write_smf(MidiFile(
        0,
        480,
        [Track([
            Event(0, "meta", meta_type=0x03, payload=b"no tempo", order=0),
            Event(0, "midi", status=0x90, data=bytes((64, 80)), order=1),
            Event(480, "meta", meta_type=0x51,
                  payload=(600_000).to_bytes(3, "big"), order=2),
            Event(960, "meta", meta_type=0x2F, order=3),
        ])],
    ))
    output = tmp_path / "default.mid"

    write_midi_from_smf(source, output, tempo_ratio=2)

    midi = read_smf(output.read_bytes())
    assert midi.format == 0
    assert midi.division == 480
    assert [
        (event.tick, int.from_bytes(event.payload, "big"))
        for event in midi.tracks[0].events
        if event.kind == "meta" and event.meta_type == 0x51
    ] == [(0, 250_000), (480, 300_000)]
    assert [
        _event_signature(event)
        for event in midi.tracks[0].events
        if not (event.kind == "meta" and event.meta_type == 0x51)
    ] == [
        (0, "meta", 0, b"", 0x03, b"no tempo"),
        (0, "midi", 0x90, bytes((64, 80)), None, b""),
        (960, "meta", 0, b"", 0x2F, b""),
    ]


def test_smf_tempo_events_must_have_three_byte_mpqn(tmp_path) -> None:
    source = write_smf(MidiFile(
        0,
        480,
        [Track([
            Event(0, "meta", meta_type=0x51, payload=b"\x07\xa1", order=0),
            Event(0, "meta", meta_type=0x2F, order=1),
        ])],
    ))

    with pytest.raises(ValueError, match="3 字节 MPQN"):
        write_midi_from_smf(source, tmp_path / "invalid.mid")
