"""Export an original two-part score through the CLI and verify its notation."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "musicxml_export" / "纸上回声.music.json"
PITCH_CLASSES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def measure_events(measure: ET.Element, divisions: int) -> list[tuple]:
    events = []
    for note in measure.findall("note"):
        pitch = None
        if note.find("rest") is None:
            step = note.findtext("pitch/step")
            octave = int(note.findtext("pitch/octave", "-1"))
            alteration = int(note.findtext("pitch/alter", "0"))
            pitch = (octave + 1) * 12 + PITCH_CLASSES[step] + alteration
        ties = tuple(tie.attrib["type"] for tie in note.findall("tie"))
        assert ties == tuple(tie.attrib["type"] for tie in note.findall("notations/tied"))
        events.append((
            pitch,
            Fraction(int(note.findtext("duration", "0")), divisions),
            note.findtext("type"),
            len(note.findall("dot")),
            ties,
        ))
    return events


def main() -> None:
    original = EXAMPLE.read_bytes()
    source = json.loads(original)
    half = Fraction(1, 2)
    expected = [
        [
            [
                (67, 1, "quarter", 0, ()),
                (70, half, "eighth", 0, ()),
                (69, half, "eighth", 0, ()),
                (None, 1, "quarter", 0, ()),
                (74, 1, "quarter", 0, ("start",)),
            ],
            [
                (74, 2, "half", 0, ("stop",)),
                (73, Fraction(3, 2), "quarter", 1, ()),
                (71, half, "eighth", 0, ()),
            ],
        ],
        [
            [(43, 2, "half", 0, ()), (None, 2, "half", 0, ())],
            [(50, 4, "whole", 0, ())],
        ],
    ]

    with tempfile.TemporaryDirectory(prefix="musicxml-export-smoke-") as temporary:
        destination = Path(temporary) / "导出" / "纸上回声.musicxml"
        subprocess.run(
            [
                sys.executable,
                "-m",
                "music_composer_agent",
                "export-musicxml",
                str(EXAMPLE),
                "--out",
                str(destination),
            ],
            cwd=ROOT,
            check=True,
        )
        score = ET.parse(destination).getroot()
        assert score.tag == "score-partwise"
        assert score.findtext("work/work-title") == source["title"]
        score_parts = score.findall("part-list/score-part")
        parts = score.findall("part")
        assert len(parts) == len(source["tracks"]) == len(score_parts) == len(expected)
        assert [part.findtext("part-name") for part in score_parts] == [
            track["name"] for track in source["tracks"]
        ]
        assert [part.attrib["id"] for part in parts] == [
            part.attrib["id"] for part in score_parts
        ]
        assert any(
            Fraction(sound.attrib["tempo"]) == source["tempo_bpm"]
            for sound in score.findall(".//sound[@tempo]")
        )

        note_count = 0
        rest_count = 0
        for part, expected_measures in zip(parts, expected, strict=True):
            measures = part.findall("measure")
            assert len(measures) == len(expected_measures) == 2
            attributes = measures[0].find("attributes")
            assert attributes is not None
            assert attributes.findtext("time/beats") == "4"
            assert attributes.findtext("time/beat-type") == "4"
            assert attributes.findtext("key/fifths") == "1"
            assert attributes.findtext("key/mode") == "major"
            divisions = 0
            for number, (measure, wanted) in enumerate(
                zip(measures, expected_measures, strict=True), start=1
            ):
                assert measure.attrib["number"] == str(number)
                divisions = int(measure.findtext("attributes/divisions", str(divisions)))
                assert divisions > 0
                actual = measure_events(measure, divisions)
                assert actual == wanted, (part.attrib["id"], number, actual)
                assert sum(event[1] for event in actual) == 4
                note_count += sum(event[0] is not None for event in actual)
                rest_count += sum(event[0] is None for event in actual)

    assert note_count == 9 and rest_count == 2
    assert EXAMPLE.read_bytes() == original
    print("MusicXML 烟测通过，双轨各两小节，音高、时值、休止、附点与跨小节延音均通过核对。")


if __name__ == "__main__":
    main()
