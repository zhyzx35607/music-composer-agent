from __future__ import annotations

import xml.etree.ElementTree as ET
from copy import deepcopy
from fractions import Fraction
from pathlib import Path

import pytest

from music_composer_agent.musicxml_export import to_musicxml, write_musicxml


def _midi_pitch(note: ET.Element) -> int:
    pitch = note.find("pitch")
    assert pitch is not None
    step = pitch.findtext("step")
    octave = int(pitch.findtext("octave", "0"))
    alter = int(pitch.findtext("alter", "0"))
    semitones = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    return 12 * (octave + 1) + semitones[step] + alter


def _measure_divisions(measure: ET.Element, previous: int | None = None) -> int:
    divisions = measure.findtext("./attributes/divisions")
    if divisions is not None:
        return int(divisions)
    assert previous is not None
    return previous


def _voice_durations(measure: ET.Element, divisions: int) -> dict[str, Fraction]:
    totals: dict[str, Fraction] = {}
    for note in measure.findall("note"):
        if note.find("chord") is not None:
            continue
        voice = note.findtext("voice", "1")
        duration = Fraction(int(note.findtext("duration", "0")), divisions)
        totals[voice] = totals.get(voice, Fraction()) + duration
    return totals


def _assert_measure_lengths(measures: list[ET.Element]) -> list[int]:
    divisions_by_measure = []
    previous_divisions = None
    for measure in measures:
        previous_divisions = _measure_divisions(measure, previous_divisions)
        divisions_by_measure.append(previous_divisions)
        assert set(_voice_durations(measure, previous_divisions).values()) == {Fraction(7, 2)}
    return divisions_by_measure


def test_meter_chord_tie_and_empty_part_preserve_exact_timing() -> None:
    score = {
        "title": "拍号与延音",
        "time_signature": "7/8",
        "tracks": [
            {
                "name": "钢琴",
                "notes": [
                    {"pitch": 64, "start": 0, "duration": 0.375, "velocity": 80},
                    {"pitch": 67, "start": 0, "duration": 0.375, "velocity": 80},
                    {"pitch": 60, "start": 0.5, "duration": 4, "velocity": 90},
                ],
            },
            {"name": "空轨", "notes": []},
        ],
    }
    original = deepcopy(score)

    root = ET.fromstring(to_musicxml(score))
    parts = root.findall("part")
    assert len(parts) == 2
    piano_measures = parts[0].findall("measure")
    empty_measures = parts[1].findall("measure")
    assert len(piano_measures) == len(empty_measures) == 2

    piano_divisions = _assert_measure_lengths(piano_measures)
    _assert_measure_lengths(empty_measures)

    first_measure = piano_measures[0]
    assert first_measure.findtext("./attributes/time/beats") == "7"
    assert first_measure.findtext("./attributes/time/beat-type") == "8"
    chord_notes = [note for note in first_measure.findall("note") if note.find("chord") is not None]
    assert len(chord_notes) == 1
    assert Fraction(
        int(chord_notes[0].findtext("duration", "0")), piano_divisions[0]
    ) == Fraction(3, 8)

    tied_segments = [
        note
        for measure in piano_measures
        for note in measure.findall("note")
        if note.find("pitch") is not None and _midi_pitch(note) == 60
    ]
    assert [
        Fraction(int(note.findtext("duration", "0")), piano_divisions[index])
        for index, measure in enumerate(piano_measures)
        for note in measure.findall("note")
        if note.find("pitch") is not None and _midi_pitch(note) == 60
    ] == [Fraction(3), Fraction(1)]
    tie_types = {
        tie.get("type")
        for note in tied_segments
        for tie in note.findall("tie")
    }
    assert tie_types == {"start", "stop"}
    assert all(note.find("rest") is not None for note in empty_measures[0].findall("note"))
    assert score == original


def test_unrepresentable_timing_fails_before_touching_output(tmp_path: Path) -> None:
    score = {
        "tracks": [{
            "notes": [{"pitch": 60, "start": 0, "duration": 1 / 1_000_003, "velocity": 80}],
        }],
    }
    destination = tmp_path / "existing.musicxml"
    destination.write_text("keep this file", encoding="utf-8")

    with pytest.raises(ValueError):
        write_musicxml(score, destination)
    assert destination.read_text(encoding="utf-8") == "keep this file"

    missing_parent_output = tmp_path / "missing" / "score.musicxml"
    with pytest.raises(ValueError):
        write_musicxml(score, missing_parent_output)
    assert not missing_parent_output.parent.exists()


def test_long_note_duration_is_tied_across_measures() -> None:
    score = {
        "time_signature": "4/4",
        "tracks": [{
            "notes": [{"pitch": 60, "start": 0, "duration": 40, "velocity": 80}],
        }],
    }

    root = ET.fromstring(to_musicxml(score))
    measures = root.findall("./part/measure")

    assert len(measures) == 10
    assert [
        sum(int(note.findtext("duration", "0")) for note in measure.findall("note"))
        for measure in measures
    ] == [32] * 10
    tied_note_count = sum(
        1
        for measure in measures
        for note in measure.findall("note")
        if note.find("pitch") is not None
    )
    assert tied_note_count >= 10
