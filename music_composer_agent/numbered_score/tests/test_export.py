from __future__ import annotations

import json
from copy import deepcopy
from fractions import Fraction
from pathlib import Path

import pytest

from music_composer_agent.numbered_score import build_numbered_score
from music_composer_agent.numbered_score.renderer import render_html, render_svg

EXAMPLE = Path(__file__).parents[3] / "examples" / "numbered_score" / "窗沿的晴光.music.json"


def _example() -> dict:
    return json.loads(EXAMPLE.read_text(encoding="utf-8"))


def test_original_melody_print_export_preserves_every_bar_and_note() -> None:
    source = _example()
    before = deepcopy(source)
    numbered = build_numbered_score(source, track=0, tonic="C", page_size="A4")
    measures = numbered["measures"]

    assert source == before
    assert len(measures) == 2
    assert [sum((Fraction(str(event["duration"])) for event in measure["events"]), Fraction()) for measure in measures] == [4, 4]

    first, second = measures
    first_notes = [event for event in first["events"] if event["pitch"] is not None]
    second_notes = [event for event in second["events"] if event["pitch"] is not None]
    rests = [event for measure in measures for event in measure["events"] if event["pitch"] is None]
    assert [(event["pitch"], event["duration"]) for event in first_notes] == [(73, 0.5), (48, 0.5), (64, 2)]
    assert first_notes[0]["octave"] == 5
    assert first_notes[1]["octave"] == 3
    assert first_notes[2]["tie_start"] is True
    assert second_notes[0]["pitch"] == 64
    assert second_notes[0]["duration"] == 2
    assert second_notes[0]["tie_stop"] is True
    assert (second_notes[1]["pitch"], second_notes[1]["degree"], second_notes[1]["accidental"]) == (66, 4, "#")
    assert second_notes[1]["duration"] == 1.5 and second_notes[1]["dotted"] is True
    assert (second_notes[2]["pitch"], second_notes[2]["degree"], second_notes[2]["accidental"]) == (63, 3, "b")
    assert len(rests) == 1 and rests[0]["duration"] == 1

    alternate = build_numbered_score(source, track=1, tonic="C")
    assert alternate["track_name"] == "晨光回应"
    assert [event["pitch"] for event in alternate["measures"][0]["events"] if event["pitch"] is not None] == [67, 69]

    html = render_html(numbered)
    svg = render_svg(numbered)
    assert '<html lang="zh-CN">' in html
    assert "@page{size:A4" in html and html.count("<svg ") == 1
    assert "窗沿的晴光" in html and "♯" in html and ">4</text>" in html
    assert "https://" not in html and '<script src="http' not in html and '<link href="http' not in html
    assert '<svg xmlns="http://www.w3.org/2000/svg"' in svg
    assert "♯" in svg and ">4</text>" in svg and "窗沿的晴光" in svg
    assert 'data-kind="note" data-start="0.0" data-duration="0.5"' in svg
    assert svg.count('stroke-width="1.6"') >= 3
    assert '<path d="M ' in svg


@pytest.mark.parametrize(
    ("change", "location"),
    [
        (lambda score: score["tracks"][0]["notes"].append({"pitch": 62, "start": 0.5, "duration": 0.5}), "第1小节"),
        (lambda score: score["tracks"][0]["notes"][-1].update(duration=0.125), "第2小节第4.5拍"),
        (lambda score: score["tracks"][0]["notes"][-1].update(start=7.4), "第2小节第4.4拍"),
    ],
)
def test_overlaps_and_unsupported_rhythm_are_reported_with_bar_location(change, location: str) -> None:
    score = _example()
    change(score)

    with pytest.raises(ValueError, match=location):
        build_numbered_score(score, track=0, tonic="C")


def test_flat_degree_and_dotted_sixteenth_split_are_preserved() -> None:
    score = {
        "time_signature": "4/4",
        "total_beats": 0.625,
        "tracks": [{"name": "短句", "notes": [{"pitch": 73, "start": 0, "duration": 0.625}]}],
    }

    events = build_numbered_score(score, tonic="Bb")["measures"][0]["events"]
    notes = [event for event in events if event["pitch"] is not None]
    assert [(event["duration"], event["type"], event["dotted"]) for event in notes] == [
        (0.375, "16th", True),
        (0.25, "16th", False),
    ]
    assert all(event["degree"] == 3 and event["accidental"] == "b" for event in notes)
    assert notes[0]["tie_start"] is True and notes[1]["tie_stop"] is True


def test_octave_dots_follow_tonic_octaves_across_key_boundaries() -> None:
    score = {
        "tracks": [{
            "name": "八度核对",
            "notes": [
                {"pitch": 48, "start": 0, "duration": 1},
                {"pitch": 60, "start": 1, "duration": 1},
                {"pitch": 62, "start": 2, "duration": 1},
            ],
        }],
    }

    events = build_numbered_score(score, tonic="D")["measures"][0]["events"]
    notes = [event for event in events if event["pitch"] is not None]
    assert [(event["pitch"], event["degree"], event["accidental"], event["octave"]) for event in notes] == [
        (48, 7, "b", 2),
        (60, 7, "b", 3),
        (62, 1, "", 4),
    ]
