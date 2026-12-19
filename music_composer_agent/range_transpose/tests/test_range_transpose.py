from __future__ import annotations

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
from music_composer_agent.range_transpose import analyze_track, transpose_track
from music_composer_agent.range_transpose.cli import main as range_transpose_main

EXAMPLE = Path(__file__).parents[3] / "examples" / "piano_roll" / "short-melody.mid"


def _signature(track: Track) -> tuple[tuple[object, ...], ...]:
    return tuple(
        (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)
        for event in track.events
    )


def test_analysis_reports_pitch_range_candidates_and_span_limit() -> None:
    source = EXAMPLE.read_bytes()
    analysis = analyze_track(source, 1, 58, 75)
    assert (analysis.lowest_pitch, analysis.highest_pitch, analysis.note_count) == (60, 72, 16)
    assert analysis.feasible_offsets == tuple(range(-2, 4))
    assert analyze_track(source, 1, 65, 75).out_of_range_count > 0

    narrow = analyze_track(source, 1, 65, 73)
    assert narrow.feasible_offsets == ()
    assert narrow.limitation == "旋律跨度为 12 个半音，超过目标音域可容纳的 8 个半音，无法仅靠整体移调完整适配。"


def test_transpose_keeps_timing_velocity_other_tracks_and_drums() -> None:
    source_midi = MidiFile(1, 480, [
        Track([Event(0, "meta", meta_type=0x51, payload=b"\x07\xa1\x20")]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Melody"),
            Event(0, "midi", status=0x90, data=bytes((60, 91)), order=1),
            Event(0, "midi", status=0x99, data=bytes((36, 100)), order=2),
            Event(120, "midi", status=0x80, data=bytes((60, 23)), order=3),
            Event(120, "midi", status=0x89, data=bytes((36, 11)), order=4),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Drums"),
            Event(0, "midi", status=0x99, data=bytes((38, 84)), order=1),
            Event(60, "midi", status=0x89, data=bytes((38, 9)), order=2),
        ]),
    ])
    source = write_smf(source_midi)
    original = read_smf(source)
    exported = read_smf(transpose_track(source, 1, 2))

    assert _signature(exported.tracks[0]) == _signature(original.tracks[0])
    assert _signature(exported.tracks[2]) == _signature(original.tracks[2])
    original_mixed_drums = [event for event in original.tracks[1].events if event.status & 0x0F == 9]
    exported_mixed_drums = [event for event in exported.tracks[1].events if event.status & 0x0F == 9]
    assert exported_mixed_drums == original_mixed_drums
    notes, findings = pair_notes(MidiFile(exported.format, exported.division, [exported.tracks[1]]))
    assert not findings
    melody_notes = [note for note in notes if note.channel == 0]
    assert [(note.pitch, note.velocity, note.start, note.end) for note in melody_notes] == [(62, 91, 0, 120)]


def test_transpose_changes_note_on_and_note_off_together_without_mutating_source() -> None:
    source = write_smf(MidiFile(0, 480, [Track([
        Event(0, "midi", status=0x90, data=bytes((60, 91)), order=0),
        Event(120, "midi", status=0x80, data=bytes((60, 23)), order=1),
        Event(120, "meta", meta_type=0x2F, order=2),
    ])]))
    original_bytes = source

    exported = transpose_track(source, 0, 2)

    assert source == original_bytes
    original_events = read_smf(source).tracks[0].events
    exported_events = read_smf(exported).tracks[0].events
    assert [(event.status, event.data) for event in original_events if event.kind == "midi"] == [
        (0x90, bytes((60, 91))), (0x80, bytes((60, 23))),
    ]
    assert [(event.status, event.data) for event in exported_events if event.kind == "midi"] == [
        (0x90, bytes((62, 91))), (0x80, bytes((62, 23))),
    ]


def test_transpose_rejects_overflow_from_note_off_without_partial_output() -> None:
    source = write_smf(MidiFile(0, 480, [Track([
        Event(0, "midi", status=0x90, data=bytes((127, 91)), order=0),
        Event(120, "midi", status=0x80, data=bytes((127, 23)), order=1),
        Event(120, "meta", meta_type=0x2F, order=2),
    ])]))

    with pytest.raises(ValueError, match="0 到 127"):
        transpose_track(source, 0, 1)

    assert [event.data for event in read_smf(source).tracks[0].events if event.kind == "midi"] == [
        bytes((127, 91)), bytes((127, 23)),
    ]


