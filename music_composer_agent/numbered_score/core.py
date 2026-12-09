"""Convert a single 4/4 melody track into Chinese numbered-score events."""

from __future__ import annotations

import math
import re
from fractions import Fraction
from itertools import pairwise
from typing import Any

BEATS_PER_BAR = 4
GRID = 8

# Durations are quarter-note beats. Each item is (beats, note name, dotted).
_DURATIONS = (
    (Fraction(4), "whole", False),
    (Fraction(3), "half", True),
    (Fraction(2), "half", False),
    (Fraction(3, 2), "quarter", True),
    (Fraction(1), "quarter", False),
    (Fraction(3, 4), "eighth", True),
    (Fraction(1, 2), "eighth", False),
    (Fraction(3, 8), "16th", True),
    (Fraction(1, 4), "16th", False),
)
_DURATION_VALUES = tuple(item[0] for item in _DURATIONS)
_TONICS = {
    "C": 0,
    "C#": 1,
    "DB": 1,
    "D": 2,
    "D#": 3,
    "EB": 3,
    "E": 4,
    "F": 5,
    "F#": 6,
    "GB": 6,
    "G": 7,
    "G#": 8,
    "AB": 8,
    "A": 9,
    "A#": 10,
    "BB": 10,
    "B": 11,
}
_MAJOR_STEPS = (0, 2, 4, 5, 7, 9, 11)


def _beat(value: Any, location: str | None, label: str) -> Fraction:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{location or '音符位置'}：{label}必须是有限的拍数")
    exact = Fraction(str(value))
    location = location or _location(exact)
    grid_ticks = round(exact * GRID)
    snapped = Fraction(grid_ticks, GRID)
    if abs(float(exact - snapped)) > 1e-6:
        raise ValueError(f"{location}：{label}不在支持的节拍网格上（1/8 拍）")
    return snapped


