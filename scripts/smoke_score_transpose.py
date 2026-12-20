"""通过真实 CLI 导出全曲移调 MIDI，回读核验并保留烟测产物。"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples" / "range_transpose" / "after-rain.mid"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, pair_notes, read_smf


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    if findings:
        raise AssertionError(f"MIDI 音符配对异常：{findings}")
    return [
        sorted(
            (note.channel, note.pitch, note.velocity, note.start, note.end)
            for note in notes
            if note.track == track_index
        )
        for track_index in range(len(midi.tracks))
    ]


def event_signatures(midi: MidiFile, semitones: int = 0) -> list[tuple[tuple[object, ...], ...]]:
    result = []
    for track in midi.tracks:
        signatures = []
        for event in track.events:
            data = event.data
            if (
                event.kind == "midi"
                and event.status & 0xF0 in (0x80, 0x90)
                and event.status & 0x0F != 9
            ):
                data = bytes((data[0] + semitones, *data[1:]))
            signatures.append(
                (event.tick, event.kind, event.status, data, event.meta_type,
                 event.payload, event.order)
            )
        result.append(tuple(signatures))
    return result


def verify_export(source: MidiFile, exported_path: Path, semitones: int) -> dict[str, object]:
    exported = read_smf(exported_path.read_bytes())
    if (exported.format, exported.division, len(exported.tracks)) != (
        source.format, source.division, len(source.tracks)
    ):
        raise AssertionError("导出改变了 MIDI 格式、分辨率或轨道数")

    original_notes = notes_by_track(source)
    exported_notes = notes_by_track(exported)
    pitched_count = 0
    drum_count = 0
    for track_index, notes in enumerate(original_notes):
        expected = sorted(
            (channel, pitch if channel == 9 else pitch + semitones, velocity, start, end)
            for channel, pitch, velocity, start, end in notes
        )
        if exported_notes[track_index] != expected:
            raise AssertionError(f"第 {track_index} 轨音高、鼓音符、时序或力度核验失败")
        pitched_count += sum(channel != 9 for channel, *_ in notes)
        drum_count += sum(channel == 9 for channel, *_ in notes)

    if not pitched_count or not drum_count:
        raise AssertionError("烟测示例必须同时包含非鼓音符和鼓音符")
    if event_signatures(exported) != event_signatures(source, semitones):
        raise AssertionError("导出未完整保留轨道、program、速度、拍号或其他 MIDI 事件")

    return {
        "status": "passed",
        "tracks": len(exported.tracks),
        "pitched_notes": pitched_count,
        "drum_notes": drum_count,
        "timing_and_velocity_unchanged": True,
        "drum_pitches_unchanged": True,
        "other_events_unchanged": True,
    }


def main() -> int:
    temporary_root = Path(os.environ.get("TMPDIR") or "/tmp").expanduser().resolve()
    temporary_root.mkdir(parents=True, exist_ok=True)
    artifacts = Path(tempfile.mkdtemp(prefix="music-score-transpose-", dir=temporary_root))
    summary: dict[str, object] = {"source": str(EXAMPLE), "artifacts": str(artifacts), "runs": []}
    runs = summary["runs"]
    original_bytes = EXAMPLE.read_bytes()
    exit_code = 0

    with (artifacts / "smoke.log").open("w", encoding="utf-8") as log:
        print(f"Source: {EXAMPLE}\nWorking directory: {ROOT}\nArtifacts: {artifacts}", file=log)
        try:
            source = read_smf(original_bytes)
            for semitones in (2, -3, 0):
                exported_path = artifacts / f"after-rain-{semitones:+d}.mid"
                command = [
                    "music-composer", "range-transpose", str(EXAMPLE),
                    "--semitones", f"{semitones:+d}", "--out", str(exported_path),
                ]
                run: dict[str, object] = {
                    "semitones": semitones,
                    "command": command,
                    "command_line": shlex.join(command),
                    "returncode": None,
                    "export": str(exported_path),
                }
                runs.append(run)
                print(f"\n$ {shlex.join(command)}\nExport: {exported_path}", file=log, flush=True)
                completed = subprocess.run(
                    command, cwd=ROOT, capture_output=True, text=True,
                    errors="replace", timeout=60,
                    env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                )
                run["returncode"] = completed.returncode
                print(f"Return code: {completed.returncode}", file=log)
                print(f"stdout:\n{completed.stdout}\nstderr:\n{completed.stderr}", file=log)
                if completed.returncode:
                    raise RuntimeError(f"{semitones:+d} 半音命令失败，退出码 {completed.returncode}")
                if EXAMPLE.read_bytes() != original_bytes:
                    raise AssertionError("源 MIDI 文件被修改")
                verification = verify_export(source, exported_path, semitones)
                verification["source_unchanged"] = True
                run["verification"] = verification
                print(f"Verification: {json.dumps(verification, ensure_ascii=False)}", file=log, flush=True)
                print(
                    f"核验通过：{semitones:+d} 半音，{verification['tracks']} 轨，"
                    f"{verification['pitched_notes']} 个非鼓音符、"
                    f"{verification['drum_notes']} 个鼓音符；节奏、力度和其他事件不变。"
                )
            summary["result"] = "passed"
        except Exception as error:
            exit_code = 1
            summary["result"] = "failed"
            summary["error"] = str(error)
            traceback.print_exc(file=log)
            print(f"烟测失败：{error}", file=sys.stderr)
        finally:
            summary["source_unchanged"] = EXAMPLE.exists() and EXAMPLE.read_bytes() == original_bytes
            if not summary["source_unchanged"]:
                exit_code = 1
                summary["result"] = "failed"
                summary["error"] = "源 MIDI 文件被修改或删除"
            print(f"\nResult: {summary['result']}\nSource unchanged: {summary['source_unchanged']}", file=log)
            (artifacts / "summary.json").write_text(
                json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
            )

    if not exit_code:
        print("全曲移调烟测通过：+2、-3、0 半音导出均已回读验证，源文件未修改。")
    print(f"产物与日志目录：{artifacts}")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
