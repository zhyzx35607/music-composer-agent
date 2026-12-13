"""Run the chord-accompaniment CLI offline and inspect its MIDI export."""

from __future__ import annotations

import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "piano_roll" / "short-melody.mid"
sys.path.insert(0, str(ROOT))

from music_composer_agent.melody_variations.core import read_midi


def track_signature(track: object) -> tuple[str, tuple[tuple[int, int, int, int, int], ...]]:
    notes = tuple(
        (note.pitch, note.start, note.end, note.velocity, note.channel)
        for note in track.notes
    )
    return track.name, notes


def main() -> None:
    source = read_midi(EXAMPLE)
    source_tracks = [track_signature(track) for track in source.tracks]

    with tempfile.TemporaryDirectory(prefix="chord-accompaniment-smoke-") as directory:
        output = Path(directory) / "accompanied.mid"
        command = [
            sys.executable,
            "-m",
            "music_composer_agent",
            "chord-accompaniment",
            str(EXAMPLE),
            "--out",
            str(output),
            "--chords",
            "C Am",
        ]
        result = subprocess.run(
            command, cwd=ROOT, capture_output=True, text=True, check=False
        )
        print(f"$ {shlex.join(command)}")
        if result.stdout:
            print(result.stdout, end="" if result.stdout.endswith("\n") else "\n")
        if result.stderr:
            print(result.stderr, file=sys.stderr, end="" if result.stderr.endswith("\n") else "\n")
        if result.returncode:
            raise subprocess.CalledProcessError(result.returncode, command)

        exported = read_midi(output)
        assert exported.format == 1
        assert exported.ticks_per_beat == source.ticks_per_beat
        assert len(exported.tracks) == len(source.tracks) + 1
        assert [track_signature(track) for track in exported.tracks[:-1]] == source_tracks

        accompaniment = exported.tracks[-1]
        assert accompaniment.name == "钢琴和弦伴奏"
        assert accompaniment.notes
        assert all(note.end > note.start for note in accompaniment.notes)
        accompaniment_end = max(note.end for note in accompaniment.notes)
        expected_end = 2 * 4 * exported.ticks_per_beat
        assert exported.ticks_per_beat * 4 < accompaniment_end <= expected_end
        assert expected_end - accompaniment_end < exported.ticks_per_beat // 8

    print(
        f"验证通过：保留 {len(source_tracks)} 条原轨道，新增伴奏 {len(accompaniment.notes)} 个音符，"
        f"持续 {accompaniment_end / exported.ticks_per_beat:.2f} 拍。"
    )


if __name__ == "__main__":
    main()
