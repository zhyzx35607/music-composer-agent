"""用真实 MIDI 文件验证音域分析、移调、导出和重新导入。"""

from __future__ import annotations

import hashlib
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)
from music_composer_agent.range_transpose import (
    analyze_track,
    pitch_name,
    transpose_track,
)

EXAMPLE = ROOT / "examples" / "piano_roll" / "short-melody.mid"


def _track_name(track: Track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8", errors="replace")
    return ""


def _notes(midi: MidiFile, track_index: int) -> list[tuple[int, int, int, int, int]]:
    track = midi.tracks[track_index]
    single_track = MidiFile(midi.format, midi.division, [track])
    paired, findings = pair_notes(single_track)
    assert not findings, findings
    return sorted(
        (note.channel, note.pitch, note.velocity, note.start, note.end)
        for note in paired
    )


def _events(track: Track) -> tuple[tuple[object, ...], ...]:
    return tuple(
        (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)
        for event in track.events
    )


def _with_drum_track(source: bytes) -> bytes:
    midi = read_smf(source)
    midi.tracks.append(
        Track(
            [
                Event(0, "meta", meta_type=0x03, payload="鼓组".encode(), order=0),
                Event(0, "midi", status=0x99, data=bytes((36, 96)), order=1),
                Event(240, "midi", status=0x89, data=bytes((36, 0)), order=2),
                Event(480, "midi", status=0x99, data=bytes((38, 82)), order=3),
                Event(720, "midi", status=0x89, data=bytes((38, 0)), order=4),
            ]
        )
    )
    midi.format = 1
    return write_smf(midi)


def main() -> None:
    original_bytes = EXAMPLE.read_bytes()
    project_bytes = _with_drum_track(original_bytes)

    with tempfile.TemporaryDirectory(prefix="音域移调-", dir=ROOT) as temporary:
        folder = Path(temporary)
        source_path = folder / "自写旋律原版.mid"
        export_path = folder / "自写旋律移调版.mid"
        source_path.write_bytes(project_bytes)

        # 模拟编辑器打开 MIDI，并按旋律音轨名称选择作品轨道。
        source = read_smf(source_path.read_bytes())
        melody_index = next(
            index
            for index, track in enumerate(source.tracks)
            if re.search(r"melody|旋律", _track_name(track), re.IGNORECASE)
            and _notes(source, index)
        )
        bass_index = next(
            index
            for index, track in enumerate(source.tracks)
            if "bass" in _track_name(track).lower() and _notes(source, index)
        )
        drum_index = next(
            index
            for index, track in enumerate(source.tracks)
            if _track_name(track) == "鼓组"
        )

        source_hash = hashlib.sha256(source_path.read_bytes()).digest()
        melody_before = _notes(source, melody_index)
        bass_before = _events(source.tracks[bass_index])
        drums_before = _notes(source, drum_index)
        assert melody_before and bass_before and drums_before

        # 目标音域为 E4–G♯5（MIDI 64–80），完整适配偏移为 +4 至 +8。
        analysis = analyze_track(source_path, melody_index, 64, 80)
        assert (analysis.lowest_pitch, analysis.highest_pitch, analysis.note_count) == (60, 72, 16)
        assert analysis.out_of_range_count > 0
        assert analysis.feasible_offsets == (4, 5, 6, 7, 8)

        # 目标音域缩窄为 F4–C♯5（65–73）时，旋律跨度超出可容纳范围。
        narrow = analyze_track(source_path, melody_index, 65, 73)
        assert narrow.feasible_offsets == ()
        assert narrow.limitation is not None and "无法仅靠整体移调" in narrow.limitation

        chosen_offset = analysis.feasible_offsets[0]
        export_path.write_bytes(transpose_track(source_path, melody_index, chosen_offset))

        # 模拟重新导入刚导出的 MIDI，核对轨道、力度、时间和音高。
        exported = read_smf(export_path.read_bytes())
        melody_after = _notes(exported, melody_index)
        assert len(melody_after) == len(melody_before)
        assert [note[1] for note in melody_after] == [note[1] + chosen_offset for note in melody_before]
        assert [(note[0], note[2], note[3], note[4]) for note in melody_after] == [
            (note[0], note[2], note[3], note[4]) for note in melody_before
        ], "移调改变了旋律的力度或节奏"
        assert _events(exported.tracks[bass_index]) == bass_before, "移调改变了其他音轨"
        assert _notes(exported, drum_index) == drums_before, "移调改变了鼓轨"
        assert (exported.format, exported.division, len(exported.tracks)) == (
            source.format,
            source.division,
            len(source.tracks),
        )
        assert hashlib.sha256(source_path.read_bytes()).digest() == source_hash, "原 MIDI 文件被覆盖"
        assert all(64 <= note[1] <= 80 for note in melody_after)

    print(
        "烟测通过：原旋律最低音/最高音为 "
        f"{pitch_name(analysis.lowest_pitch)}/{pitch_name(analysis.highest_pitch)}，"
        f"目标音域完整适配候选为 {', '.join(f'{value:+d}' for value in analysis.feasible_offsets)} 半音；"
        f"窄音域限制已显示；移调 {chosen_offset:+d} 半音后已导出并重新导入，"
        "节奏、力度、低音轨、鼓轨和原 MIDI 文件均保持不变。"
    )


if __name__ == "__main__":
    main()
