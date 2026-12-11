"""作品 JSON 音符的移调与音域分析。"""

from __future__ import annotations

from collections.abc import Mapping
from copy import deepcopy
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class TrackRange:
    """一条音轨的 MIDI 音域；没有音符时最低音和最高音均为 ``None``。"""

    track_index: int
    name: str
    lowest_pitch: int | None
    highest_pitch: int | None
    note_count: int

    @property
    def lowest_name(self) -> str | None:
        return pitch_name(self.lowest_pitch) if self.lowest_pitch is not None else None

    @property
    def highest_name(self) -> str | None:
        return pitch_name(self.highest_pitch) if self.highest_pitch is not None else None


@dataclass(frozen=True)
class NoteOverflow:
    """移调后超出 MIDI 音高范围的音符位置。索引从 0 开始。"""

    track_index: int
    track_name: str
    note_index: int
    original_pitch: int
    transposed_pitch: int


class MidiPitchOverflowError(ValueError):
    """移调会产生 MIDI 0–127 范围之外的音符。"""

    def __init__(self, semitones: int, notes: tuple[NoteOverflow, ...]):
        self.semitones = semitones
        self.notes = notes
        details = "；".join(
            f"音轨“{note.track_name}”第 {note.note_index + 1} 个音符 "
            f"({pitch_name(note.original_pitch)} → {note.transposed_pitch})"
            for note in notes
        )
        super().__init__(
            f"移调 {semitones:+d} 半音会使以下音符超出 MIDI 音高范围 0–127：{details}。请调整移调值。"
        )


def _integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"{label}必须是 {minimum} 到 {maximum} 之间的整数")
    return value


def pitch_name(pitch: int) -> str:
    """将 MIDI 音高编号格式化为音名。"""
    number = _integer(pitch, "MIDI 音高", 0, 127)
    names = ("C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B")
    return f"{names[number % 12]}{number // 12 - 1}"


def _tracks(score: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    tracks = score.get("tracks")
    if not isinstance(tracks, list) or not tracks:
        raise ValueError("作品必须包含至少一条音轨")
    if any(not isinstance(track, Mapping) for track in tracks):
        raise TypeError("作品中的每条音轨都必须是对象")
    return tracks


def _is_drum(track: Mapping[str, Any]) -> bool:
    return track.get("is_drum") is True or track.get("channel") == 9


def _notes(track: Mapping[str, Any], track_index: int) -> list[Mapping[str, Any]]:
    notes = track.get("notes")
    if not isinstance(notes, list):
        raise TypeError(f"第 {track_index + 1} 条音轨的音符列表格式无效")
    result: list[Mapping[str, Any]] = []
    for note_index, note in enumerate(notes):
        if not isinstance(note, Mapping):
            raise TypeError(f"第 {track_index + 1} 条音轨的第 {note_index + 1} 个音符必须是对象")
        _integer(note.get("pitch"), f"第 {track_index + 1} 条音轨的第 {note_index + 1} 个音符音高", 0, 127)
        result.append(note)
    return result


def analyze_ranges(score: Mapping[str, Any]) -> tuple[TrackRange, ...]:
    """返回所有非鼓轨的音域；不会修改作品。"""
    ranges = []
    for index, track in enumerate(_tracks(score)):
        if _is_drum(track):
            continue
        notes = _notes(track, index)
        pitches = [note["pitch"] for note in notes]
        ranges.append(TrackRange(
            track_index=index,
            name=str(track.get("name") or f"音轨 {index + 1}"),
            lowest_pitch=min(pitches) if pitches else None,
            highest_pitch=max(pitches) if pitches else None,
            note_count=len(pitches),
        ))
    return tuple(ranges)


def transpose_score(
    score: Mapping[str, Any], semitones: int, track_index: int | None = None,
) -> dict[str, Any]:
    """返回移调后的作品副本。

    ``track_index=None`` 时移调所有非鼓轨；指定轨道时只移调该轨。
    节奏、力度、轨道名称及其他作品字段均保留。任何音符越界时在
    返回结果前整体失败，并在异常中列出每个受影响音符。
    """
    offset = _integer(semitones, "移调半音数", -127, 127)
    tracks = _tracks(score)
    if track_index is not None:
        index = _integer(track_index, "轨道编号", 0, len(tracks) - 1)
        if _is_drum(tracks[index]):
            raise ValueError("鼓轨保持不变，不能选择鼓轨移调")
        selected = {index}
    else:
        selected = {index for index, track in enumerate(tracks) if not _is_drum(track)}

    overflow = []
    for index in sorted(selected):
        track = tracks[index]
        name = str(track.get("name") or f"音轨 {index + 1}")
        for note_index, note in enumerate(_notes(track, index)):
            shifted = note["pitch"] + offset
            if not 0 <= shifted <= 127:
                overflow.append(NoteOverflow(index, name, note_index, note["pitch"], shifted))
    if overflow:
        raise MidiPitchOverflowError(offset, tuple(overflow))

    if not selected or not any(_notes(tracks[index], index) for index in selected):
        raise ValueError("没有可移调的有音高轨道音符")

    result = deepcopy(dict(score))
    result_tracks = result["tracks"]
    for index in sorted(selected):
        result_tracks[index]["notes"] = [
            {**note, "pitch": note["pitch"] + offset}
            for note in result_tracks[index]["notes"]
        ]
    return result
