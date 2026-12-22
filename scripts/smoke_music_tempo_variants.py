#!/usr/bin/env python3
"""通过正式 CLI 烟测 music.json 的多个速度倍率 MIDI 导出。"""

from __future__ import annotations

import importlib
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import mido

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
_midi_timeline = importlib.import_module("music_backend.midi_timeline.midi_timeline")
pair_notes = _midi_timeline.pair_notes
read_smf = _midi_timeline.read_smf


RATIOS = (("1", 1.0), ("0.75", 0.75), ("1.25", 1.25))


def _fixture() -> dict[str, Any]:
    return {
        "version": "1.0",
        "title": "速度变体烟测",
        "time_signature": "4/4",
        "ticks_per_beat": 480,
        "total_beats": 8,
        "tempo_events": [
            {"tick": 0, "microseconds_per_beat": 480_000},
            {"tick": 960, "microseconds_per_beat": 600_000},
            {"tick": 1920, "microseconds_per_beat": 450_000},
        ],
        "tracks": [
            {
                "name": "旋律",
                "channel": 0,
                "program": 40,
                "notes": [
                    {"pitch": 60, "start": 0, "duration": 1, "velocity": 96},
                    {"pitch": 64, "start": 2, "duration": 1.5, "velocity": 84},
                    {"pitch": 67, "start": 4, "duration": 2, "velocity": 72},
                ],
            },
            {
                "name": "鼓",
                "channel": 9,
                "program": 0,
                "notes": [
                    {"pitch": 36, "start": 0.5, "duration": 0.25, "velocity": 110},
                    {"pitch": 42, "start": 2.5, "duration": 0.25, "velocity": 62},
                    {"pitch": 38, "start": 4.5, "duration": 0.25, "velocity": 99},
                ],
            },
        ],
    }


def _note_signature(midi: Any) -> list[tuple[int, int, int, int, int, int]]:
    notes, findings = pair_notes(midi)
    assert not findings, f"音符配对失败：{findings}"
    return sorted(
        (note.track, note.channel, note.pitch, note.velocity, note.start, note.end)
        for note in notes
    )


def _tempo_signature(midi: Any) -> list[tuple[int, int, int]]:
    return [
        (track_index, event.tick, int.from_bytes(event.payload, "big"))
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]


def _event_signature(midi: Any) -> list[list[tuple[Any, ...]]]:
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


def _without_tempo(midi: mido.MidiFile) -> list[list[tuple[Any, ...]]]:
    """返回 mido 独立回读的非速度事件绝对 tick 视图。"""
    tracks: list[list[tuple[Any, ...]]] = []
    for track in midi.tracks:
        absolute_tick = 0
        events: list[tuple[Any, ...]] = []
        for message in track:
            absolute_tick += message.time
            if message.type == "set_tempo":
                continue
            fields = tuple(sorted((key, value) for key, value in message.dict().items() if key != "time"))
            events.append((absolute_tick, fields))
        tracks.append(events)
    return tracks


def _run_cli(source: Path, destination: Path, ratio: str) -> subprocess.CompletedProcess[str]:
    executable = shutil.which("music-composer")
    command = [executable] if executable else [sys.executable, "-m", "music_composer_agent"]
    command += [
        "midi-export",
        str(source),
        "--out",
        str(destination),
        "--tempo-ratio",
        ratio,
    ]
    return subprocess.run(
        command,
        cwd=ROOT,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
        capture_output=True,
        text=True,
        check=False,
    )


def _export(source: Path, destination: Path, ratio: str) -> None:
    result = _run_cli(source, destination, ratio)
    assert result.returncode == 0, (
        f"倍率 {ratio} 导出失败，退出码 {result.returncode}\n"
        f"stdout:\n{result.stdout}\nstderr:\n{result.stderr}"
    )
    assert destination.is_file(), f"倍率 {ratio} 没有创建 MIDI 输出"


