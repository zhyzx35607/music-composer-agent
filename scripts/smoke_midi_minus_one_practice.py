"""用真实 MIDI 文件和正式 CLI 核验减一练习伴奏导出。"""

from __future__ import annotations

import hashlib
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import Event, MidiFile, Track, pair_notes, read_smf, write_smf  # noqa: E402


DIVISION = 480
TRACK_NAMES = ("旋律", "钢琴伴奏", "鼓组")
EXCLUDED_TRACK = 0


def _track_name(name: str, events: list[Event]) -> None:
    events.append(Event(0, "meta", meta_type=0x03, payload=name.encode("utf-8"), order=len(events)))


def _add_note(
    events: list[Event], channel: int, pitch: int, start: int, end: int, velocity: int
) -> None:
    events.append(Event(start, "midi", status=0x90 | channel,
                        data=bytes((pitch, velocity)), order=len(events)))
    events.append(Event(end, "midi", status=0x80 | channel,
                        data=bytes((pitch, 0)), order=len(events)))


def make_fixture() -> MidiFile:
    melody_events: list[Event] = []
    _track_name(TRACK_NAMES[0], melody_events)
    for pitch, start, end, velocity in (
        (60, 0, 360, 88), (64, 480, 840, 93), (67, 960, 1440, 79),
        (69, 1920, 2280, 101), (72, 2400, 2880, 86), (71, 3120, 3480, 95),
    ):
        _add_note(melody_events, 0, pitch, start, end, velocity)

    accompaniment_events: list[Event] = []
    _track_name(TRACK_NAMES[1], accompaniment_events)
    accompaniment_events.extend((
        Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=1),
        Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big"), order=2),
        Event(1920, "meta", meta_type=0x58, payload=bytes((3, 2, 24, 8)), order=3),
        Event(1920, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big"), order=4),
    ))
    for pitch, start, end, velocity in (
        (48, 0, 840, 74), (55, 960, 1800, 82),
        (52, 1920, 2760, 91), (59, 2880, 3600, 77),
    ):
        _add_note(accompaniment_events, 1, pitch, start, end, velocity)
    accompaniment_events.append(Event(0, "midi", status=0xC1, data=bytes((0,)), order=5))

    drum_events: list[Event] = []
    _track_name(TRACK_NAMES[2], drum_events)
    for pitch, start, end, velocity in (
        (36, 0, 120, 112), (42, 480, 600, 61), (38, 960, 1080, 104),
        (42, 1440, 1560, 58), (36, 1920, 2040, 109), (46, 2400, 2520, 72),
        (38, 2880, 3000, 99), (42, 3360, 3480, 65),
    ):
        _add_note(drum_events, 9, pitch, start, end, velocity)

    return MidiFile(1, DIVISION, [
        Track(melody_events),
        Track(accompaniment_events),
        Track(drum_events),
    ])


def read_midi(path: Path, label: str) -> tuple[bytes, MidiFile]:
    if not path.is_file():
        raise AssertionError(f"{label}未生成：{path}")
    raw = path.read_bytes()
    if not raw:
        raise AssertionError(f"{label}为空：{path}")
    try:
        return raw, read_smf(raw)
    except ValueError as error:
        raise AssertionError(f"{label}不是有效 SMF：{path}") from error


