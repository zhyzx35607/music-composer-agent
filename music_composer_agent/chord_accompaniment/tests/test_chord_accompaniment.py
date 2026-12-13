from __future__ import annotations

import struct
from pathlib import Path

import pytest

from music_composer_agent.chord_accompaniment import (
    compose_midi,
    default_progression,
    generate_notes,
    parse_chord,
)
from music_composer_agent.melody_variations.core import read_midi

EXAMPLE = Path(__file__).parents[3] / "examples" / "piano_roll" / "short-melody.mid"


def test_chord_spelling_defaults_and_rhythm_alignment() -> None:
    assert parse_chord("Am").intervals == (0, 3, 7)
    assert parse_chord("G7").intervals == (0, 4, 7, 10)
    assert parse_chord("CM7").intervals == (0, 4, 7, 11)
    assert parse_chord("Cm7").intervals == (0, 3, 7, 10)
    assert default_progression("C major", 8) == ("C", "G", "Am", "F", "C", "G", "Am", "F")

    block = generate_notes(["C", "Am"], style="block", meter="3/4", octave=4)
    broken = generate_notes(["C", "Am"], style="broken", meter="3/4", octave=4)
    assert [(note.pitch, note.start) for note in block] == [(60, 0), (64, 0), (67, 0), (69, 3), (72, 3), (76, 3)]
    assert [note.start for note in broken] == [0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5]
    assert {note.pitch % 12 for note in generate_notes("G7", style="broken")} == {2, 5, 7, 11}


def test_default_progression_accepts_common_sharp_flat_and_chinese_key_names() -> None:
    assert default_progression("Db major", 4) == ("Db", "Ab", "Bbm", "Gb")
    assert default_progression("F# minor", 4) == ("F#m", "D", "Bm", "C#7")
    assert default_progression("C小调", 4) == ("Cm", "Ab", "Fm", "G7")
    assert default_progression("Am", 4) == default_progression("A minor", 4)


def test_multitrack_export_keeps_source_melody_and_adds_aligned_piano_part(tmp_path: Path) -> None:
    original = read_midi(EXAMPLE)
    before = [[(note.pitch, note.start, note.end, note.velocity, note.channel) for note in track.notes]
              for track in original.tracks]
    output = tmp_path / "accompanied.mid"
    compose_midi(EXAMPLE, output, "C Am F G", style="broken", octave=3)
    exported = read_midi(output)

    assert len(exported.tracks) == len(original.tracks) + 1
    assert [[(note.pitch, note.start, note.end, note.velocity, note.channel) for note in track.notes]
            for track in exported.tracks[:-1]] == before
    accompaniment = exported.tracks[-1]
    assert accompaniment.name == "钢琴和弦伴奏"
    assert len(accompaniment.notes) == 32
    assert [note.start for note in accompaniment.notes[:8]] == [0, 240, 480, 720, 960, 1200, 1440, 1680]
    source_channels = {note.channel for track in original.tracks for note in track.notes}
    assert {note.channel for note in accompaniment.notes}.isdisjoint(source_channels)


def test_compose_midi_rejects_overwriting_input(tmp_path: Path) -> None:
    source = tmp_path / "source.mid"
    source.write_bytes(EXAMPLE.read_bytes())
    original = source.read_bytes()

    with pytest.raises(ValueError, match="覆盖输入"):
        compose_midi(source, source, "C")

    assert source.read_bytes() == original


def test_keyless_source_keeps_trailing_midi_duration(tmp_path: Path) -> None:
    track_data = (
        b"\x00\x90\x3c\x64"
        + b"\x83\x60\x80\x3c\x00"
        + b"\x8f\x00\xff\x2f\x00"
    )
    source_data = (
        b"MThd" + struct.pack(">IHHH", 6, 0, 1, 480)
        + b"MTrk" + struct.pack(">I", len(track_data)) + track_data
    )
    source = tmp_path / "keyless.mid"
    source.write_bytes(source_data)
    output = tmp_path / "keyless-with-chords.mid"

    compose_midi(source, output, "C")

    exported = read_midi(output)
    end_ticks = [event.tick for track in exported.tracks for event in track.events
                 if event.raw == b"\xff\x2f\x00"]
    assert max(end_ticks) == 2400
    assert source.read_bytes() == source_data


def test_rejects_unsupported_chords_styles_and_registers() -> None:
    with pytest.raises(ValueError, match="无法识别"):
        parse_chord("Cdim")
    with pytest.raises(ValueError, match="伴奏型"):
        generate_notes("C", style="bass")  # type: ignore[arg-type]
    with pytest.raises(ValueError, match="音区"):
        generate_notes("C", octave=6)
