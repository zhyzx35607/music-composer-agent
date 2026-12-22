"""按目标音域分析并移调标准 MIDI 文件。"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from pathlib import Path

from music_backend.midi_timeline.midi_timeline import MidiFile, read_smf, write_smf


@dataclass(frozen=True)
class RangeAnalysis:
    """所选旋律轨道相对于目标音域的分析结果。"""

    track_index: int
    lowest_pitch: int
    highest_pitch: int
    note_count: int
    out_of_range_count: int
    target_low: int
    target_high: int
    feasible_offsets: tuple[int, ...]

    @property
    def can_fit(self) -> bool:
        return bool(self.feasible_offsets)

    @property
    def limitation(self) -> str | None:
        if self.can_fit:
            return None
        melody_span = self.highest_pitch - self.lowest_pitch
        target_span = self.target_high - self.target_low
        return (
            f"旋律跨度为 {melody_span} 个半音，超过目标音域可容纳的 "
            f"{target_span} 个半音，无法仅靠整体移调完整适配。"
        )


def _integer(value: int, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"{label}必须是 {minimum} 到 {maximum} 之间的整数")
    return value


def _midi(source: bytes | bytearray | str | Path) -> MidiFile:
    if isinstance(source, (str, Path)):
        return read_smf(Path(source).read_bytes())
    if isinstance(source, (bytes, bytearray)):
        return read_smf(bytes(source))
    raise TypeError("MIDI 输入必须是文件路径或 MIDI 字节数据")


def _track_index(midi: MidiFile, index: int) -> int:
    if not midi.tracks:
        raise ValueError("MIDI 文件没有轨道")
    return _integer(index, "轨道编号", 0, len(midi.tracks) - 1)


def _track_name(track: object) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8", errors="replace")
    return ""


def _named_drum_track(track: object) -> bool:
    return bool(re.search(r"drum|percussion|鼓|打击乐", _track_name(track), re.IGNORECASE))


def _note_pitch(event: object) -> tuple[int, int] | None:
    if event.kind != "midi" or event.status & 0xF0 not in (0x80, 0x90) or len(event.data) < 2:
        return None
    return event.status & 0x0F, event.data[0]


def _melody_note_on(event: object) -> tuple[int, int] | None:
    if event.kind != "midi" or event.status & 0xF0 != 0x90 or len(event.data) < 2:
        return None
    channel, pitch = event.status & 0x0F, event.data[0]
    if event.data[1] == 0 or channel == 9:
        return None
    return channel, pitch


def _melody_pitches(track: object) -> list[int]:
    if _named_drum_track(track):
        return []
    return [
        note[1]
        for event in track.events
        if (note := _melody_note_on(event)) is not None
    ]


def analyze_track(
    source: bytes | bytearray | str | Path,
    track_index: int,
    target_low: int,
    target_high: int,
) -> RangeAnalysis:
    """分析指定轨道，并列出可使全部旋律音符落入目标音域的偏移。"""
    midi = _midi(source)
    index = _track_index(midi, track_index)
    low = _integer(target_low, "目标最低音", 0, 127)
    high = _integer(target_high, "目标最高音", 0, 127)
    if low > high:
        raise ValueError("目标最低音不能高于目标最高音")

    pitches = _melody_pitches(midi.tracks[index])
    if not pitches:
        raise ValueError("所选轨道没有可分析的旋律音符")

    lowest = min(pitches)
    highest = max(pitches)
    first_offset = low - lowest
    last_offset = high - highest
    offsets = tuple(range(first_offset, last_offset + 1)) if first_offset <= last_offset else ()
    return RangeAnalysis(
        track_index=index,
        lowest_pitch=lowest,
        highest_pitch=highest,
        note_count=len(pitches),
        out_of_range_count=sum(pitch < low or pitch > high for pitch in pitches),
        target_low=low,
        target_high=high,
        feasible_offsets=offsets,
    )


def transpose_track(
    source: bytes | bytearray | str | Path,
    track_index: int,
    semitones: int,
    *,
    transpose_drums: bool = False,
) -> bytes:
    """移调单条旋律轨道，返回新 MIDI 字节并保留源文件的其他内容。"""
    midi = _midi(source)
    index = _track_index(midi, track_index)
    offset = _integer(semitones, "移调半音数", -127, 127)
    track = midi.tracks[index]
    if _named_drum_track(track) and not transpose_drums:
        raise ValueError("所选轨道标记为鼓轨，默认不会移调鼓轨")

    melody_pitches = _melody_pitches(track)
    if not melody_pitches and not transpose_drums:
        raise ValueError("所选轨道没有可移调的旋律音符")
    pitches = [
        note[1]
        for event in track.events
        if (note := _note_pitch(event)) is not None
        and (transpose_drums or note[0] != 9)
    ]
    if not pitches:
        raise ValueError("所选轨道没有可移调的旋律音符")
    shifted = [pitch + offset for pitch in pitches]
    if any(pitch < 0 or pitch > 127 for pitch in shifted):
        raise ValueError("移调结果超出 MIDI 音高范围 0 到 127")

    events = []
    for event in track.events:
        note = _note_pitch(event)
        if note is None:
            events.append(event)
            continue
        channel, pitch = note
        if channel == 9 and not transpose_drums:
            events.append(event)
            continue
        data = bytes((pitch + offset, event.data[1])) + event.data[2:]
        events.append(replace(event, data=data))
    track.events = events
    return write_smf(midi)


def transpose_score(source: bytes | bytearray | str | Path, semitones: int) -> bytes:
    """整体移调所有非鼓轨，并返回新 MIDI 字节。"""
    midi = _midi(source)
    offset = _integer(semitones, "移调半音数", -127, 127)

    pitches_to_shift: dict[tuple[int, int], int] = {}
    for track_index, track in enumerate(midi.tracks):
        if _named_drum_track(track):
            continue
        for event_index, event in enumerate(track.events):
            note = _note_pitch(event)
            if note is None or note[0] == 9:
                continue
            shifted = note[1] + offset
            if not 0 <= shifted <= 127:
                raise ValueError("移调结果超出 MIDI 音高范围 0 到 127")
            pitches_to_shift[(track_index, event_index)] = shifted

    for track_index, track in enumerate(midi.tracks):
        if _named_drum_track(track):
            continue
        track.events = [
            replace(event, data=bytes((pitches_to_shift[(track_index, event_index)], event.data[1])) + event.data[2:])
            if (track_index, event_index) in pitches_to_shift
            else event
            for event_index, event in enumerate(track.events)
        ]
    return write_smf(midi)


def pitch_name(pitch: int) -> str:
    """将 MIDI 音高编号格式化为便于阅读的音名。"""
    number = _integer(pitch, "MIDI 音高", 0, 127)
    names = ("C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B")
    return f"{names[number % 12]}{number // 12 - 1}"
