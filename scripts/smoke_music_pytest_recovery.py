"""Generate a short score and verify its exported MIDI with Mido."""

from __future__ import annotations

import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import mido

ROOT = Path(__file__).resolve().parents[1]


def _track_events(track: mido.MidiTrack) -> tuple[list[tuple[int, str, int, int, int]], int]:
    absolute_tick = 0
    note_events = []
    for message in track:
        absolute_tick += message.time
        if message.type in {"note_on", "note_off"}:
            note_events.append(
                (absolute_tick, message.type, message.channel, message.note, message.velocity)
            )
    return sorted(note_events), absolute_tick


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="music-pytest-recovery-") as temporary:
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
        midi = mido.MidiFile(midi_path)
        expected_tracks = score["tracks"]
        assert midi.type == 1
        assert midi.ticks_per_beat == score["ticks_per_beat"]
        assert len(midi.tracks) == len(expected_tracks) + 1
        assert midi.tracks[0].name == score["title"]

        note_count = 0
        track_end_ticks = []
        for midi_track, score_track in zip(midi.tracks[1:], expected_tracks, strict=True):
            assert midi_track.name == score_track["name"]
            actual_events, track_end_tick = _track_events(midi_track)
            track_end_ticks.append(track_end_tick)
            expected_events = []
            for note in score_track["notes"]:
                if note["duration"] <= 0:
                    continue
                start_tick = round(note["start"] * midi.ticks_per_beat)
                end_tick = round((note["start"] + note["duration"]) * midi.ticks_per_beat)
                expected_events.extend(
                    [
                        (start_tick, "note_on", score_track["channel"], note["pitch"], note["velocity"]),
                        (end_tick, "note_off", score_track["channel"], note["pitch"], 0),
                    ]
                )
            assert actual_events == sorted(expected_events), score_track["name"]
            note_count += len(expected_events) // 2

        total_ticks = round(score["total_beats"] * midi.ticks_per_beat)
        expected_duration = float(score["duration_seconds"])
        assert track_end_ticks == [total_ticks] * len(expected_tracks)
        assert math.isclose(midi.length, expected_duration, abs_tol=0.00005)
        assert note_count > 0
        print(
            "生成与 MIDI 导出烟测通过："
            f"格式={midi.type}，MIDI轨道={len(midi.tracks)}，"
            f"乐器轨道={len(expected_tracks)}，音符={note_count}，"
            f"时长={midi.length:.3f}秒。"
        )


if __name__ == "__main__":
    main()