def _location(position: Fraction) -> str:
    bar = int(position // BEATS_PER_BAR) + 1
    beat = position % BEATS_PER_BAR + 1
    beat_text = f"{float(beat):.3f}".rstrip("0").rstrip(".")
    return f"第{bar}小节第{beat_text}拍"


def _tonic(value: str) -> tuple[str, int]:
    if not isinstance(value, str):
        raise ValueError("主音须为常见大调音名，例如 C、Bb 或 F#")  # noqa: TRY004
    match = re.fullmatch(r"\s*([A-Ga-g])([#b♯♭]?)\s*", value)
    if not match:
        raise ValueError("主音须为常见大调音名，例如 C、Bb 或 F#")
    letter, accidental = match.groups()
    root = letter.upper() + accidental.replace("♯", "#").replace("♭", "b")
    pitch_class = _TONICS.get(root.upper())
    if pitch_class is None:
        raise ValueError(f"不支持主音 {value!r}，请选择常见大调主音")
    return root, pitch_class


def _decompose(duration: Fraction, start: Fraction, *, rest: bool) -> list[tuple[Fraction, str, bool]]:
    ticks = int(duration * GRID)
    combinations: list[list[tuple[Fraction, str, bool]] | None] = [None] * (ticks + 1)
    combinations[0] = []
    for elapsed in range(1, ticks + 1):
        for value, name, dotted in _DURATIONS:
            value_ticks = int(value * GRID)
            if value_ticks > elapsed:
                continue
            previous = combinations[elapsed - value_ticks]
            if previous is None:
                continue
            candidate = [*previous, (value, name, dotted)]
            current = combinations[elapsed]
            candidate_key = (len(candidate), tuple(-int(item[0] * GRID) for item in candidate))
            current_key = (
                (len(current), tuple(-int(item[0] * GRID) for item in current))
                if current is not None
                else None
            )
            if current is None or candidate_key < current_key:
                combinations[elapsed] = candidate

    pieces = combinations[ticks]
    if pieces is None:
        kind = "休止时值" if rest else "音符时值"
        raise ValueError(
            f"{_location(start)}：{kind}无法用全、二、四、八、十六分音符及附点准确表示"
        )
    return pieces


def _spell(pitch: int, tonic_pitch_class: int, tonic_name: str) -> tuple[int, str, int]:
    tonic_anchor = 60 + tonic_pitch_class
    octave_shift = (pitch - tonic_anchor) // 12
    relative_pitch = pitch - tonic_anchor - octave_shift * 12
    choices = [
        (abs(relative_pitch - interval), degree, relative_pitch - interval)
        for degree, interval in enumerate(_MAJOR_STEPS, 1)
    ]
    if tonic_name.endswith("#"):
        preferred_alteration = 1
    elif tonic_name.endswith("b"):
        preferred_alteration = -1
    else:
        preferred_alteration = {
            1: 1,
            3: -1,
            6: 1,
            8: -1,
            10: -1,
        }.get(relative_pitch, 0)
    _, degree, alteration = min(
        choices,
        key=lambda item: (
            item[0],
            0 if item[2] == preferred_alteration else 1,
            item[1],
        ),
    )
    accidental = "#" if alteration == 1 else "b" if alteration == -1 else ""
    # The tonic defines the unmarked octave for numbered-score notation.
    return degree, accidental, 4 + octave_shift


def build_numbered_score(
    score: dict[str, Any],
    *,
    track: int = 0,
    tonic: str = "C",
    title: str | None = None,
    page_size: str = "A4",
) -> dict[str, Any]:
    """Convert one monophonic music_json track into print-ready notation data.

    Note positions and durations in the returned events use quarter-note beats.
    Gaps become explicit rests. Sustained notes are split and tied where needed.
    """
    root, tonic_pitch_class = _tonic(tonic)
    if not isinstance(score, dict):
        raise ValueError("作品数据必须是 music_json 对象")  # noqa: TRY004
    if score.get("time_signature", "4/4") != "4/4":
        raise ValueError("简谱导出目前只支持 4/4 拍")
    if isinstance(track, bool) or not isinstance(track, int):
        raise ValueError("轨道编号必须是非负整数")  # noqa: TRY004
    tracks = score.get("tracks")
    if not isinstance(tracks, list) or not 0 <= track < len(tracks):
        raise ValueError("所选轨道不存在")
    selected = tracks[track]
    if not isinstance(selected, dict):
        raise ValueError("所选轨道数据无效")  # noqa: TRY004
    if selected.get("is_drum") is True:
        raise ValueError("简谱导出不支持打击乐轨道，请选择旋律轨道")
    if page_size not in {"A3", "A4", "A5", "Letter", "Legal"}:
        raise ValueError("页面尺寸须为 A3、A4、A5、Letter 或 Legal")

    raw_notes = selected.get("notes")
    if not isinstance(raw_notes, list):
        raise ValueError("所选旋律轨道音符数据必须是列表")  # noqa: TRY004
    if not raw_notes:
        raise ValueError("所选旋律轨道没有可导出的音符")

    notes: list[dict[str, Any]] = []
    for raw in raw_notes:
        if not isinstance(raw, dict):
            raise ValueError("旋律轨道包含无效音符")  # noqa: TRY004
        start = _beat(raw.get("start"), None, "起始位置")
        if start < 0:
            raise ValueError("音符位置：起始位置不能小于零拍")
        location = _location(start)
        pitch = raw.get("pitch")
        if isinstance(pitch, bool) or not isinstance(pitch, int) or not 0 <= pitch <= 127:
            raise ValueError(f"{location}：音符音高必须是 MIDI 0–127 的整数")
        duration = _beat(raw.get("duration"), location, "音符时值")
        if duration <= 0:
            raise ValueError(f"{location}：音符时值必须大于零")
        notes.append({"start": start, "end": start + duration, "pitch": pitch})
    notes.sort(key=lambda note: (note["start"], note["end"], note["pitch"]))

    for previous, current in pairwise(notes):
        if current["start"] < previous["end"]:
            raise ValueError(f"{_location(current['start'])}：旋律音符与前一音符重叠")

    end_position = max(note["end"] for note in notes)
    declared_end = score.get("total_beats", 0)
    if isinstance(declared_end, (int, float)) and not isinstance(declared_end, bool) and math.isfinite(declared_end):
        # 总长度只确定尾部要补多少完整小节，不改变音符节拍。
        end_position = max(end_position, Fraction(str(declared_end)))
    measure_count = max(1, math.ceil(end_position / BEATS_PER_BAR))
    measure_notes: list[list[dict[str, Any]]] = [[] for _ in range(measure_count)]

    for note in notes:
        position = note["start"]
        pieces: list[dict[str, Any]] = []
        while position < note["end"]:
            measure_index = int(position // BEATS_PER_BAR)
            measure_end = Fraction((measure_index + 1) * BEATS_PER_BAR)
            segment_end = min(note["end"], measure_end)
            segment_pieces = _decompose(segment_end - position, position, rest=False)
            for duration, note_type, dotted in segment_pieces:
                degree, accidental, octave = _spell(note["pitch"], tonic_pitch_class, root)
                pieces.append({
                    "pitch": note["pitch"],
                    "start": float(position),
                    "duration": float(duration),
                    "degree": degree,
                    "accidental": accidental,
                    "octave": octave,
                    "type": note_type,
                    "dotted": dotted,
                    "tie_start": False,
                    "tie_stop": False,
                })
                position += duration
        for index, piece in enumerate(pieces):
            piece["tie_stop"] = index > 0
            piece["tie_start"] = index < len(pieces) - 1
            measure_index = int(Fraction(str(piece["start"])) // BEATS_PER_BAR)
            measure_notes[measure_index].append(piece)

    measures: list[dict[str, Any]] = []
    for measure_index, events in enumerate(measure_notes):
        measure_start = Fraction(measure_index * BEATS_PER_BAR)
        measure_end = measure_start + BEATS_PER_BAR
        intervals = [
            (max(note["start"], measure_start), min(note["end"], measure_end))
            for note in notes
            if note["start"] < measure_end and note["end"] > measure_start
        ]
        intervals.sort()
        cursor = measure_start
        rests: list[dict[str, Any]] = []
        for start, end in intervals:
            if start > cursor:
                rest_position = cursor
                for duration, note_type, dotted in _decompose(start - cursor, cursor, rest=True):
                    rests.append({
                        "pitch": None,
                        "start": float(rest_position),
                        "duration": float(duration),
                        "degree": None,
                        "accidental": "",
                        "octave": 4,
                        "type": note_type,
                        "dotted": dotted,
                        "tie_start": False,
                        "tie_stop": False,
                    })
                    rest_position += duration
            cursor = max(cursor, end)
        if cursor < measure_end:
            rest_position = cursor
            for duration, note_type, dotted in _decompose(measure_end - cursor, cursor, rest=True):
                rests.append({
                    "pitch": None,
                    "start": float(rest_position),
                    "duration": float(duration),
                    "degree": None,
                    "accidental": "",
                    "octave": 4,
                    "type": note_type,
                    "dotted": dotted,
                    "tie_start": False,
                    "tie_stop": False,
                })
                rest_position += duration
        measures.append({
            "number": measure_index + 1,
            "start": float(measure_start),
            "events": sorted([*events, *rests], key=lambda event: event["start"]),
        })

    normalized_title = title.strip() if isinstance(title, str) and title.strip() else str(score.get("title") or "未命名旋律")
    return {
        "title": normalized_title,
        "track_name": str(selected.get("name") or f"轨道 {track + 1}"),
        "tonic": root,
        "key": f"{root} 大调",
        "page_size": page_size,
        "meter": "4/4",
        "bar_beats": BEATS_PER_BAR,
        "total_beats": float(measure_count * BEATS_PER_BAR),
        "measures": measures,
    }