def note_signatures(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    if findings:
        raise AssertionError(f"MIDI 音符配对异常：{findings}")
    return [
        sorted((note.channel, note.pitch, note.velocity, note.start, note.end)
               for note in notes if note.track == track_index)
        for track_index in range(len(midi.tracks))
    ]


def track_names(midi: MidiFile) -> list[str]:
    return [
        next((event.payload.decode("utf-8", errors="replace")
              for event in track.events
              if event.kind == "meta" and event.meta_type == 0x03), "")
        for track in midi.tracks
    ]


def timing_metadata(midi: MidiFile) -> list[tuple[int, int, int, bytes]]:
    return [
        (track_index, event.tick, event.meta_type, event.payload)
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type in (0x51, 0x58)
    ]


def verify_export(source: MidiFile, exported: MidiFile) -> dict[str, int]:
    if (exported.format, exported.division, len(exported.tracks)) != (
        source.format, source.division, len(source.tracks)
    ):
        raise AssertionError("导出改变了 SMF 格式、PPQN 分辨率或音轨数量")
    if track_names(exported) != list(TRACK_NAMES):
        raise AssertionError(f"导出改变了音轨名称或顺序：{track_names(exported)}")

    source_notes = note_signatures(source)
    exported_notes = note_signatures(exported)
    if any(not notes for notes in source_notes):
        raise AssertionError("源样本必须让旋律、伴奏和鼓组均包含音符")
    if exported_notes[EXCLUDED_TRACK]:
        raise AssertionError("排除的旋律轨仍包含音符")
    for track_index in range(len(source.tracks)):
        if track_index == EXCLUDED_TRACK:
            continue
        if exported_notes[track_index] != source_notes[track_index]:
            raise AssertionError(
                f"第 {track_index} 轨音符的通道、音高、力度或绝对起止 tick 被改变："
                f"{source_notes[track_index]} != {exported_notes[track_index]}"
            )
        if not exported_notes[track_index]:
            raise AssertionError(f"第 {track_index} 条非旋律音轨没有保留音符")

    source_metadata = timing_metadata(source)
    exported_metadata = timing_metadata(exported)
    if source_metadata != exported_metadata:
        raise AssertionError(
            f"速度或拍号事件被改变：{source_metadata} != {exported_metadata}"
        )
    tempo_events = [event for event in source_metadata if event[2] == 0x51]
    meter_events = [event for event in source_metadata if event[2] == 0x58]
    if len(tempo_events) < 2 or len(meter_events) < 2:
        raise AssertionError("样本须包含速度变化和拍号变化")
    if any(event[0] != 1 for event in tempo_events + meter_events):
        raise AssertionError("速度与拍号应放在伴奏轨，验证排除旋律后仍予保留")
    if not any(event[1] == 1920 for event in tempo_events + meter_events):
        raise AssertionError("速度与拍号变化应发生在非旋律轨的后续小节")

    return {
        "tracks": len(exported.tracks),
        "excluded_melody_notes": len(source_notes[EXCLUDED_TRACK]),
        "accompaniment_notes_preserved": len(exported_notes[1]),
        "drum_notes_preserved": len(exported_notes[2]),
        "tempo_events_preserved": len(tempo_events),
        "time_signature_events_preserved": len(meter_events),
    }


def run_cli(
    command: list[str], evidence_log: Path
) -> subprocess.CompletedProcess[str]:
    rendered = shlex.join(command)
    print(f"\n命令：{rendered}", flush=True)
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
    print(f"退出码：{result.returncode}")
    print("实际 stdout：")
    print(result.stdout or "（空）", end="" if result.stdout.endswith("\n") else "\n")
    if result.stderr:
        print("实际 stderr：", file=sys.stderr)
        print(result.stderr, end="" if result.stderr.endswith("\n") else "\n", file=sys.stderr)
    with evidence_log.open("a", encoding="utf-8") as log:
        log.write(f"命令：{rendered}\n退出码：{result.returncode}\n")
        log.write(f"实际 stdout：\n{result.stdout or '（空）'}")
        if result.stdout and not result.stdout.endswith("\n"):
            log.write("\n")
        if result.stderr:
            log.write(f"实际 stderr：\n{result.stderr}")
            if not result.stderr.endswith("\n"):
                log.write("\n")
    if result.returncode:
        raise subprocess.CalledProcessError(
            result.returncode, command, output=result.stdout, stderr=result.stderr
        )
    return result


def main() -> int:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    artifact_dir = os.environ.get("MIDI_MINUS_ONE_SMOKE_ARTIFACT_DIR")
    temporary = (
        Path(artifact_dir).resolve()
        if artifact_dir
        else Path(tempfile.mkdtemp(prefix="midi-minus-one-practice-", dir=temp_root))
    )
    temporary.mkdir(parents=True, exist_ok=True)
    source_path = temporary / "source.mid"
    output_path = temporary / "中文练习伴奏.mid"
    evidence_log = temporary / "actual-cli-output.log"
    evidence_log.write_text("", encoding="utf-8")
    source_path.write_bytes(write_smf(make_fixture()))
    original_bytes, source_midi = read_midi(source_path, "源 MIDI")
    if track_names(source_midi) != list(TRACK_NAMES):
        raise AssertionError("生成的 MIDI 样本音轨名称不正确")
    original_hash = hashlib.sha256(original_bytes).hexdigest()
    head_sha = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
    ).strip()
    cli = ([shutil.which("music-composer")] if shutil.which("music-composer")
           else [sys.executable, "-m", "music_composer_agent"])

    list_result = run_cli(
        [*cli, "midi-minus-one", "list", str(source_path)], evidence_log
    )
    if source_path.read_bytes() != original_bytes:
        raise AssertionError("list 命令修改了源 MIDI")
    export_result = run_cli(
        [
            *cli, "midi-minus-one", "export", str(source_path),
            "--exclude-track", str(EXCLUDED_TRACK), "--out", str(output_path),
        ],
        evidence_log,
    )
    unchanged = source_path.read_bytes() == original_bytes
    if not unchanged:
        raise AssertionError("导出过程中源 MIDI 字节发生变化")
    _, exported_midi = read_midi(output_path, "练习伴奏导出")
    checks = verify_export(source_midi, exported_midi)
    (temporary / "head_sha.txt").write_text(f"{head_sha}\n", encoding="utf-8")

    print("\nMIDI 减一练习伴奏结构烟测通过。")
    print(f"head_sha: {head_sha}")
    print(f"源 MIDI：{source_path}（SHA-256 {original_hash}，字节未变化）")
    print(f"导出 MIDI：{output_path}（{output_path.stat().st_size} 字节）")
    print(f"list 实际输出长度：{len(list_result.stdout)} 字符；export 实际输出长度：{len(export_result.stdout)} 字符")
    print(f"结构核验：{checks}")
    print("注意：这些 SMF 结构检查不等于音频试听。")
    print(f"真实命令输出日志：{evidence_log}")
    print(f"TMPDIR 产物目录：{temporary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
