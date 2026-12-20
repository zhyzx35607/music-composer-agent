"""Generate a short score and verify its exported MIDI with Mido."""

from __future__ import annotations

import argparse
import json
import math
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import mido

ROOT = Path(__file__).resolve().parents[1]


def _run(label: str, command: list[str], output_dir: Path) -> None:
    result = subprocess.run(
        command,
        cwd=ROOT,
        capture_output=True,
        check=False,
        text=True,
    )
    display_command = [Path(command[0]).name, *command[1:]]
    display_command = [argument.replace(str(output_dir), "<输出目录>") for argument in display_command]
    stdout = result.stdout.replace(str(output_dir), "<输出目录>")
    stderr = result.stderr.replace(str(output_dir), "<输出目录>")
    log = (
        f"command: {shlex.join(display_command)}\n"
        f"exit_code: {result.returncode}\n"
        f"stdout:\n{stdout}"
        f"stderr:\n{stderr}"
    )
    (output_dir / f"{label}.log").write_text(log, encoding="utf-8")
    if stdout:
        print(stdout.rstrip())
    if stderr:
        print(stderr.rstrip(), file=sys.stderr)
    if result.returncode:
        raise subprocess.CalledProcessError(
            result.returncode, shlex.join(display_command), output=stdout, stderr=stderr
        )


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
    parser = argparse.ArgumentParser(description="生成短乐曲并核验正式 MIDI 导出入口。")
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="保留乐谱、MIDI、脱敏命令日志与核验 JSON 的新目录",
    )
    args = parser.parse_args()
    if args.output_dir is None:
        workdir = Path(tempfile.mkdtemp(prefix="music-pytest-recovery-"))
    else:
        workdir = args.output_dir.expanduser().resolve()
        workdir.mkdir(parents=True, exist_ok=False)

    export_command = shutil.which("music-composer")
    if export_command is None:
        parser.error(
            "找不到已安装的 music-composer 命令；请先安装 agent/requirements-dev.txt "
            "并在当前虚拟环境中执行 python -m pip install -e ."
        )

    score_base = workdir / "generated" / "jazz"
    score_path = score_base.with_suffix(".json")
    generated_midi_path = score_base.with_suffix(".mid")
    theory_path = score_base.with_suffix(".theory.json")
    midi_path = workdir / "exports" / "jazz.mid"
    score_base.parent.mkdir(parents=True)
    midi_path.parent.mkdir(parents=True)

    _run(
        "generate",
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
        workdir,
    )
    _run(
        "export",
        [export_command, "midi-export", str(score_path), "--out", str(midi_path)],
        workdir,
    )

    assert score_path.is_file() and generated_midi_path.is_file() and theory_path.is_file()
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

    result = {
        "format": midi.type,
        "ticks_per_beat": midi.ticks_per_beat,
        "tracks": len(midi.tracks),
        "instrument_tracks": len(expected_tracks),
        "notes": note_count,
        "duration_seconds": round(midi.length, 6),
        "generated_score": "generated/jazz.json",
        "generated_midi": "generated/jazz.mid",
        "exported_midi": "exports/jazz.mid",
    }
    (workdir / "verification.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(
        "生成与 MIDI 导出烟测通过："
        f"格式={midi.type}，MIDI轨道={len(midi.tracks)}，"
        f"乐器轨道={len(expected_tracks)}，音符={note_count}，"
        f"时长={midi.length:.3f}秒。"
    )
    print(f"脱敏核验记录：{workdir.name}/verification.json")


if __name__ == "__main__":
    main()
