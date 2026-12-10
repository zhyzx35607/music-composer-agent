"""根据作品调性和旋律片段生成可试听的和弦进行候选。"""

from __future__ import annotations

import math
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from music_composer_agent.chord_accompaniment.core import MAX_BARS as MAX_CHORD_BARS
from music_composer_agent.chord_accompaniment.core import MAX_BEATS, add_chord_track
from music_composer_agent.melody_variations.core import MidiFile

MAX_BARS = MAX_CHORD_BARS

_SHARP_NAMES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
_FLAT_NAMES = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")
_PITCH_CLASSES = {
    "C": 0, "B#": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
    "E": 4, "FB": 4, "E#": 5, "F": 5, "F#": 6, "GB": 6, "G": 7,
    "G#": 8, "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11, "CB": 11,
}
_MAJOR_PATTERNS = (
    ("流行大调", (1, 5, 6, 4)),
    ("经典大调", (1, 6, 4, 5)),
    ("明亮收束", (1, 4, 5, 1)),
    ("副歌推进", (6, 4, 1, 5)),
)
_MINOR_PATTERNS = (
    ("流行小调", (1, 6, 3, 7)),
    ("小调收束", (1, 4, 5, 1)),
    ("开阔小调", (6, 3, 7, 1)),
    ("戏剧推进", (1, 7, 6, 5)),
)
_SINGLE_BAR_MAJOR = (("主和弦", (1,)), ("关系小调", (6,)), ("下属和弦", (4,)), ("属和弦", (5,)))
_SINGLE_BAR_MINOR = (("主和弦", (1,)), ("关系大调", (3,)), ("下属和弦", (4,)), ("属和弦", (5,)))


@dataclass(frozen=True)
class MelodyNote:
    """一条以拍为单位的旋律音符；可直接从编辑器音符映射构造。"""

    pitch: int
    start: float
    duration: float


@dataclass(frozen=True)
class ChordSuggestion:
    """一组与所选小节对齐的和弦候选。"""

    name: str
    roman_numerals: tuple[str, ...]
    chords: tuple[str, ...]
    fit: float


def _key_info(key: str) -> tuple[int, bool, bool]:
    label = key.strip().replace("♯", "#").replace("♭", "b")
    match = re.fullmatch(r"([A-Ga-g])([#b]?)(?:\s*(major|minor|maj|min|m|大调|小调))?", label, re.IGNORECASE)
    if not match:
        raise ValueError("调性请使用 C、Bb major、A minor 等格式")
    letter, accidental, quality = match.groups()
    tonic = _PITCH_CLASSES.get((letter + accidental).upper())
    if tonic is None:
        raise ValueError(f"无法识别调性 {key!r}")
    lowered = (quality or "major").lower()
    minor = lowered in {"minor", "min", "m", "小调"}
    # Prefer conventional spellings for common flat keys.
    flats = accidental == "b" or (minor and tonic in {0, 2, 5, 7, 10}) or (not minor and tonic == 5)
    return tonic, minor, flats


def _meter_beats(meter: str) -> float:
    # Keep the accepted meters in sync with the accompaniment writer so every
    # suggestion can also be saved as a MIDI track.
    match = re.fullmatch(r"(\d{1,2})/(1|2|4|8|16)", meter.strip())
    if not match:
        raise ValueError("拍号格式应为 4/4 或 6/8")
    numerator, denominator = map(int, match.groups())
    if numerator < 1 or numerator > 16:
        raise ValueError("每小节拍数必须在 1 到 16 之间")
    return numerator * 4 / denominator


def _note_value(note: object, name: str) -> float:
    if isinstance(note, Mapping):
        value = note.get(name)
    else:
        value = getattr(note, name, None)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"旋律音符的 {name} 必须是有限数字")
    return float(value)


def _scale(tonic: int, minor: bool) -> tuple[int, ...]:
    intervals = (0, 2, 3, 5, 7, 8, 10) if minor else (0, 2, 4, 5, 7, 9, 11)
    return tuple((tonic + interval) % 12 for interval in intervals)