def test_transpose_rejects_overflow_from_zero_velocity_note_on_without_partial_output() -> None:
    source = write_smf(MidiFile(0, 480, [Track([
        Event(0, "midi", status=0x90, data=bytes((60, 91)), order=0),
        Event(120, "midi", status=0x90, data=bytes((127, 0)), order=1),
        Event(120, "meta", meta_type=0x2F, order=2),
    ])]))

    with pytest.raises(ValueError, match="0 到 127"):
        transpose_track(source, 0, 1)

    assert [event.data for event in read_smf(source).tracks[0].events if event.kind == "midi"] == [
        bytes((60, 91)), bytes((127, 0)),
    ]


def test_transpose_preserves_channel_nine_events_even_when_track_name_is_generic() -> None:
    source = write_smf(MidiFile(0, 480, [Track([
        Event(0, "meta", meta_type=0x03, payload=b"Kit", order=0),
        Event(0, "midi", status=0x99, data=bytes((36, 100)), order=1),
        Event(120, "midi", status=0x89, data=bytes((36, 10)), order=2),
        Event(120, "meta", meta_type=0x2F, order=3),
    ])]))

    with pytest.raises(ValueError, match="没有可移调"):
        transpose_track(source, 0, 2)
    assert transpose_track(source, 0, 0, transpose_drums=True)
    exported = read_smf(transpose_track(source, 0, 2, transpose_drums=True))
    assert [(event.status, event.data) for event in exported.tracks[0].events if event.kind == "midi"] == [
        (0x99, bytes((38, 100))), (0x89, bytes((38, 10))),
    ]


def test_cli_reports_candidates_and_exports_without_changing_source(tmp_path, capsys) -> None:
    source_path = tmp_path / "原始旋律.mid"
    output_path = tmp_path / "舒适音域版本.mid"
    source_path.write_bytes(EXAMPLE.read_bytes())
    source_before = source_path.read_bytes()

    range_transpose_main([
        str(source_path),
        "--track", "1",
        "--target-low", "62",
        "--target-high", "74",
        "--semitones", "2",
        "--out", str(output_path),
    ])

    report = capsys.readouterr().out
    assert "原曲最低音：C4，最高音：C5" in report
    assert "可完整落入目标音域的偏移量（半音）：+2" in report
    assert output_path.is_file()
    assert source_path.read_bytes() == source_before

    original = read_smf(source_before)
    exported = read_smf(output_path.read_bytes())
    original_notes, original_findings = pair_notes(original)
    exported_notes, exported_findings = pair_notes(exported)
    assert not original_findings
    assert not exported_findings
    assert [
        (note.pitch, note.velocity, note.start, note.end)
        for note in original_notes if note.track == 1 and note.channel != 9
    ] == [
        (note.pitch - 2, note.velocity, note.start, note.end)
        for note in exported_notes if note.track == 1 and note.channel != 9
    ]


def test_cli_help_explains_offline_scope_and_usage(capsys) -> None:
    try:
        range_transpose_main(["--help"])
    except SystemExit as error:
        assert error.code == 0
    else:
        raise AssertionError("帮助选项应退出")

    help_text = capsys.readouterr().out
    assert "标准 MIDI" in help_text
    assert "编辑器移调请使用“音轨移调与对比试听”面板" in help_text
    assert "仅分析第 0 轨相对目标音域的候选移调量" in help_text
    assert "将第 0 轨升高两个半音并另存为新文件" in help_text
    assert "手动指定 --semitones 时不会强制落入目标音域" in help_text
    assert "候选移调量：\n  music-composer range-transpose 原曲.mid --track 0 \\\n" in help_text
    assert "--target-low 48 --target-high 84 --semitones 2 \\\n    --out 新版本.mid" in help_text
    assert "positional arguments" not in help_text
    assert "show this help message and exit" not in help_text
