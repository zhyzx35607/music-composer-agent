"""Exercise the practice-tempo MIDI export through its public command line."""

from __future__ import annotations

import json
import importlib
import os
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_midi_timeline = importlib.import_module("music_backend.midi_timeline.midi_timeline")
MidiFile = _midi_timeline.MidiFile
pair_notes = _midi_timeline.pair_notes
read_smf = _midi_timeline.read_smf

RATIOS = (("1", 1.0), ("0.75", 0.75), ("1.25", 1.25))


def score_fixture(*, tempo_events: bool) -> dict[str, Any]:
    """Return a small score with enough metadata and overlapping tracks to inspect."""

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
            {"tick": 0, "microseconds_per_beat": 500_000},
            {"tick": 960, "microseconds_per_beat": 600_000},
            {"tick": 1_920, "microseconds_per_beat": 400_000},
        ]
    return score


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


def _run_cli(
    source: Path,
    destination: Path,
    ratio: str | None = None,
) -> subprocess.CompletedProcess[str]:
    command = [
        sys.executable,
        "-m",
        "music_composer_agent",
        "midi-export",
        str(source),
        "--out",
        str(destination),
    ]
    if ratio is not None:
        command.extend(("--tempo-ratio", ratio))
    return subprocess.run(
        command,
        cwd=ROOT,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        capture_output=True,
        text=True,
        check=False,
    )


def _export_checked(source: Path, destination: Path, ratio: str | None = None) -> None:
    result = _run_cli(source, destination, ratio)
    if result.returncode:
        command_ratio = "默认倍率" if ratio is None else f"倍率 {ratio}"
        raise AssertionError(
            f"CLI 导出失败（{command_ratio}，退出码 {result.returncode}）\n"
            f"标准输出：{result.stdout}\n标准错误：{result.stderr}"
        )
    if not destination.is_file():
        raise AssertionError(f"CLI 没有创建 MIDI 输出：{destination}")


def _verify_output(
    score: dict[str, Any],
    baseline: MidiFile,
    output: Path,
    ratio: float,
) -> None:
    exported_bytes = output.read_bytes()
    exported = read_smf(exported_bytes)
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


def _verify_fixture(directory: Path, score: dict[str, Any], label: str) -> None:
    source = directory / f"{label}.json"
    snapshot = directory / f"{label}.json.snapshot"
    source_bytes = json.dumps(score, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
    source.write_bytes(source_bytes)
    snapshot.write_bytes(source_bytes)

    default_output = directory / f"{label}.default.mid"
    _export_checked(source, default_output)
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

    ratio_one = directory / f"{label}.ratio-1.mid"
    _export_checked(source, ratio_one, "1")
    assert ratio_one.read_bytes() == default_output.read_bytes(), (
        f"{label} 的显式倍率 1 输出没有保持默认导出的 MIDI 字节"
    )

    for ratio_text, ratio in RATIOS:
        output = directory / f"{label}.ratio-{ratio_text}.mid"
        if ratio_text == "1":
            output = ratio_one
        else:
            _export_checked(source, output, ratio_text)
        _verify_output(score, baseline, output, ratio)

    assert source.read_bytes() == snapshot.read_bytes(), f"{label} 的源 JSON 被 CLI 修改"
    print(f"{label} 烟测通过：倍率 1、0.75、1.25，音符和速度事件校验通过。")


def _verify_invalid_ratio(directory: Path, source: Path, snapshot: Path) -> None:
    output = directory / "invalid-ratio.mid"
    result = _run_cli(source, output, "0")
    assert result.returncode != 0, "非法速度倍率意外令 CLI 成功"
    assert not output.exists(), "非法速度倍率留下了 MIDI 输出"
    assert source.read_bytes() == snapshot.read_bytes(), "非法倍率修改了源 JSON"
    print("非法倍率烟测通过：CLI 失败且没有留下有效 MIDI，源 JSON 未改变。")


def main() -> None:
    temp_parent = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_parent.mkdir(parents=True, exist_ok=True)
    directory = Path(tempfile.mkdtemp(prefix="practice-tempo-export-", dir=temp_parent))
    try:
        multi_tempo = score_fixture(tempo_events=True)
        single_tempo = score_fixture(tempo_events=False)
        single_tempo["tempo_bpm"] = 100
        no_tempo = score_fixture(tempo_events=False)
        _verify_fixture(directory, multi_tempo, "multi-tempo")
        _verify_fixture(directory, single_tempo, "single-tempo")
        _verify_fixture(directory, no_tempo, "no-tempo")
        _verify_invalid_ratio(
            directory,
            directory / "multi-tempo.json",
            directory / "multi-tempo.json.snapshot",
        )
    except BaseException as exc:
        failure = directory / "failure.txt"
        failure.write_text(
            "练习速度 MIDI 导出烟测失败\n"
            f"{exc}\n\n{traceback.format_exc()}",
            encoding="utf-8",
        )
        print(
            f"练习速度 MIDI 导出烟测失败，临时目录已保留：{directory}\n"
            f"失败日志：{failure}",
            file=sys.stderr,
        )
        raise
    else:
        shutil.rmtree(directory)
        print("练习速度 MIDI 导出烟测全部通过，临时文件已清理。")


if __name__ == "__main__":
    main()