def _check_output(
    output: Path,
    ratio: float,
    baseline: Any,
    source_mido: mido.MidiFile,
) -> None:
    raw = output.read_bytes()
    assert raw.startswith(b"MThd"), f"{output.name} 不是标准 MIDI"
    exported = read_smf(raw)
    independent = mido.MidiFile(output, charset="utf-8")
    assert (exported.format, exported.division, len(exported.tracks)) == (
        baseline.format,
        baseline.division,
        len(baseline.tracks),
    ), f"{output.name} 的 MIDI 结构发生变化"
    assert _note_signature(exported) == _note_signature(baseline), (
        f"{output.name} 的音高、力度、轨道、channel 或绝对音符 tick 发生变化"
    )

    expected_events: list[list[tuple[Any, ...]]] = []
    for track in baseline.tracks:
        track_events: list[tuple[Any, ...]] = []
        for event in track.events:
            payload = event.payload
            if event.kind == "meta" and event.meta_type == 0x51:
                payload = round(int.from_bytes(payload, "big") / ratio).to_bytes(3, "big")
            track_events.append(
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
        expected_events.append(track_events)
    assert _event_signature(exported) == expected_events, (
        f"{output.name} 的非速度事件或绝对 tick 发生变化"
    )

    expected_tempos = [
        (track_index, tick, round(mpqn / ratio))
        for track_index, tick, mpqn in _tempo_signature(baseline)
    ]
    assert _tempo_signature(exported) == expected_tempos, (
        f"{output.name} 的速度事件 tick 或 MPQN 缩放不正确"
    )
    assert _without_tempo(independent) == _without_tempo(source_mido), (
        f"{output.name} 的独立 mido 回读发现非速度事件或绝对 tick 变化"
    )
    expected_duration = 3.96 / ratio
    assert math.isfinite(independent.length)
    assert math.isclose(independent.length, expected_duration, rel_tol=0, abs_tol=1e-6), (
        f"{output.name} 时长 {independent.length:.9f}s 与期望 {expected_duration:.9f}s 不符"
    )


def _check_invalid(source: Path, directory: Path, ratio: str, original: bytes) -> None:
    destination = directory / f"tempo-invalid-{ratio}.mid"
    result = _run_cli(source, destination, ratio)
    assert result.returncode != 0, f"非法倍率 {ratio} 意外导出成功"
    assert not destination.exists(), f"非法倍率 {ratio} 留下了输出文件"
    assert "速度比例必须是大于 0 的有限数字" in (result.stdout + result.stderr), (
        f"非法倍率 {ratio} 的错误文本不符合预期：{result.stdout}{result.stderr}"
    )
    assert source.read_bytes() == original, f"非法倍率 {ratio} 修改了源 JSON"


def main() -> None:
    score = _fixture()
    source_bytes = json.dumps(score, ensure_ascii=False, indent=2).encode("utf-8") + b"\n"
    with tempfile.TemporaryDirectory(
        prefix="music-tempo-variants-", dir=os.environ.get("TMPDIR") or None
    ) as temporary:
        directory = Path(temporary)
        source = directory / "fixture.music.json"
        source.write_bytes(source_bytes)
        original = source.read_bytes()
        outputs: dict[float, Path] = {}
        for label, ratio in RATIOS:
            output = directory / f"tempo-{label}.mid"
            _export(source, output, label)
            outputs[ratio] = output
            assert source.read_bytes() == original, "CLI 修改了源 music.json"

        baseline = read_smf(outputs[1.0].read_bytes())
        ticks_per_beat = score["ticks_per_beat"]
        assert (baseline.format, baseline.division, len(baseline.tracks)) == (
            1,
            ticks_per_beat,
            len(score["tracks"]) + 1,
        ), "基准 MIDI 的格式、PPQN 或轨道数与源夹具不符"
        expected_notes = sorted(
            (
                track_index,
                track["channel"],
                note["pitch"],
                note["velocity"],
                round(note["start"] * ticks_per_beat),
                round((note["start"] + note["duration"]) * ticks_per_beat),
            )
            for track_index, track in enumerate(score["tracks"], start=1)
            for note in track["notes"]
        )
        assert _note_signature(baseline) == expected_notes, "基准 MIDI 的音符与源夹具不符"
        assert _tempo_signature(baseline) == [
            (0, event["tick"], event["microseconds_per_beat"])
            for event in score["tempo_events"]
        ], "基准 MIDI 的速度事件与源夹具不符"
        source_mido = mido.MidiFile(outputs[1.0], charset="utf-8")
        for ratio, output in outputs.items():
            _check_output(output, ratio, baseline, source_mido)

        tempo_versions = [_tempo_signature(read_smf(path.read_bytes())) for path in outputs.values()]
        assert len({tuple(version) for version in tempo_versions}) == 3, "三个版本的速度事件没有区别"
        _check_invalid(source, directory, "0", original)
        _check_invalid(source, directory, "nan", original)

    print("速度变体 MIDI 导出烟测通过：三个 MIDI 可读，音符/事件 tick 保持，速度和时长按倍率缩放。")


if __name__ == "__main__":
    main()
