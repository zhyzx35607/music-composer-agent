"""Verify real workstation exports for block, broken, and full MIDI."""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import pair_notes, read_smf  # noqa: E402

CHORD_TRACK_NAME = "钢琴和弦伴奏"
NO_ACCOMPANIMENT_TEST_TITLE = "没有伴奏时显示独立 MIDI 导出提示"
BLOCK_CHORDS = {
    "D": (62, 66, 69),
    "A": (69, 73, 76),
    "Bm": (71, 74, 78),
    "G": (67, 71, 74),
}
BROKEN_CHORDS = {
    "D": (62, 66, 69),
    "A": (69, 73, 76),
    "Bm": (71, 74, 78),
    "Dm": (62, 65, 69),
}
BROKEN_PATTERN = (0, 1, 2, 1, 2, 1, 0, 1)


def track_name(track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    return ""


def note_signature(midi, track) -> list[tuple[int, int, int, int, int]]:
    notes, findings = pair_notes(type(midi)(midi.format, midi.division, [track]))
    assert not findings, f"MIDI 音符配对检查失败：{findings}"
    return sorted((note.start, note.pitch, note.velocity, note.duration, note.channel) for note in notes)


def expected_signature(track: dict, division: int) -> list[tuple[int, int, int, int, int]]:
    return sorted(
        (
            round(note["start"] * division),
            note["pitch"],
            note["velocity"],
            max(1, round(note["duration"] * division)),
            track["channel"],
        )
        for note in track["notes"]
    )


def accompaniment_channel(source: dict) -> int:
    occupied = {track["channel"] for track in source["tracks"]}
    return next(channel for channel in range(16) if channel != 9 and channel not in occupied)


def expected_accompaniment_signature(
    source: dict,
    style: str,
    chords: tuple[str, ...],
    division: int,
    edited_broken_note: bool = False,
) -> list[tuple[int, int, int, int, int]]:
    channel = accompaniment_channel(source)
    expected = []
    if style == "block":
        for bar, chord in enumerate(chords):
            for pitch in BLOCK_CHORDS[chord]:
                expected.append((
                    round(bar * 4 * division),
                    pitch,
                    78,
                    max(1, round(3.92 * division)),
                    channel,
                ))
        return sorted(expected)

    for bar, chord in enumerate(chords):
        tones = BROKEN_CHORDS[chord]
        for event, tone_index in enumerate(BROKEN_PATTERN):
            start = bar * 4 + event * 0.5
            if edited_broken_note and bar == 2 and event == 0:
                start = 8.25
            expected.append((
                round(start * division),
                tones[tone_index],
                80 if event % 4 == 0 else 67,
                max(1, round(0.41 * division)),
                channel,
            ))
    return sorted(expected)


def available_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def redact_temporary_path(text: str, temporary: Path) -> str:
    return text.replace(str(temporary), "<smoke-temp>")


def run_workstation_smoke(outputs: dict[str, Path], artifacts: Path, temporary: Path) -> Path:
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        raise RuntimeError("缺少前端依赖；请先在 frontend 目录运行 npm ci。")

    runtime_tmp = temporary / "tmp"
    runtime_tmp.mkdir()
    environment = dict(os.environ)
    environment.pop("PLAYWRIGHT_USE_PREVIEW", None)
    environment.update(
        {
            "CI": "1",
            "TMPDIR": str(runtime_tmp),
            "CHORD_BLOCK_MIDI_OUTPUT": str(outputs["block"]),
            "CHORD_BROKEN_MIDI_OUTPUT": str(outputs["broken"]),
            "CHORD_FULL_MIDI_OUTPUT": str(outputs["full"]),
            "PLAYWRIGHT_PORT": str(available_port()),
        }
    )
    log_path = temporary / "playwright.log"
    with log_path.open("w", encoding="utf-8") as log:
        result = subprocess.run(
            [
                str(playwright),
                "test",
                "e2e/accompaniment.spec.mjs",
                "--grep",
                f"按小节生成柱式与分解和弦|{NO_ACCOMPANIMENT_TEST_TITLE}",
                "--output",
                str(artifacts),
            ],
            cwd=FRONTEND,
            env=environment,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=False,
        )
    log_path.write_text(
        redact_temporary_path(log_path.read_text(encoding="utf-8"), temporary),
        encoding="utf-8",
    )
    if result.returncode:
        raise RuntimeError(f"Playwright 烟测失败，退出码为 {result.returncode}；详情见 playwright.log。")
    log = log_path.read_text(encoding="utf-8")
    if NO_ACCOMPANIMENT_TEST_TITLE not in log or not re.search(r"\b2 passed\b", log):
        raise RuntimeError("Playwright 未确认两项入口烟测（含无伴奏导出提示）均已执行。")
    return log_path


def meta_events(midi, meta_type: int) -> list[tuple[int, bytes]]:
    return [
        (event.tick, event.payload)
        for track in midi.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == meta_type
    ]


def verify_export(path: Path, source: dict, mode: str) -> dict:
    data = path.read_bytes()
    midi = read_smf(data)
    assert midi.format == 1, f"预期 MIDI 格式为 1，实际为 {midi.format}"
    assert midi.division == source["ticks_per_beat"], (
        f"预期每拍 {source['ticks_per_beat']} tick，实际为 {midi.division}"
    )

    tempo = round(60_000_000 / source["tempo_bpm"])
    assert meta_events(midi, 0x51) == [(0, tempo.to_bytes(3, "big"))], (
        f"预期在 tick 0 仅有一个速度事件，每四分音符 {tempo} 微秒"
    )
    numerator, denominator = (int(value) for value in source["time_signature"].split("/"))
    assert denominator > 0 and denominator & (denominator - 1) == 0, "拍号分母必须为 2 的幂"
    expected_meter = bytes((numerator, denominator.bit_length() - 1, 24, 8))
    assert meta_events(midi, 0x58) == [(0, expected_meter)], (
        f"预期在 tick 0 仅有一个 {source['time_signature']} 拍号事件"
    )

    track_names = [track_name(track) for track in midi.tracks]
    assert len(track_names) == len(set(track_names)), f"MIDI 音轨名称重复：{track_names}"
    accompaniment_tracks = [track for track in source["tracks"] if track.get("role") != "melody"]
    exported_source_tracks = source["tracks"] if mode == "full" else accompaniment_tracks
    expected_names = [
        source["title"],
        *(track["name"] for track in exported_source_tracks),
        CHORD_TRACK_NAME,
    ]
    assert track_names == expected_names, f"{mode} MIDI 音轨组成与预期不符：{track_names}"
    tracks = {track_name(track): track for track in midi.tracks}
    signatures = {name: note_signature(midi, track) for name, track in tracks.items()}
    note_track_names = [name for name in track_names if signatures[name]]
    expected_note_tracks = [
        track["name"] for track in exported_source_tracks if track["notes"]
    ] + [CHORD_TRACK_NAME]
    assert note_track_names == expected_note_tracks, (
        f"{mode} MIDI 中含音符的音轨与预期不符：{note_track_names}"
    )
    assert signatures[source["title"]] == [], "元数据／标题轨不得包含音符"
    if mode != "full":
        melody_names = {track["name"] for track in source["tracks"] if track.get("role") == "melody"}
        assert melody_names.isdisjoint(track_names), (
            f"{mode} 伴奏 MIDI 必须排除所有旋律轨：{track_names}"
        )
        for accompaniment_track in accompaniment_tracks:
            assert signatures[accompaniment_track["name"]] == expected_signature(
                accompaniment_track, midi.division
            ), f"原有伴奏轨 {accompaniment_track['name']!r} 的音符发生变化"

    if mode == "full":
        for original in source["tracks"]:
            assert signatures[original["name"]] == expected_signature(original, midi.division), (
                f"原有音轨 {original['name']!r} 的音符发生变化"
            )
        style = "broken"
        chords = ("D", "A", "Bm", "Dm")
        edited_broken_note = True
    elif mode == "block":
        style = "block"
        chords = ("D", "A", "Bm", "G")
        edited_broken_note = False
    else:
        style = "broken"
        chords = ("D", "A", "Bm", "Dm")
        edited_broken_note = True

    expected_accompaniment = expected_accompaniment_signature(
        source,
        style,
        chords,
        midi.division,
        edited_broken_note=edited_broken_note,
    )
    actual_accompaniment = signatures[CHORD_TRACK_NAME]
    assert actual_accompaniment == expected_accompaniment, (
        f"{mode} 和弦伴奏音符与生成／编辑后的预期不符；"
        f"预期 {len(expected_accompaniment)} 个，实际 {len(actual_accompaniment)} 个"
    )
    assert all(0 <= note[0] < source["total_beats"] * midi.division for note in actual_accompaniment), (
        "伴奏音符的起点必须位于四小节示例范围内"
    )
    chord_notes = [
        {
            "start_tick": start,
            "start_beats": round(start / midi.division, 4),
            "pitch_midi": pitch,
            "velocity": velocity,
            "duration_ticks": duration,
            "duration_beats": round(duration / midi.division, 4),
            "channel": channel,
        }
        for start, pitch, velocity, duration, channel in actual_accompaniment
    ]
    return {
        "file": path.name,
        "size_bytes": len(data),
        "mode": mode,
        "format": midi.format,
        "division": midi.division,
        "tempo_bpm": source["tempo_bpm"],
        "tempo_microseconds_per_quarter": tempo,
        "time_signature": source["time_signature"],
        "tracks": track_names,
        "melody_tracks_excluded": [
            track["name"] for track in source["tracks"] if track.get("role") == "melody"
        ] if mode != "full" else [],
        "accompaniment_note_count": len(chord_notes),
        "accompaniment_notes": chord_notes,
        "note_counts": {name: len(notes) for name, notes in signatures.items()},
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="运行真实 Chromium 工作站烟测，逐项校验柱式伴奏、分解伴奏和完整多轨 MIDI 下载。",
        epilog=(
            "准备：cd frontend && npm ci && npx playwright install chromium\n"
            "输出：MIDI、日志与摘要保留在 $TMPDIR 下（未设置则使用系统临时目录）。\n"
            "校验：伴奏包含所有非旋律原轨并排除旋律；完整导出保留全部原轨。"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        add_help=False,
    )
    options = parser.add_argument_group("选项")
    options.add_argument("-h", "--help", action="help", help="显示此帮助并退出，不启动浏览器")
    options.add_argument(
        "--evidence-output",
        type=Path,
        help="将脱敏的真实工作站核查摘要另存到指定路径",
    )
    options.add_argument(
        "--log-output",
        type=Path,
        help="将脱敏的 Playwright 入口测试日志另存到指定路径",
    )
    arguments = parser.parse_args()

    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir())
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="accompaniment-solo-smoke-", dir=temp_root))
    outputs = {
        "block": temporary / "workstation-block-accompaniment.mid",
        "broken": temporary / "workstation-broken-accompaniment.mid",
        "full": temporary / "workstation-full-ensemble.mid",
    }
    artifacts = temporary / "playwright-artifacts"
    source = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    try:
        playwright_log = run_workstation_smoke(outputs, artifacts, temporary)
        summaries = []
        for mode, path in outputs.items():
            assert path.is_file(), f"工作站未保存 {mode} MIDI 下载文件"
            summaries.append(verify_export(path, source, mode))
        summary_path = temporary / "summary.json"
        evidence = {
            "entry": "真实 Chromium 工作站 /#/workstation",
            "playwright": {
                "result": "passed",
                "passed": 2,
                "tests": [
                    "按小节生成柱式与分解和弦，试听、保存重开并导出多轨 MIDI",
                    NO_ACCOMPANIMENT_TEST_TITLE,
                ],
            },
            "checks": {
                "generated_and_previewed": ["柱式和弦", "分解和弦"],
                "playback_switch": "完整合奏 ↔ 仅伴奏",
                "no_accompaniment_alert": "作品中没有可导出的伴奏音轨。",
                "midi_reopened_and_compared": ["音高", "起始 tick／拍", "时值 tick／拍", "速度", "拍号"],
                "melody_excluded_from_accompaniment_exports": True,
            },
            "exports": summaries,
        }
        summary_text = json.dumps(evidence, ensure_ascii=False, indent=2) + "\n"
        summary_path.write_text(summary_text, encoding="utf-8")
        if arguments.evidence_output:
            arguments.evidence_output.parent.mkdir(parents=True, exist_ok=True)
            arguments.evidence_output.write_text(summary_text, encoding="utf-8")
        if arguments.log_output:
            arguments.log_output.parent.mkdir(parents=True, exist_ok=True)
            arguments.log_output.write_text(playwright_log.read_text(encoding="utf-8"), encoding="utf-8")
    except Exception as error:
        message = redact_temporary_path(str(error), temporary)
        (temporary / "failure.txt").write_text(
            f"{type(error).__name__}: {message}\n", encoding="utf-8"
        )
        print("烟测产物保留在临时烟测目录；详情见 failure.txt 和 playwright.log。", file=sys.stderr)
        raise RuntimeError(message) from None

    print(f"已逐项验证三份真实工作站 MIDI 下载；摘要：{summary_path.name}")


if __name__ == "__main__":
    main()
