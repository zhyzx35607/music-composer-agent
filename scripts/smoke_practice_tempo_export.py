"""Exercise practice-tempo scaling on JSON and MIDI inputs via the CLI."""

from __future__ import annotations

import argparse
import hashlib
import importlib
import io
import json
import math
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from typing import Any

import mido

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_midi_timeline = importlib.import_module("music_backend.midi_timeline.midi_timeline")
MidiFile = _midi_timeline.MidiFile
pair_notes = _midi_timeline.pair_notes
read_smf = _midi_timeline.read_smf

RATIOS = (
    ("default", None, 1.0),
    ("1", "1", 1.0),
    ("0.75", "0.75", 0.75),
    ("1.25", "1.25", 1.25),
)
TICKS_PER_BEAT = 480
TRACK_NAMES = ("Tempo Map", "旋律", "鼓")
EXPECTED_TEMPOS = ((0, 500_000), (960, 600_000), (1920, 400_000))
EXPECTED_NOTES = sorted(
    (
        (1, 0, 60, 91, 0, 480),
        (1, 0, 64, 82, 960, 1680),
        (1, 0, 67, 75, 1920, 2400),
        (2, 9, 36, 110, 240, 360),
        (2, 9, 42, 62, 960, 1080),
        (2, 9, 38, 99, 1920, 2160),
    )
)


def score_fixture(*, tempo_events: bool) -> dict[str, Any]:
    """Return a small score with metadata and overlapping tracks to inspect."""

    score: dict[str, Any] = {
        "version": "1.0",
        "title": "练习速度导出烟测",
        "time_signature": "4/4",
        "ticks_per_beat": 480,
        "total_beats": 6,
        "tracks": [
            {
                "name": "旋律",
                "channel": 0,
                "program": 40,
                "notes": [
                    {"pitch": 60, "start": 0, "duration": 1, "velocity": 91},
                    {"pitch": 64, "start": 2, "duration": 1.5, "velocity": 82},
                ],
            },
            {
                "name": "低音",
                "channel": 2,
                "program": 33,
                "notes": [
                    {"pitch": 48, "start": 0.5, "duration": 1.5, "velocity": 88},
                    {"pitch": 50, "start": 3.5, "duration": 1, "velocity": 79},
                ],
            },
        ],
    }
    if tempo_events:
        score["tempo_events"] = [
            {"tick": tick, "microseconds_per_beat": mpqn}
            for tick, mpqn in EXPECTED_TEMPOS
        ]
    return score


def midi_fixture() -> bytes:
    """Build a stable format-1 SMF with melody, drums, meter, and three tempos."""

    midi = mido.MidiFile(type=1, ticks_per_beat=TICKS_PER_BEAT, charset="utf-8")
    midi.tracks.append(
        mido.MidiTrack(
            [
                mido.MetaMessage("track_name", name=TRACK_NAMES[0], time=0),
                mido.MetaMessage("set_tempo", tempo=500_000, time=0),
                mido.MetaMessage(
                    "time_signature",
                    numerator=4,
                    denominator=4,
                    clocks_per_click=24,
                    notated_32nd_notes_per_beat=8,
                    time=0,
                ),
                mido.MetaMessage("marker", text="first segment", time=480),
                mido.MetaMessage("set_tempo", tempo=600_000, time=480),
                mido.MetaMessage("marker", text="second segment", time=480),
                mido.MetaMessage("set_tempo", tempo=400_000, time=480),
            ]
        )
    )
    midi.tracks.append(
        mido.MidiTrack(
            [
                mido.MetaMessage("track_name", name=TRACK_NAMES[1], time=0),
                mido.Message("program_change", channel=0, program=40, time=0),
                mido.Message("note_on", channel=0, note=60, velocity=91, time=0),
                mido.Message("note_off", channel=0, note=60, velocity=0, time=480),
                mido.Message("note_on", channel=0, note=64, velocity=82, time=480),
                mido.Message("note_off", channel=0, note=64, velocity=0, time=720),
                mido.Message("note_on", channel=0, note=67, velocity=75, time=240),
                mido.Message("note_off", channel=0, note=67, velocity=0, time=480),
            ]
        )
    )
    midi.tracks.append(
        mido.MidiTrack(
            [
                mido.MetaMessage("track_name", name=TRACK_NAMES[2], time=0),
                mido.Message("program_change", channel=9, program=0, time=0),
                mido.Message("note_on", channel=9, note=36, velocity=110, time=240),
                mido.Message("note_off", channel=9, note=36, velocity=0, time=120),
                mido.Message("note_on", channel=9, note=42, velocity=62, time=600),
                mido.Message("note_off", channel=9, note=42, velocity=0, time=120),
                mido.Message("note_on", channel=9, note=38, velocity=99, time=840),
                mido.Message("note_off", channel=9, note=38, velocity=0, time=240),
            ]
        )
    )
    buffer = io.BytesIO()
    midi.save(file=buffer)
    return buffer.getvalue()


