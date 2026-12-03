"""Smoke coverage for the local MIDI variation CLI."""

import json
import subprocess
import sys
from pathlib import Path

from music_composer_agent.melody_variations import read_midi

ROOT = Path(__file__).resolve().parents[2]


def _vlq(value: int) -> bytes:
    assert value >= 0
    result = [value & 0x7F]
    value >>= 7
    while value:
        result.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(result)


def _track(events: list[tuple[int, bytes]]) -> bytes:
    data = bytearray()
    previous = 0
    for tick, event in events:
        data.extend(_vlq(tick - previous))
        data.extend(event)
        previous = tick
    return b"MTrk" + len(data).to_bytes(4, "big") + data


def _melody_file() -> bytes:
    meta = _track([(0, b"\xff\x03\x04Demo"), (0, b"\xff\x2f\x00")])
    melody = _track([
        (0, b"\xff\x03\x06Melody"),
        (0, b"\xC0\x00"),
        (0, b"\x90\x3c\x60"),
        (120, b"\x80\x3c\x00"),
        (120, b"\x90\x3c\x60"),
        (240, b"\x80\x3c\x00"),
        (240, b"\x90\x3e\x60"),
        (480, b"\x80\x3e\x00"),
        (540, b"\x90\x40\x60"),
        (900, b"\x80\x40\x00"),
        (900, b"\xff\x2f\x00"),
    ])
    accompaniment = _track([
        (0, b"\xff\x03\x04Bass"),
        (0, b"\x91\x30\x50"),
        (480, b"\x81\x30\x00"),
        (480, b"\xff\x2f\x00"),
    ])
    return b"MThd" + (6).to_bytes(4, "big") + bytes((0, 1, 0, 3, 1, 0xE0)) + meta + melody + accompaniment


def test_cli_writes_round_trip_variations_and_keeps_original(tmp_path: Path) -> None:
    source = tmp_path / "melody.mid"
    source.write_bytes(_melody_file())
    output = tmp_path / "variations"

    subprocess.run(
        [sys.executable, "-m", "music_composer_agent.melody_variations", str(source), "--output", str(output)],
        cwd=ROOT,
        check=True,
    )

    assert (output / "original.mid").read_bytes() == source.read_bytes()
    manifest = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
    assert len(manifest["variations"]) == 3

    original = read_midi(source)
    up = read_midi(output / manifest["variations"][0]["filename"])
    swung = read_midi(output / manifest["variations"][1]["filename"])
    simpler = read_midi(output / manifest["variations"][2]["filename"])
    source_pitches = [note.pitch for note in original.tracks[1].notes]
    assert [note.pitch for note in up.tracks[1].notes] == [pitch + 2 for pitch in source_pitches]
    assert (swung.tracks[1].notes[2].start, swung.tracks[1].notes[2].end) == (320, 560)
    assert [note.pitch for note in simpler.tracks[1].notes] == [60, 62, 64]
    assert (simpler.tracks[1].notes[-1].start, simpler.tracks[1].notes[-1].end) == (480, 960)
    assert [(note.pitch, note.start, note.end) for note in simpler.tracks[2].notes] == [
        (note.pitch, note.start, note.end) for note in original.tracks[2].notes
    ]
