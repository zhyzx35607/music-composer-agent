"""Generate a score, export it to MIDI, and verify its tracks and notes."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, pair_notes, read_smf


def _track_name(track: Any) -> str:
    return next(
        event.payload.decode("utf-8")
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x03
    )


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="music-midi-smoke-") as temporary:
        workdir = Path(temporary)
        score_base = workdir / "generated" / "jazz"
        score_path = score_base.with_suffix(".json")
        midi_path = workdir / "exports" / "jazz.mid"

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
        subprocess.run(
            [
                sys.executable,
                "-m",
                "music_composer_agent",
                "midi-export",
                str(score_path),
                "--out",
                str(midi_path),
            ],
            cwd=ROOT,
            check=True,
        )

        score: dict[str, Any] = json.loads(score_path.read_text(encoding="utf-8"))
        midi = read_smf(midi_path.read_bytes())
        expected_tracks = score["tracks"]
        assert midi.format == 1
        assert len(midi.tracks) == len(expected_tracks) + 1
        assert _track_name(midi.tracks[0]) == score["title"]

        note_count = 0
        for exported_track, score_track in zip(midi.tracks[1:], expected_tracks, strict=True):
            assert _track_name(exported_track) == score_track["name"]
            exported_notes, findings = pair_notes(
                MidiFile(midi.format, midi.division, [exported_track])
            )
            assert not findings
            expected_notes = sorted(
                (
                    note["pitch"],
                    note["velocity"],
                    round(note["start"] * midi.division),
                    round((note["start"] + note["duration"]) * midi.division),
                )
                for note in score_track["notes"]
                if note["duration"] > 0
            )
            actual_notes = sorted(
                (note.pitch, note.velocity, note.start, note.end)
                for note in exported_notes
            )
            assert actual_notes == expected_notes, score_track["name"]
            note_count += len(actual_notes)

        assert note_count > 0
        print(
            f"生成乐曲 MIDI 烟测通过：{len(expected_tracks)} 条音轨，"
            f"{note_count} 个音符；输出 {midi_path}"
        )


if __name__ == "__main__":
    main()
