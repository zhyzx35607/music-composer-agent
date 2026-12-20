"""Exercise deterministic score generation and the packaged MIDI export CLI."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, pair_notes, read_smf


def _track_name(track: Any) -> str:
    names = [
        event.payload.decode("utf-8")
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x03
    ]
    assert len(names) == 1, f"expected one MIDI track name, found {names!r}"
    return names[0]


def _meta_events(midi: MidiFile, meta_type: int) -> list[tuple[int, int, bytes]]:
    return sorted(
        (track_index, event.tick, event.payload)
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == meta_type
    )


def _expected_meter(score: dict[str, Any]) -> bytes:
    numerator_text, denominator_text = score["time_signature"].split("/", maxsplit=1)
    numerator, denominator = int(numerator_text), int(denominator_text)
    denominator_power = denominator.bit_length() - 1
    assert 1 << denominator_power == denominator
    return bytes((numerator, denominator_power, 24, 8))


def _expected_notes(track: dict[str, Any], division: int) -> list[tuple[int, int, int, int]]:
    return sorted(
        (
            note["pitch"],
            note["velocity"],
            round(note["start"] * division),
            round((note["start"] + note["duration"]) * division),
        )
        for note in track["notes"]
        if note["duration"] > 0
    )


def _verify_midi(path: Path, score: dict[str, Any]) -> int:
    midi = read_smf(path.read_bytes())
    score_tracks = score["tracks"]
    division = score["ticks_per_beat"]
    assert midi.format == 1, f"{path.name}: expected MIDI format 1"
    assert midi.division == division, f"{path.name}: PPQN does not match score"
    assert len(midi.tracks) == len(score_tracks) + 1, f"{path.name}: track count changed"
    assert _track_name(midi.tracks[0]) == score["title"], f"{path.name}: title changed"

    expected_tempo = round(60_000_000 / score["tempo_bpm"]).to_bytes(3, "big")
    assert _meta_events(midi, 0x51) == [(0, 0, expected_tempo)], (
        f"{path.name}: tempo metadata changed"
    )
    assert _meta_events(midi, 0x58) == [(0, 0, _expected_meter(score))], (
        f"{path.name}: time-signature metadata changed"
    )

    note_count = 0
    for midi_track, score_track in zip(midi.tracks[1:], score_tracks, strict=True):
        name = score_track["name"]
        channel = score_track["channel"]
        assert _track_name(midi_track) == name, f"{path.name}: track name changed: {name}"
        midi_events = [event for event in midi_track.events if event.kind == "midi"]
        channels = {event.status & 0x0F for event in midi_events}
        assert channels == {channel}, f"{path.name}: MIDI channel changed: {name}"
        programs = [
            (event.tick, event.status & 0x0F, event.data[0])
            for event in midi_events
            if event.status & 0xF0 == 0xC0
        ]
        assert programs == [(0, channel, score_track["program"])], (
            f"{path.name}: program changed: {name}"
        )

        notes, findings = pair_notes(MidiFile(midi.format, midi.division, [midi_track]))
        assert not findings, f"{path.name}: note pairing failed on {name}: {findings}"
        actual_notes = sorted(
            (note.pitch, note.velocity, note.start, note.end) for note in notes
        )
        assert actual_notes == _expected_notes(score_track, division), (
            f"{path.name}: note content changed: {name}"
        )
        note_count += len(actual_notes)

    assert note_count > 0, f"{path.name}: no notes were exported"
    return note_count


def _verify_outputs(score: dict[str, Any], theory: dict[str, Any]) -> None:
    expected_tracks = [
        ("Melody", "melody", 0, 65, False),
        ("Harmony", "harmony", 1, 0, False),
        ("Bass", "bass", 2, 32, False),
        ("Drums", "drums", 9, 0, True),
    ]
    assert score["title"] == "Late Train Swing"
    assert score["style"] == "jazz"
    assert score["tempo_bpm"] == 126
    assert score["time_signature"] == "4/4"
    assert score["ticks_per_beat"] == 480
    assert score["total_beats"] == 16
    assert math.isclose(score["duration_seconds"], 16 * 60 / 126, abs_tol=1e-9)
    assert len(score["chord_progression"]) == 4
    assert [
        (track["name"], track["role"], track["channel"], track["program"], track["is_drum"])
        for track in score["tracks"]
    ] == expected_tracks

    assert theory["key"] == score["key"]
    assert theory["scale_mode"] == "major"
    assert theory["bar_beats"] == 4
    assert len(theory["roman_numerals"]) == 4
    assert [
        (track["track"], track["name"], track["notes"])
        for track in theory["tracks"]
    ] == [
        (index, score["tracks"][index]["name"], len(score["tracks"][index]["notes"]))
        for index in range(3)
    ]
    assert len(theory["bars"]) == len(score["tracks"]) * 4


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="music-ci-ruff-recovery-") as temporary:
        workdir = Path(temporary)
        generated_dir = workdir / "generated"
        generated_dir.mkdir(parents=True)
        score_base = generated_dir / "jazz"
        score_path = score_base.with_suffix(".json")
        generated_midi_path = score_base.with_suffix(".mid")
        theory_path = score_base.with_suffix(".theory.json")
        exported_midi_path = workdir / "exports" / "jazz.mid"

        subprocess.run(
            [
                sys.executable,
                "-m",
                "agent.generators",
                "jazz",
                "--seed",
                "42",
                "--bars",
                "4",
                "--output",
                str(score_base),
            ],
            cwd=ROOT,
            check=True,
        )
        for path in (score_path, generated_midi_path, theory_path):
            assert path.is_file() and path.stat().st_size > 0, f"missing or empty output: {path}"

        score = json.loads(score_path.read_text(encoding="utf-8"))
        theory = json.loads(theory_path.read_text(encoding="utf-8"))
        _verify_outputs(score, theory)
        generated_note_count = _verify_midi(generated_midi_path, score)
        print(
            f"Read generated score: {score_path.name}; {score['title']}; "
            f"{len(score['tracks'])} tracks; {generated_note_count} notes.",
            flush=True,
        )

        subprocess.run(
            [
                sys.executable,
                "-m",
                "music_composer_agent",
                "midi-export",
                str(score_path),
                "--out",
                str(exported_midi_path),
            ],
            cwd=ROOT,
            check=True,
        )

        assert exported_midi_path.is_file() and exported_midi_path.stat().st_size > 0, (
            f"missing or empty output: {exported_midi_path}"
        )
        exported_note_count = _verify_midi(exported_midi_path, score)
        assert generated_note_count == exported_note_count
        print(
            "CI recovery smoke passed: generated score, theory, and MIDI; "
            f"verified {len(score['tracks'])} tracks and {exported_note_count} notes "
            "through the packaged MIDI export CLI."
        )


if __name__ == "__main__":
    main()
