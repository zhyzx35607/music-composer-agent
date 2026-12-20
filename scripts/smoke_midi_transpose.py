"""生成 MIDI 作品，通过正式 CLI 移调并核验导出文件。"""

from __future__ import annotations

import json
import shutil
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, pair_notes, read_smf  # noqa: E402


def run(
    command: list[str], log_path: Path, *, expect_success: bool = True
) -> dict[str, str | int]:
    rendered_command = shlex.join(command)
    print(f"执行：{rendered_command}", flush=True)
    result = subprocess.run(
        command, cwd=ROOT, capture_output=True, check=False, text=True
    )
    if result.stdout:
        print(result.stdout, end="", flush=True)
    if result.stderr:
        print(result.stderr, end="", file=sys.stderr, flush=True)
    with log_path.open("a", encoding="utf-8") as log:
        log.write(f"$ {rendered_command}\n")
        if result.stdout:
            log.write(result.stdout)
        if result.stderr:
            log.write(result.stderr)
        log.write(f"退出码：{result.returncode}\n")
    command_result = {
        "command": rendered_command,
        "stdout": result.stdout,
        "stderr": result.stderr,
        "return_code": result.returncode,
    }
    if expect_success and result.returncode:
        raise subprocess.CalledProcessError(
            result.returncode, command, output=result.stdout, stderr=result.stderr
        )
    if not expect_success and result.returncode == 0:
        raise AssertionError(f"命令本应失败但成功退出：{rendered_command}")
    return command_result


def read_valid_midi(path: Path, label: str) -> tuple[bytes, MidiFile]:
    if path.suffix.lower() != ".mid":
        raise AssertionError(f"{label} 输出路径必须使用 .mid 扩展名：{path}")
    if not path.is_file():
        raise AssertionError(f"{label} 未生成预期文件：{path}")
    data = path.read_bytes()
    if not data:
        raise AssertionError(f"{label} 文件为空：{path}")
    try:
        midi = read_smf(data)
    except ValueError as exc:
        raise AssertionError(f"{label} 不是合法的标准 MIDI 文件：{path}") from exc
    return data, midi


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    if findings:
        raise AssertionError(f"MIDI 音符配对异常：{findings}")
    return [
        sorted(
            (note.channel, note.pitch, note.velocity, note.start, note.end - note.start)
            for note in notes
            if note.track == track_index
        )
        for track_index in range(len(midi.tracks))
    ]


def track_names(midi: MidiFile) -> list[bytes]:
    return [
        next(
            (
                event.payload
                for event in track.events
                if event.kind == "meta" and event.meta_type == 0x03
            ),
            b"",
        )
        for track in midi.tracks
    ]


def tempo_events(midi: MidiFile) -> list[tuple[int, bytes]]:
    return [
        (event.tick, event.payload)
        for track in midi.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]


def program_changes(midi: MidiFile) -> list[tuple[int, int, int]]:
    return [
        (track_index, event.status & 0x0F, event.data[0])
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "midi" and event.status & 0xF0 == 0xC0 and event.data
    ]


def verify_export(
    source: MidiFile, exported: MidiFile, semitones: int
) -> dict[str, int]:
    if (exported.format, exported.division, len(exported.tracks)) != (
        source.format,
        source.division,
        len(source.tracks),
    ):
        raise AssertionError("导出改变了 MIDI 格式、分辨率或轨道数")
    if track_names(exported) != track_names(source):
        raise AssertionError("导出改变了音轨名称")
    if tempo_events(exported) != tempo_events(source) or not tempo_events(source):
        raise AssertionError("速度事件发生改变或缺失")
    if program_changes(exported) != program_changes(source) or not program_changes(
        source
    ):
        raise AssertionError("乐器音色（Program Change）发生改变或缺失")

    original_notes = notes_by_track(source)
    exported_notes = notes_by_track(exported)
    pitched_count = 0
    drum_count = 0
    for track_index, notes in enumerate(original_notes):
        expected = sorted(
            (
                channel,
                pitch if channel == 9 else pitch + semitones,
                velocity,
                start,
                duration,
            )
            for channel, pitch, velocity, start, duration in notes
        )
        if exported_notes[track_index] != expected:
            raise AssertionError(
                f"第 {track_index} 轨的音高、鼓音符、时序、力度或时长核验失败"
            )
        pitched_count += sum(channel != 9 for channel, *_ in notes)
        drum_count += sum(channel == 9 for channel, *_ in notes)

    if not pitched_count or not drum_count:
        raise AssertionError("生成作品必须同时包含有音高音符和 10 通道鼓音符")
    return {
        "tracks": len(exported.tracks),
        "pitched_notes": pitched_count,
        "drum_notes": drum_count,
    }