def _event_signature(midi: MidiFile) -> list[list[tuple[object, ...]]]:
    return [
        [
            (
                event.tick,
                event.kind,
                event.status,
                event.data,
                event.meta_type,
                event.payload,
                event.order,
            )
            for event in track.events
        ]
        for track in midi.tracks
    ]


def _mido_event_signature(
    midi: mido.MidiFile, ratio: float = 1.0
) -> list[list[dict[str, Any]]]:
    tracks = []
    for track in midi.tracks:
        absolute_tick = 0
        events = []
        for message in track:
            absolute_tick += message.time
            event = message.dict()
            event["time"] = absolute_tick
            if message.type == "set_tempo":
                event["tempo"] = round(message.tempo / ratio)
            events.append(event)
        tracks.append(events)
    return tracks


def _tempo_events(midi: MidiFile) -> list[tuple[int, int, int]]:
    return [
        (track_index, event.tick, int.from_bytes(event.payload, "big"))
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]


def _track_name(track: Any) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    raise AssertionError("MIDI 轨道缺少名称事件")


def _note_signature(midi: MidiFile) -> list[tuple[int, int, int, int, int, int]]:
    notes, findings = pair_notes(midi)
    assert not findings, f"音符配对出现问题：{findings}"
    return sorted(
        (note.track, note.channel, note.pitch, note.velocity, note.start, note.end)
        for note in notes
    )


def _score_note_signature(score: dict[str, Any]) -> list[tuple[int, int, int, int, int, int]]:
    division = int(score["ticks_per_beat"])
    expected: list[tuple[int, int, int, int, int, int]] = []
    for track_index, track in enumerate(score["tracks"], start=1):
        for note in track["notes"]:
            if note["duration"] <= 0:
                continue
            expected.append(
                (
                    track_index,
                    track["channel"],
                    note["pitch"],
                    note["velocity"],
                    round(note["start"] * division),
                    round((note["start"] + note["duration"]) * division),
                )
            )
    return sorted(expected)


