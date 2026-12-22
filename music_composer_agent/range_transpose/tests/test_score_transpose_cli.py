from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)

ROOT = Path(__file__).resolve().parents[3]


def _run_cli(source: Path, *arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "music_composer_agent", "range-transpose", str(source), *arguments],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )


@pytest.fixture
def source_path(tmp_path: Path) -> Path:
    source = tmp_path / "原曲.mid"
    source.write_bytes(write_smf(MidiFile(0, 480, [
        Track([
            Event(0, "midi", status=0x90, data=bytes((60, 91))),
            Event(120, "midi", status=0x80, data=bytes((60, 23))),
        ]),
    ])))
    return source


def _multi_track_source() -> bytes:
    return write_smf(MidiFile(1, 480, [
        Track([
            Event(0, "meta", meta_type=0x51, payload=b"\x07\xa1\x20"),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Melody"),
            Event(0, "midi", status=0xC0, data=bytes((10,)), order=1),
            Event(0, "midi", status=0x90, data=bytes((60, 91)), order=2),
            Event(120, "midi", status=0x80, data=bytes((60, 23)), order=3),
            Event(180, "midi", status=0x90, data=bytes((64, 77)), order=4),
            Event(360, "midi", status=0x80, data=bytes((64, 19)), order=5),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Harmony"),
            Event(0, "midi", status=0xC1, data=bytes((41,)), order=1),
            Event(60, "midi", status=0x91, data=bytes((48, 72)), order=2),
            Event(180, "midi", status=0x81, data=bytes((48, 14)), order=3),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Drums"),
            Event(0, "midi", status=0xC9, data=bytes((0,)), order=1),
            Event(30, "midi", status=0x99, data=bytes((36, 100)), order=2),
            Event(90, "midi", status=0x89, data=bytes((36, 11)), order=3),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload="打击乐".encode()),
            Event(0, "midi", status=0xC2, data=bytes((5,)), order=1),
            Event(15, "midi", status=0x92, data=bytes((40, 83)), order=2),
            Event(75, "midi", status=0x82, data=bytes((40, 9)), order=3),
        ]),
    ]))


def _event_signature(event: Event) -> tuple[object, ...]:
    return (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)