def _symbol(root: int, degree: int, minor_key: bool, names: tuple[str, ...]) -> tuple[str, tuple[int, ...]]:
    if minor_key:
        qualities = {1: ("m", (0, 3, 7)), 2: ("dim", (0, 3, 6)), 3: ("", (0, 4, 7)),
                     4: ("m", (0, 3, 7)), 5: ("7", (0, 4, 7, 10)), 6: ("", (0, 4, 7)),
                     7: ("", (0, 4, 7))}
    else:
        qualities = {1: ("", (0, 4, 7)), 2: ("m", (0, 3, 7)), 3: ("m", (0, 3, 7)),
                     4: ("", (0, 4, 7)), 5: ("7", (0, 4, 7, 10)), 6: ("m", (0, 3, 7)),
                     7: ("dim", (0, 3, 6))}
    suffix, intervals = qualities[degree]
    return names[root] + suffix, intervals


def suggest_progressions(
    key: str,
    melody_notes: Iterable[object],
    *,
    start_bar: int,
    end_bar: int,
    meter: str = "4/4",
    limit: int = 4,
) -> tuple[ChordSuggestion, ...]:
    """按调性和旋律音符为闭区间小节生成排序后的和弦建议。

    ``start_bar`` / ``end_bar`` 从 1 开始；音符 ``start`` 与 ``duration`` 均以拍为单位。
    音符也可使用编辑器常见的 ``{"pitch": ..., "start": ..., "duration": ...}`` 映射。
    """
    if isinstance(start_bar, bool) or isinstance(end_bar, bool) or not isinstance(start_bar, int) or not isinstance(end_bar, int):
        raise TypeError("所选小节必须是整数")
    if not 1 <= start_bar <= end_bar <= MAX_BARS:
        raise ValueError(f"所选小节范围必须在 1 到 {MAX_BARS} 之间")
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 8:
        raise ValueError("候选数量必须在 1 到 8 之间")
    beats_per_bar = _meter_beats(meter)
    if end_bar * beats_per_bar > MAX_BEATS:
        raise ValueError(f"所选小节超出 {MAX_BEATS} 拍的支持上限")
    if end_bar - start_bar + 1 > 128:
        raise ValueError("一次最多生成 128 个小节的和弦建议")
    tonic, minor, flats = _key_info(key)
    scale = _scale(tonic, minor)
    names = _FLAT_NAMES if flats else _SHARP_NAMES
    count = end_bar - start_bar + 1
    selected_start = (start_bar - 1) * beats_per_bar
    selected_end = end_bar * beats_per_bar

    # Duration-weighted pitch-class evidence for each selected measure.
    evidence: list[defaultdict[int, float]] = [defaultdict(float) for _ in range(count)]
    for note in melody_notes:
        pitch = _note_value(note, "pitch")
        start = _note_value(note, "start")
        duration = _note_value(note, "duration")
        if pitch != int(pitch) or not 0 <= pitch <= 127 or start < 0 or duration <= 0:
            raise ValueError("旋律音符超出有效的 MIDI 音高或拍位范围")
        finish = start + duration
        if finish <= selected_start or start >= selected_end:
            continue
        first = max(0, int((max(start, selected_start) - selected_start) // beats_per_bar))
        last = min(count - 1, int((min(finish, selected_end) - selected_start - 1e-9) // beats_per_bar))
        for offset in range(first, last + 1):
            left = selected_start + offset * beats_per_bar
            overlap = max(0.0, min(finish, left + beats_per_bar) - max(start, left))
            if overlap:
                beat_position = max(start, left) - left
                weight = overlap * (1.35 if beat_position < 0.25 else 1.0)
                evidence[offset][int(pitch) % 12] += weight

    patterns = (_SINGLE_BAR_MINOR if minor else _SINGLE_BAR_MAJOR) if count == 1 else (
        _MINOR_PATTERNS if minor else _MAJOR_PATTERNS
    )
    suggestions: list[tuple[float, ChordSuggestion]] = []
    seen: set[tuple[str, ...]] = set()
    for name, template in patterns:
        degrees = tuple(template[index % len(template)] for index in range(count))
        chords_and_intervals = tuple(_symbol(scale[degree - 1], degree, minor, names) for degree in degrees)
        chords = tuple(item[0] for item in chords_and_intervals)
        if chords in seen:
            continue
        seen.add(chords)
        total_fit = 0.0
        fitted_bars = 0
        for index, (_, intervals) in enumerate(chords_and_intervals):
            melody = evidence[index]
            total = sum(melody.values())
            if total == 0:
                continue
            # Derive chord tones from its scale degree, avoiding a second symbol parser.
            root = scale[degrees[index] - 1]
            tones = {(root + interval) % 12 for interval in intervals}
            fit = sum(weight for pitch, weight in melody.items() if pitch in tones) / total
            total_fit += fit
            fitted_bars += 1
        fit = total_fit / fitted_bars if fitted_bars else 0.0
        score = fit
        # Prefer a tonic or dominant cadence when melody fit is otherwise equal.
        last_degree = degrees[-1]
        if last_degree == 1:
            score += 0.055
        elif last_degree == 5:
            score += 0.025
        # Stable, useful ordering even when the selection has no melody notes.
        roman_map = {1: "i", 2: "ii°", 3: "III", 4: "iv", 5: "V7", 6: "VI", 7: "VII"} if minor else {
            1: "I", 2: "ii", 3: "iii", 4: "IV", 5: "V7", 6: "vi", 7: "vii°",
        }
        romans = tuple(roman_map[degree] for degree in degrees)
        suggestions.append((score, ChordSuggestion(name, romans, chords, round(fit, 3))))

    suggestions.sort(key=lambda item: item[0], reverse=True)
    return tuple(item for _, item in suggestions[:limit])


def suggest_for_midi(
    source: MidiFile,
    key: str,
    *,
    start_bar: int,
    end_bar: int,
    meter: str = "4/4",
    track_index: int | None = None,
) -> tuple[ChordSuggestion, ...]:
    """从既有 MIDI 读取旋律轨，并为选中小节生成候选。"""
    index = source.melody_track_index if track_index is None else track_index
    if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(source.tracks):
        raise ValueError("请选择有效的旋律轨道")
    notes = tuple(MelodyNote(note.pitch, note.start / source.ticks_per_beat,
                             (note.end - note.start) / source.ticks_per_beat)
                  for note in source.tracks[index].notes if note.channel != 9)
    if not notes:
        raise ValueError("所选轨道不含可分析的旋律音符")
    return suggest_progressions(key, notes, start_bar=start_bar, end_bar=end_bar, meter=meter)


def add_suggestion_track(
    source: MidiFile,
    suggestion: ChordSuggestion,
    *,
    start_bar: int,
    meter: str = "4/4",
    style: str = "block",
    octave: int = 3,
) -> MidiFile:
    """保留所有源轨，添加从所选小节开始的独立钢琴伴奏轨。"""
    if isinstance(start_bar, bool) or not isinstance(start_bar, int) or not 1 <= start_bar <= MAX_BARS:
        raise ValueError(f"开始小节必须在 1 到 {MAX_BARS} 之间")
    if start_bar + len(suggestion.chords) - 1 > MAX_BARS:
        raise ValueError("和弦建议超出支持的小节范围")
    result = add_chord_track(source, suggestion.chords, meter=meter, style=style, octave=octave,
                             name=f"和弦建议 · {suggestion.name}")
    offset = round((start_bar - 1) * _meter_beats(meter) * source.ticks_per_beat)
    for event in result.tracks[-1].events:
        if (event.status is not None and event.status & 0xF0 in (0x80, 0x90)) or event.raw.startswith(b"\xff\x2f"):
            event.tick += offset
    return result