def main() -> int:
    artifacts = Path(tempfile.mkdtemp(prefix="midi-transpose-smoke-")).resolve()
    source_path = artifacts / "generated-jazz.mid"
    command_log = artifacts / "commands.log"
    head_sha = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
    ).strip()
    generator_command = [
        sys.executable,
        "-m",
        "agent.generators",
        "jazz",
        "--seed",
        "42",
        "--bars",
        "4",
        "--output",
        str(source_path.with_suffix("")),
    ]
    command_results = [run(generator_command, command_log)]
    source_bytes, source = read_valid_midi(source_path, "生成器")
    source_notes = notes_by_track(source)
    pitched_pitches = [
        pitch
        for notes in source_notes
        for channel, pitch, *_ in notes
        if channel != 9
    ]
    if not pitched_pitches:
        raise AssertionError("生成作品没有可用于越界移调核验的有音高音符")
    positive_overflow = 128 - max(pitched_pitches)
    negative_overflow = -(min(pitched_pitches) + 1)
    if positive_overflow <= 127:
        overflow_semitones = positive_overflow
    elif negative_overflow >= -127:
        overflow_semitones = negative_overflow
    else:
        raise AssertionError("无法为生成作品选择有效的越界移调半音数")
    cli_command = (
        ["music-composer"]
        if shutil.which("music-composer")
        else [sys.executable, "-m", "music_composer_agent"]
    )
    transpositions = []

    for semitones in (2, -3):
        export_path = artifacts / f"generated-jazz-{semitones:+d}.mid"
        command_results.append(
            run(
                [
                    *cli_command,
                    "range-transpose",
                    str(source_path),
                    "--semitones",
                    f"{semitones:+d}",
                    "--out",
                    str(export_path),
                ],
                command_log,
            )
        )
        current_source_bytes, _ = read_valid_midi(source_path, "原始作品")
        if current_source_bytes != source_bytes:
            raise AssertionError("移调过程中原始 MIDI 文件被修改")
        _, exported = read_valid_midi(export_path, "移调器")
        result = verify_export(source, exported, semitones)
        transpositions.append({"semitones": semitones, **result})
        print(
            f"核验通过 {semitones:+d}：{result['tracks']} 条音轨，"
            f"{result['pitched_notes']} 个有音高音符，{result['drum_notes']} 个鼓音符；"
            "时长、速度、乐器与鼓音符均保持正确。"
        )

    overflow_path = artifacts / f"generated-jazz-overflow-{overflow_semitones:+d}.mid"
    overflow_result = run(
        [
            *cli_command,
            "range-transpose",
            str(source_path),
            "--semitones",
            f"{overflow_semitones:+d}",
            "--out",
            str(overflow_path),
        ],
        command_log,
        expect_success=False,
    )
    command_results.append(overflow_result)
    failure_output = f"{overflow_result['stdout']}\n{overflow_result['stderr']}"
    if "超出 MIDI 音高范围" not in failure_output:
        raise AssertionError("越界移调没有报告 MIDI 音高范围错误")
    if overflow_path.exists():
        raise AssertionError("越界移调不应生成输出文件")
    current_source_bytes, _ = read_valid_midi(source_path, "原始作品")
    if current_source_bytes != source_bytes:
        raise AssertionError("移调过程中原始 MIDI 文件被修改")
    summary = {
        "head_sha": head_sha,
        "generated_midi": str(source_path),
        "commands_log": str(command_log),
        "commands": command_results,
        "transpositions": transpositions,
    }
    summary_path = artifacts / "summary.json"
    summary_path.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"MIDI 移调烟测通过；核验摘要：{summary_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
