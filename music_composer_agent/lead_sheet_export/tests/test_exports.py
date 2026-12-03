"""Functional checks through the installed feature's public entry points."""

import struct
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

from music_composer_agent.lead_sheet_export import read_lead_sheet, to_musicxml, to_svg
from music_composer_agent.melody_variations.core import _write_vlq

ROOT = Path(__file__).resolve().parents[3]


def test_cli_exports_sample_with_harmony_metadata_and_sections(tmp_path):
    output = tmp_path / "morning-melody.musicxml"
    command = [
        sys.executable,
        "-m",
        "music_composer_agent",
        "export-leadsheet",
        str(ROOT / "examples" / "melody.mid"),
        "--title",
        "Morning Melody",
        "--composer",
        "Sample Composer",
        "--section",
        "3=Bridge",
    ]
    subprocess.run(
        [*command, "--format", "musicxml", "--out", str(output)],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    score = ET.parse(output).getroot()
    measures = score.findall("./part/measure")
    assert len(measures) == 4
    assert score.findtext("./work/work-title") == "Morning Melody"
    assert (
        score.findtext("./identification/creator[@type='composer']")
        == "Sample Composer"
    )
    assert score.find(".//sound").attrib["tempo"] == "108"
    assert [chord.text for chord in score.findall(".//harmony/root/root-step")] == [
        "C",
        "F",
        "G",
        "C",
    ]
    assert "Bridge" in [mark.text for mark in score.findall(".//rehearsal")]
    divisions = int(score.findtext(".//divisions"))
    assert all(
        sum(int(note.findtext("duration")) for note in measure.findall("note"))
        == 4 * divisions
        for measure in measures
    )

    svg_path = output.with_suffix(".svg")
    subprocess.run(
        [*command, "--format", "svg", "--out", str(svg_path)],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    svg = ET.parse(svg_path).getroot()
    assert svg.tag == "{http://www.w3.org/2000/svg}svg"
    assert "Morning Melody" in "".join(svg.itertext())
    assert "Sample Composer" in "".join(svg.itertext())
    assert len(svg.findall(".//{http://www.w3.org/2000/svg}line")) >= 5


def test_quantized_cross_bar_melody_preserves_ties_rests_and_key(tmp_path):
    events = [
        (145, b"\x90\x46\x50"),
        (2285, b"\x80\x46\x00"),
        (2520, b"\x90\x48\x50"),
        (2880, b"\x80\x48\x00"),
        (2880, b"\xff\x2f\x00"),
    ]
    previous = 0
    track = bytearray()
    for tick, payload in events:
        track.extend(_write_vlq(tick - previous) + payload)
        previous = tick
    source = tmp_path / "unquantized.mid"
    source.write_bytes(
        b"MThd"
        + struct.pack(">IHHH", 6, 0, 1, 480)
        + b"MTrk"
        + struct.pack(">I", len(track))
        + track
    )
    sheet = read_lead_sheet(
        source,
        key="F major",
        title="Melody <&> reprise",
        composer="Composer & arranger",
        quantize=16,
        sections={2: "B"},
    )
    score = ET.fromstring(to_musicxml(sheet))
    assert score.findtext(".//key/fifths") == "-1"
    assert score.findtext("./work/work-title") == "Melody <&> reprise"
    assert score.find(".//pitch[step='B']/alter").text == "-1"
    assert score.find(".//tie[@type='start']") is not None
    assert score.find(".//tie[@type='stop']") is not None
    assert score.find(".//rest") is not None
    assert score.findtext("./part/measure[2]/direction/direction-type/rehearsal") == "B"
    assert read_lead_sheet(source, key="Cb major").key == "Cb major"
    measures = score.findall("./part/measure")
    divisions = int(score.findtext(".//divisions"))
    assert len(measures) == 2
    first_note = measures[0].find("note")
    assert first_note.find("rest") is not None
    assert int(first_note.findtext("duration")) == divisions // 4
    assert all(
        sum(int(note.findtext("duration")) for note in measure.findall("note"))
        == 4 * divisions
        for measure in measures
    )
    assert ET.fromstring(to_svg(sheet)).tag.endswith("svg")
    sheet.measures[0].chords = [(0, "N.C.")]
    no_chord = ET.fromstring(to_musicxml(sheet)).find(".//harmony/kind")
    assert no_chord.attrib["text"] == "N.C."
