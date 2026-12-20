from __future__ import annotations

from copy import deepcopy

import pytest

from music_backend.midi_timeline.midi_timeline import pair_notes, read_smf
from music_composer_agent.midi_export import write_midi_from_music_json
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
