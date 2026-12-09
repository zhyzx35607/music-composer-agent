from __future__ import annotations

import json
from copy import deepcopy
from fractions import Fraction
from pathlib import Path

import pytest

from music_composer_agent.cli import main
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
        (lambda score: score["tracks"][0]["notes"].append({"pitch": 62, "start": 0.5, "duration": 0.5}), "第1小节第1.5拍"),
        (lambda score: score["tracks"][0]["notes"][-1].update(duration=0.125), "第2小节第4.5拍"),
        (lambda score: score["tracks"][0]["notes"][-1].update(start=7.4), "第2小节第4.4拍"),
    ],
)
def test_overlaps_and_unsupported_rhythm_preserve_source_and_exports(
    change, location: str, tmp_path: Path, capsys: pytest.CaptureFixture[str],
) -> None:
    score = _example()
    change(score)
    before = deepcopy(score)

    with pytest.raises(ValueError) as error:
        build_numbered_score(score, track=0, tonic="C")
    assert location in str(error.value)
    assert score == before

    source = tmp_path / "原作品.music.json"
    source.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")
    original_bytes = source.read_bytes()
    for format_name in ("html", "svg"):
        output = tmp_path / f"已有简谱.{format_name}"
        output.write_text("已有导出", encoding="utf-8")
        with pytest.raises(SystemExit) as error:
            main([
                "export-numbered-score", str(source), "--format", format_name,
                "--out", str(output),
            ])
        assert error.value.code == 2
        assert location in capsys.readouterr().err
        assert source.read_bytes() == original_bytes
        assert output.read_text(encoding="utf-8") == "已有导出"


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


def test_print_page_sizes_and_unaligned_declared_length_keep_notes_unchanged() -> None:
    source = {
        "title": "短句",
        "total_beats": 4.1,
        "tracks": [{"notes": [{"pitch": 60, "start": 0, "duration": 1}]}],
    }
    original = deepcopy(source)

    for page_size in ("A3", "A4", "A5", "Letter", "Legal"):
        numbered = build_numbered_score(source, page_size=page_size)
        assert numbered["page_size"] == page_size
        assert numbered["total_beats"] == 8
        assert [
            sum((Fraction(str(event["duration"])) for event in measure["events"]), Fraction())
            for measure in numbered["measures"]
        ] == [4, 4]
        notes = [event for measure in numbered["measures"] for event in measure["events"] if event["pitch"] is not None]
        assert [(event["pitch"], event["start"], event["duration"]) for event in notes] == [(60, 0, 1)]
        rests = [event for measure in numbered["measures"] for event in measure["events"] if event["pitch"] is None]
        assert sum(Fraction(str(event["duration"])) for event in rests) == 7
        assert f"@page{{size:{page_size}" in render_html(numbered)

    assert source == original


def test_all_supported_note_values_keep_exact_duration_and_complete_bars() -> None:
    values = [
        (4, "whole", False), (3, "half", True), (2, "half", False),
        (1.5, "quarter", True), (1, "quarter", False),
        (0.75, "eighth", True), (0.5, "eighth", False),
        (0.375, "16th", True), (0.25, "16th", False),
    ]
    for duration, note_type, dotted in values:
        source = {"tracks": [{"notes": [{"pitch": 60, "start": 0, "duration": duration}]}]}
        measure = build_numbered_score(source)["measures"][0]
        first = measure["events"][0]
        assert (first["pitch"], first["duration"], first["type"], first["dotted"]) == (60, duration, note_type, dotted)
        assert sum(Fraction(str(event["duration"])) for event in measure["events"]) == 4
