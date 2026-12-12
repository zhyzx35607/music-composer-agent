from __future__ import annotations

import pytest

from music_composer_agent.rhythm_patterns import (
    RhythmEvent,
    RhythmPattern,
    apply_rhythm_pattern,
    extract_rhythm_pattern,
    validate_rhythm_pattern,
)


def test_extracts_normalized_relative_timing_and_validates_named_pattern() -> None:
    notes = [
        {"pitch": 64, "start": 5.5, "duration": 0.25, "velocity": 81},
        {"pitch": 60, "start": 4, "duration": 0.5, "velocity": 99},
        {"pitch": 67, "start": 6, "duration": 1, "velocity": 73},
    ]

    pattern = extract_rhythm_pattern(notes, "  syncopated  ")

    assert pattern == RhythmPattern(
        "syncopated",
        (RhythmEvent(0, 0.5), RhythmEvent(1.5, 0.25), RhythmEvent(2, 1)),
    )
    assert pattern.to_dict() == {
        "name": "syncopated",
        "events": [
            {"start": 0, "duration": 0.5},
            {"start": 1.5, "duration": 0.25},
            {"start": 2, "duration": 1},
        ],
    }
    assert notes[0]["start"] == 5.5


@pytest.mark.parametrize(
    "pattern",
    [
        {"name": "", "events": [{"start": 0, "duration": 1}]},
        {"name": "bad", "events": []},
        {"name": "bad", "events": [{"start": 0.5, "duration": 1}]},
        {"name": "bad", "events": [{"start": 0, "duration": 0}]},
        {"name": "bad", "events": [{"start": 0, "duration": 1}, {"start": 0, "duration": 0.5}, {"start": -1, "duration": 1}]},
    ],
)
def test_rejects_invalid_pattern_data(pattern: dict[str, object]) -> None:
    with pytest.raises((TypeError, ValueError)):
        validate_rhythm_pattern(pattern)


def test_rejects_boolean_event_beats_as_invalid_types() -> None:
    with pytest.raises(TypeError, match="event start"):
        validate_rhythm_pattern({
            "name": "invalid",
            "events": [{"start": True, "duration": 1}],
        })


def test_applies_timing_to_chronological_targets_preserving_pitch_and_velocity() -> None:
    targets = [
        {"pitch": 72, "start": 9, "duration": 0.5, "velocity": 88, "tag": "later"},
        {"pitch": 60, "start": 4, "duration": 1, "velocity": 101, "tag": "first"},
        {"pitch": 67, "start": 6, "duration": 1, "velocity": 76, "tag": "middle"},
    ]
    pattern = {
        "name": "swing",
        "notes": [
            {"start": 0, "duration": 0.75},
            {"start": 1.5, "duration": 0.25},
            {"start": 2, "duration": 0.5},
        ],
    }

    result = apply_rhythm_pattern(targets, pattern)

    assert [(note["pitch"], note["velocity"], note["start"], note["duration"])
            for note in result] == [
        (72, 88, 6, 0.5),
        (60, 101, 4, 0.75),
        (67, 76, 5.5, 0.25),
    ]
    assert [note["tag"] for note in result] == ["later", "first", "middle"]
    assert targets[0]["duration"] == 0.5

    reanchored = apply_rhythm_pattern(targets, pattern, start_at=10)
    assert [note["start"] for note in reanchored] == [12, 10, 11.5]


def test_apply_requires_one_target_per_event() -> None:
    pattern = {"name": "two", "events": [
        {"start": 0, "duration": 0.5}, {"start": 1, "duration": 0.5},
    ]}
    with pytest.raises(ValueError, match="note count"):
        apply_rhythm_pattern([{"pitch": 60, "start": 0, "duration": 1}], pattern)