def _track_name(track: Track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8", errors="replace")
    return ""


@pytest.mark.parametrize("destination_kind", ["original", "symlink", "hardlink"])
def test_score_cli_rejects_source_file_aliases(
    source_path: Path, tmp_path: Path, destination_kind: str,
) -> None:
    original_bytes = source_path.read_bytes()
    output = source_path if destination_kind == "original" else tmp_path / "别名.mid"
    if destination_kind == "symlink":
        output.symlink_to(source_path)
    elif destination_kind == "hardlink":
        output.hardlink_to(source_path)

    result = _run_cli(source_path, "--semitones", "2", "--out", str(output))

    assert result.returncode == 2, result.stderr
    assert "错误：导出路径不能与输入 MIDI 文件相同" in result.stderr
    assert source_path.read_bytes() == original_bytes
    assert output.read_bytes() == original_bytes


def test_score_cli_transposes_full_multitrack_score_and_preserves_events(tmp_path: Path) -> None:
    source_path = tmp_path / "多轨原曲.mid"
    output_path = tmp_path / "多轨升调.mid"
    source_bytes = _multi_track_source()
    source_path.write_bytes(source_bytes)

    result = _run_cli(source_path, "--semitones", "2", "--out", str(output_path))

    assert result.returncode == 0, result.stderr
    assert source_path.read_bytes() == source_bytes
    exported = read_smf(output_path.read_bytes())
    original = read_smf(source_bytes)
    assert (exported.format, exported.division, len(exported.tracks)) == (
        original.format,
        original.division,
        len(original.tracks),
    )

    original_tempos = [
        _event_signature(event)
        for track in original.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]
    exported_tempos = [
        _event_signature(event)
        for track in exported.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]
    assert exported_tempos == original_tempos

    original_programs = [
        (track_index, _event_signature(event))
        for track_index, track in enumerate(original.tracks)
        for event in track.events
        if event.kind == "midi" and event.status & 0xF0 == 0xC0
    ]
    exported_programs = [
        (track_index, _event_signature(event))
        for track_index, track in enumerate(exported.tracks)
        for event in track.events
        if event.kind == "midi" and event.status & 0xF0 == 0xC0
    ]
    assert exported_programs == original_programs

    original_notes, original_findings = pair_notes(original)
    exported_notes, exported_findings = pair_notes(exported)
    assert not original_findings
    assert not exported_findings
    assert len(exported_notes) == len(original_notes)
    original_notes_by_track = {index: [] for index in range(len(original.tracks))}
    exported_notes_by_track = {index: [] for index in range(len(exported.tracks))}
    for note in original_notes:
        original_notes_by_track[note.track].append(note)
    for note in exported_notes:
        exported_notes_by_track[note.track].append(note)

    for track_index in range(len(original.tracks)):
        original_track_notes = sorted(
            original_notes_by_track[track_index],
            key=lambda note: (note.channel, note.start, note.end, note.pitch),
        )
        exported_track_notes = sorted(
            exported_notes_by_track[track_index],
            key=lambda note: (note.channel, note.start, note.end, note.pitch),
        )
        assert len(exported_track_notes) == len(original_track_notes)
        drum_track = _track_name(original.tracks[track_index]).lower() in {"drums", "打击乐"}
        for original_note, exported_note in zip(original_track_notes, exported_track_notes):
            assert (exported_note.channel, exported_note.velocity, exported_note.start, exported_note.end) == (
                original_note.channel,
                original_note.velocity,
                original_note.start,
                original_note.end,
            )
            expected_shift = 0 if drum_track or original_note.channel == 9 else 2
            assert exported_note.pitch == original_note.pitch + expected_shift


@pytest.mark.parametrize(
    ("semitones", "expected_pitch", "signed_label"),
    [(1, 61, "+1"), (-1, 59, "-1")],
)
def test_score_cli_transposes_up_and_down_without_mutating_input(
    source_path: Path,
    tmp_path: Path,
    semitones: int,
    expected_pitch: int,
    signed_label: str,
) -> None:
    source_bytes = source_path.read_bytes()
    output_path = tmp_path / f"移调{signed_label}.mid"

    result = _run_cli(source_path, "--semitones", str(semitones), "--out", str(output_path))

    assert result.returncode == 0, result.stderr
    assert f"移调 {signed_label} 个半音" in result.stdout
    exported_notes, findings = pair_notes(read_smf(output_path.read_bytes()))
    assert not findings
    assert [note.pitch for note in exported_notes] == [expected_pitch]
    assert source_path.read_bytes() == source_bytes


def test_score_cli_overflow_keeps_source_and_existing_output_unchanged(tmp_path: Path) -> None:
    source_path = tmp_path / "多轨原曲.mid"
    output_path = tmp_path / "已有输出.mid"
    source_bytes = _multi_track_source()
    previous_output = b"existing destination must remain unchanged"
    source_path.write_bytes(source_bytes)
    output_path.write_bytes(previous_output)

    result = _run_cli(source_path, "--semitones", "68", "--out", str(output_path))

    assert result.returncode == 2, result.stderr
    assert "超出 MIDI 音高范围" in result.stderr
    assert "减小移调幅度" in result.stderr
    assert source_path.read_bytes() == source_bytes
    assert output_path.read_bytes() == previous_output


@pytest.mark.parametrize(
    ("semitones", "message"),
    [
        ("+68", "超出 MIDI 音高范围"),
        ("-61", "超出 MIDI 音高范围"),
        ("128", "移调半音数必须"),
        ("-128", "移调半音数必须"),
    ],
)
@pytest.mark.parametrize("existing_output", [False, True])
def test_score_cli_rejects_out_of_range_without_writing_output(
    source_path: Path, tmp_path: Path, semitones: str, message: str, existing_output: bool,
) -> None:
    original_bytes = source_path.read_bytes()
    output = tmp_path / "不得改写.mid"
    previous_output = b"existing destination must remain unchanged"
    if existing_output:
        output.write_bytes(previous_output)

    result = _run_cli(source_path, "--semitones", semitones, "--out", str(output))

    assert result.returncode == 2, result.stderr
    assert "错误：" in result.stderr
    assert message in result.stderr
    assert "减小移调幅度" in result.stderr
    assert source_path.read_bytes() == original_bytes
    if existing_output:
        assert output.read_bytes() == previous_output
    else:
        assert not output.exists()


@pytest.mark.parametrize(
    ("arguments", "missing_option"),
    [
        ((), "--semitones"),
        (("--semitones", "2"), "--out"),
        (("--out", "{output}"), "--semitones"),
        (("--track", "1", "--semitones", "2", "--out", "{output}"), "--target-low"),
        (
            ("--target-low", "40", "--target-high", "90", "--semitones", "2", "--out", "{output}"),
            "--track",
        ),
    ],
)
def test_score_cli_rejects_missing_or_partial_mode_arguments(
    source_path: Path, tmp_path: Path, arguments: tuple[str, ...], missing_option: str,
) -> None:
    original_bytes = source_path.read_bytes()
    output = tmp_path / "不完整参数.mid"

    result = _run_cli(source_path, *(argument.format(output=output) for argument in arguments))

    assert result.returncode == 2, result.stderr
    assert "错误：" in result.stderr
    assert missing_option in result.stderr
    assert source_path.read_bytes() == original_bytes
    assert not output.exists()