def _append_command_result(
    command: list[str],
    stdout: str,
    stderr: str,
    return_code: int | None,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
    *,
    error: str | None = None,
) -> None:
    result: dict[str, Any] = {
        "argv": command,
        "executable": shutil.which(command[0]),
        "cwd": str(ROOT),
        "stdout": stdout,
        "stderr": stderr,
        "return_code": return_code,
    }
    if error is not None:
        result["launch_error"] = error
    command_results.append(result)
    with command_log.open("a", encoding="utf-8") as log:
        log.write(f"$ {shlex.join(command)}\n")
        if stdout:
            log.write("stdout:\n" + stdout)
            if not stdout.endswith("\n"):
                log.write("\n")
        if stderr:
            log.write("stderr:\n" + stderr)
            if not stderr.endswith("\n"):
                log.write("\n")
        if error is not None:
            log.write(f"启动错误：{error}\n")
        log.write(f"退出码：{return_code}\n")
    command_results_path.write_text(
        json.dumps(command_results, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def _run_cli(
    source: Path,
    destination: Path,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
    ratio: str | None = None,
) -> subprocess.CompletedProcess[str]:
    command = [
        "music-composer",
        "midi-export",
        str(source),
        "--out",
        str(destination),
    ]
    if ratio is not None:
        command.extend(("--tempo-ratio", ratio))
    try:
        result = subprocess.run(
            command,
            cwd=ROOT,
            env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError as exc:
        _append_command_result(
            command,
            "",
            str(exc),
            None,
            command_log,
            command_results_path,
            command_results,
            error=str(exc),
        )
        raise
    _append_command_result(
        command,
        result.stdout,
        result.stderr,
        result.returncode,
        command_log,
        command_results_path,
        command_results,
    )
    return result


def _export_checked(
    source: Path,
    destination: Path,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
    ratio: str | None = None,
) -> None:
    result = _run_cli(
        source,
        destination,
        command_log,
        command_results_path,
        command_results,
        ratio,
    )
    if result.returncode:
        command_ratio = "默认倍率" if ratio is None else f"倍率 {ratio}"
        raise AssertionError(
            f"CLI 导出失败（{command_ratio}，退出码 {result.returncode}）\n"
            f"标准输出：{result.stdout}\n标准错误：{result.stderr}"
        )
    if not destination.is_file():
        raise AssertionError(f"CLI 没有创建 MIDI 输出：{destination}")


def _verify_json_output(
    score: dict[str, Any],
    baseline: MidiFile,
    output: Path,
    ratio: float,
) -> None:
    exported = read_smf(output.read_bytes())
    expected_shape = (baseline.format, baseline.division, len(baseline.tracks))
    assert (exported.format, exported.division, len(exported.tracks)) == expected_shape, (
        f"{output.name} 的 SMF 格式、division 或轨道数发生变化"
    )
    assert [_track_name(track) for track in exported.tracks] == [
        score["title"],
        *[track["name"] for track in score["tracks"]],
    ], f"{output.name} 的轨道名称发生变化"
    assert _note_signature(exported) == _note_signature(baseline), (
        f"{output.name} 的 pair_notes 结果发生变化"
    )

    expected_signature: list[list[tuple[object, ...]]] = []
    for track in baseline.tracks:
        track_signature: list[tuple[object, ...]] = []
        for event in track.events:
            payload = event.payload
            if event.kind == "meta" and event.meta_type == 0x51:
                mpqn = round(int.from_bytes(payload, "big") / ratio)
                payload = mpqn.to_bytes(3, "big")
            track_signature.append(
                (
                    event.tick,
                    event.kind,
                    event.status,
                    event.data,
                    event.meta_type,
                    payload,
                    event.order,
                )
            )
        expected_signature.append(track_signature)
    assert _event_signature(exported) == expected_signature, (
        f"{output.name} 的事件元数据或程序变化发生变化"
    )

    expected_tempos = [
        (track_index, tick, round(mpqn / ratio))
        for track_index, tick, mpqn in _tempo_events(baseline)
    ]
    assert _tempo_events(exported) == expected_tempos, (
        f"{output.name} 的速度事件没有按倍率缩放"
    )
    for track_index, track in enumerate(score["tracks"], start=1):
        programs = [
            (event.tick, event.status, event.data)
            for event in exported.tracks[track_index].events
            if event.kind == "midi" and event.status & 0xF0 == 0xC0
        ]
        assert programs == [(0, 0xC0 | track["channel"], bytes((track["program"],)))], (
            f"{output.name} 的轨道 {track['name']} 程序变化发生变化"
        )


def _verify_json_fixture(
    directory: Path,
    score: dict[str, Any],
    label: str,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
) -> None:
    source = directory / f"{label}.json"
    snapshot = directory / f"{label}.json.snapshot"
    source_bytes = json.dumps(score, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
    source.write_bytes(source_bytes)
    snapshot.write_bytes(source_bytes)

    default_output = directory / f"{label}.default.mid"
    _export_checked(source, default_output, command_log, command_results_path, command_results)
    baseline = read_smf(default_output.read_bytes())
    assert (baseline.format, baseline.division, len(baseline.tracks)) == (
        1,
        score["ticks_per_beat"],
        len(score["tracks"]) + 1,
    ), f"{label} 的 MIDI 结构不符合预期"
    assert _note_signature(baseline) == _score_note_signature(score), (
        f"{label} 默认导出的 pair_notes 与源 JSON 不一致"
    )
    if "tempo_events" not in score and "tempo_bpm" not in score:
        assert _tempo_events(baseline) == [(0, 0, 500_000)], (
            f"{label} 没有在第一轨 tick 0 插入默认速度事件"
        )

    for ratio_label, ratio_text, ratio in RATIOS:
        output = default_output
        if ratio_text is not None:
            output = directory / f"{label}.ratio-{ratio_label}.mid"
            _export_checked(
                source, output, command_log, command_results_path, command_results, ratio_text
            )
        if ratio_text == "1":
            assert output.read_bytes() == default_output.read_bytes(), (
                f"{label} 的显式倍率 1 输出没有保持默认导出的 MIDI 字节"
            )
        _verify_json_output(score, baseline, output, ratio)

    assert source.read_bytes() == snapshot.read_bytes(), f"{label} 的源 JSON 被 CLI 修改"
    print(f"{label} 烟测通过：倍率 1、0.75、1.25，音符和速度事件校验通过。")


def _verify_output(
    source_midi: MidiFile,
    independent_source: mido.MidiFile,
    output: Path,
    ratio: float,
) -> dict[str, float | str]:
    exported = read_smf(output.read_bytes())
    independent_export = mido.MidiFile(output, charset="utf-8")
    expected_shape = (source_midi.format, source_midi.division, len(source_midi.tracks))
    assert (exported.format, exported.division, len(exported.tracks)) == expected_shape, (
        f"{output.name} 的 SMF 格式、division 或轨道数发生变化"
    )
    assert [_track_name(track) for track in exported.tracks] == list(TRACK_NAMES), (
        f"{output.name} 的轨道名称发生变化"
    )
    assert _note_signature(exported) == EXPECTED_NOTES, (
        f"{output.name} 的音符、轨道或 channel 发生变化"
    )
    assert _mido_event_signature(independent_export) == _mido_event_signature(
        independent_source, ratio
    ), (
        f"{output.name} 的独立 mido 回读发现非速度事件、绝对 tick 或速度倍率不符"
    )

    expected_tempos = [
        (track_index, tick, round(mpqn / ratio))
        for track_index, tick, mpqn in _tempo_events(source_midi)
    ]
    assert _tempo_events(exported) == expected_tempos, (
        f"{output.name} 的速度事件没有按倍率缩放"
    )
    exported_duration = independent_export.length
    expected_duration = independent_source.length / ratio
    total_beats = max(
        (event.tick for track in source_midi.tracks for event in track.events),
        default=0,
    ) / source_midi.division
    duration_tolerance = total_beats * 0.5e-6 + 1e-9
    assert math.isfinite(exported_duration), f"{output.name} 的 MIDI 时长不是有限值"
    assert abs(exported_duration - expected_duration) <= duration_tolerance, (
        f"{output.name} 的独立回读时长 {exported_duration:.9f}s 与期望时长 "
        f"{expected_duration:.9f}s 相差超过 {duration_tolerance:.9f}s"
    )

    programs = [
        (track_index, event.tick, event.status, event.data)
        for track_index, track in enumerate(exported.tracks)
        for event in track.events
        if event.kind == "midi" and event.status & 0xF0 == 0xC0
    ]
    assert programs == [(1, 0, 0xC0, b"("), (2, 0, 0xC9, b"\x00")], (
        f"{output.name} 的乐器程序或 channel 9 鼓轨变化发生变化"
    )
    meters = [
        (track_index, event.tick, event.payload)
        for track_index, track in enumerate(exported.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x58
    ]
    assert meters == [(0, 0, bytes((4, 2, 24, 8)))], f"{output.name} 的拍号发生变化"

    return {
        "artifact": output.name,
        "tempo_ratio": ratio,
        "elapsed_seconds": exported_duration,
        "expected_seconds": expected_duration,
        "tolerance_seconds": duration_tolerance,
    }


def _verify_fixture(
    directory: Path,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
) -> list[dict[str, float | str]]:
    source = directory / "practice-tempo-input.mid"
    snapshot = directory / "practice-tempo-input.mid.snapshot"
    source_bytes = midi_fixture()
    source.write_bytes(source_bytes)
    snapshot.write_bytes(source_bytes)
    source_midi = read_smf(source_bytes)
    independent_source = mido.MidiFile(source, charset="utf-8")
    assert (source_midi.format, source_midi.division, len(source_midi.tracks)) == (1, 480, 3)
    assert [_track_name(track) for track in source_midi.tracks] == list(TRACK_NAMES)
    assert _tempo_events(source_midi) == [
        (0, tick, mpqn) for tick, mpqn in EXPECTED_TEMPOS
    ], "夹具没有包含预期的多个速度区段"
    assert _note_signature(source_midi) == EXPECTED_NOTES, "夹具音符内容不符合预期"
    assert independent_source.ticks_per_beat == TICKS_PER_BEAT
    assert independent_source.length > 0

    duration_checks: list[dict[str, float | str]] = []
    for label, ratio_text, ratio in RATIOS:
        output = directory / f"practice-tempo-{label}.mid"
        _export_checked(
            source,
            output,
            command_log,
            command_results_path,
            command_results,
            ratio_text,
        )
        assert source.read_bytes() == snapshot.read_bytes(), "CLI 修改了 MIDI 源文件"
        if ratio_text == "1":
            assert output.read_bytes() == (directory / "practice-tempo-default.mid").read_bytes(), (
                "MIDI 的显式倍率 1 输出没有保持默认导出的字节"
            )
        duration_checks.append(
            _verify_output(source_midi, independent_source, output, ratio)
        )

    return duration_checks


def _verify_invalid_ratio(
    directory: Path,
    source: Path,
    command_log: Path,
    command_results_path: Path,
    command_results: list[dict[str, Any]],
) -> None:
    output = directory / f"{source.stem}.invalid-ratio.mid"
    result = _run_cli(
        source,
        output,
        command_log,
        command_results_path,
        command_results,
        "0",
    )
    assert result.returncode != 0, "非法速度倍率意外令 CLI 成功"
    assert not output.exists(), "非法速度倍率留下了 MIDI 输出"
    assert source.read_bytes() == source.with_name(f"{source.name}.snapshot").read_bytes(), (
        "非法速度倍率修改了源文件"
    )
    print("非法倍率烟测通过：CLI 失败且没有留下 MIDI 输出。")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--artifacts-dir",
        type=Path,
        help="保存 MIDI 输入、导出产物、命令结果和验证摘要的目录",
    )
    args = parser.parse_args(argv)

    temp_parent = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_parent.mkdir(parents=True, exist_ok=True)
    if args.artifacts_dir is None:
        directory = Path(tempfile.mkdtemp(prefix="practice-tempo-export-", dir=temp_parent))
    else:
        directory = args.artifacts_dir.expanduser().resolve()
        directory.mkdir(parents=True, exist_ok=True)
        if any(directory.iterdir()):
            parser.error(f"证据目录必须为空，以免覆盖既有文件：{directory}")

    command_log = directory / "commands.log"
    command_results_path = directory / "command-results.json"
    verification_path = directory / "verification.json"
    command_results: list[dict[str, Any]] = []
    duration_checks: list[dict[str, float | str]] = []
    command_log.touch()
    command_results_path.write_text("[]\n", encoding="utf-8")
    try:
        multi_tempo = score_fixture(tempo_events=True)
        single_tempo = score_fixture(tempo_events=False)
        single_tempo["tempo_bpm"] = 100
        no_tempo = score_fixture(tempo_events=False)
        for label, score in (
            ("multi-tempo", multi_tempo),
            ("single-tempo", single_tempo),
            ("no-tempo", no_tempo),
        ):
            _verify_json_fixture(
                directory, score, label, command_log, command_results_path, command_results
            )
        _verify_invalid_ratio(
            directory,
            directory / "multi-tempo.json",
            command_log,
            command_results_path,
            command_results,
        )
        duration_checks = _verify_fixture(
            directory,
            command_log,
            command_results_path,
            command_results,
        )
        _verify_invalid_ratio(
            directory,
            directory / "practice-tempo-input.mid",
            command_log,
            command_results_path,
            command_results,
        )
        verification_path.write_text(
            json.dumps(
                {
                    "ok": True,
                    "cli": "music-composer",
                    "input": "practice-tempo-input.mid",
                    "input_sha256": hashlib.sha256(
                        (directory / "practice-tempo-input.mid").read_bytes()
                    ).hexdigest(),
                    "command_count": len(command_results),
                    "json_fixtures": ["multi-tempo", "single-tempo", "no-tempo"],
                    "explicit_ratio_one_matches_default": True,
                    "independent_reader": "mido",
                    "all_non_tempo_events_and_absolute_ticks_preserved": True,
                    "source_bytes_unchanged": True,
                    "duration_checks": duration_checks,
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    except BaseException as exc:
        failure = directory / "failure.txt"
        failure.write_text(
            "练习速度 MIDI 导出烟测失败\n"
            f"{exc}\n\n{traceback.format_exc()}",
            encoding="utf-8",
        )
        verification_path.write_text(
            json.dumps(
                {
                    "ok": False,
                    "cli": "music-composer",
                    "command_count": len(command_results),
                    "duration_checks": duration_checks,
                    "failure": str(exc),
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        print(
            f"练习速度 MIDI 导出烟测失败，证据目录已保留：{directory}\n"
            f"失败日志：{failure}\n命令结果：{command_results_path}",
            file=sys.stderr,
        )
        raise
    else:
        print(f"练习速度 MIDI 导出烟测全部通过；完整证据保存在：{directory}")


if __name__ == "__main__":
    main()
