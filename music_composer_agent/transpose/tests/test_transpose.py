import copy

import pytest

from music_composer_agent.transpose import (
    MidiPitchOverflowError,
    analyze_ranges,
    transpose_score,
)


def _score() -> dict:
    return {
        "title": "排练曲",
        "tempo_bpm": 96,
        "tracks": [
            {
                "name": "旋律",
                "channel": 0,
                "notes": [
                    {"pitch": 60, "start": 0, "duration": 0.5, "velocity": 88},
                    {"pitch": 67, "start": 1, "duration": 0.75, "velocity": 72},
                ],
            },
            {
                "name": "低音",
                "channel": 1,
                "notes": [{"pitch": 40, "start": 0, "duration": 1, "velocity": 95}],
            },
            {
                "name": "鼓组",
                "channel": 9,
                "is_drum": True,
                "notes": [{"pitch": 36, "start": 0, "duration": 0.25, "velocity": 110}],
            },
        ],
    }


def test_single_track_transpose_preserves_other_content_and_reports_ranges() -> None:
    source = _score()
    original = copy.deepcopy(source)

    result = transpose_score(source, 2, track_index=0)

    assert [note["pitch"] for note in result["tracks"][0]["notes"]] == [62, 69]
    assert [note["pitch"] for note in result["tracks"][1]["notes"]] == [40]
    assert result["tracks"][2] == source["tracks"][2]
    assert result["tracks"][0]["notes"][0] == {
        "pitch": 62, "start": 0, "duration": 0.5, "velocity": 88,
    }
    assert source == original
    assert [(item.name, item.lowest_pitch, item.highest_pitch)
            for item in analyze_ranges(result)] == [("旋律", 62, 69), ("低音", 40, 40)]


def test_whole_score_transpose_skips_drums() -> None:
    result = transpose_score(_score(), -3)

    assert [[note["pitch"] for note in track["notes"]] for track in result["tracks"]] == [
        [57, 64], [37], [36],
    ]
    assert [track["name"] for track in result["tracks"]] == ["旋律", "低音", "鼓组"]


def test_out_of_range_failure_lists_each_note_and_requires_adjustment() -> None:
    source = _score()
    source["tracks"][0]["notes"][0]["pitch"] = 0
    original = copy.deepcopy(source)

    with pytest.raises(MidiPitchOverflowError) as error:
        transpose_score(source, -1, track_index=0)

    assert [(note.track_name, note.note_index, note.original_pitch, note.transposed_pitch)
            for note in error.value.notes] == [("旋律", 0, 0, -1)]
    assert "请调整移调值" in str(error.value)
    assert source == original
