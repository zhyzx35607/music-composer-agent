"""本地、确定性的按小节钢琴和弦伴奏生成。"""

from __future__ import annotations

import copy
import math
import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from music_composer_agent.melody_variations.core import (
    MidiEvent,
    MidiFile,
    MidiTrack,
    read_midi,
    write_midi,
)

Style = Literal["block", "broken"]
MAX_BARS = 128
MAX_BEATS = 672
_PITCH_CLASSES = {
    "C": 0, "B#": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
    "E": 4, "FB": 4, "E#": 5, "F": 5, "F#": 6, "GB": 6, "G": 7,
    "G#": 8, "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11, "CB": 11,
}
_CHORD = re.compile(r"^([A-Ga-g])([#b]?)(maj7|major7|M7|min7|minor7|m7|7|m|min|minor)?$", re.IGNORECASE)
_KEY = re.compile(r"^\s*([A-Ga-g])([#b]?)(?:\s*(major|minor|大调|小调|m))?\s*$", re.IGNORECASE)
_SHARPS = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")
_FLATS = ("C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B")


@dataclass(frozen=True)
class Chord:
    symbol: str
    root: int | None
    intervals: tuple[int, ...] = ()


@dataclass(frozen=True)
class Note:
    pitch: int
    start: float
    duration: float
    velocity: int


def parse_chord(symbol: str) -> Chord:
    """解析大三、小三、属七及大小小七和弦；空和弦或 N.C. 表示休止。"""
    token = symbol.strip()
    if token.upper() in {"", "-", "NC", "N.C.", "REST", "R"}:
        return Chord("N.C.", None)
    match = _CHORD.fullmatch(token)
    if not match:
        raise ValueError(f"无法识别和弦 {symbol!r}；请使用 C、Am、G7 或 N.C.")
    letter, accidental, quality = match.groups()
    root = _PITCH_CLASSES[(letter + accidental).upper()]
    suffix = (quality or "").lower()
    intervals = {
        "m": (0, 3, 7), "min": (0, 3, 7), "minor": (0, 3, 7),
        "m7": (0, 3, 7, 10), "min7": (0, 3, 7, 10), "minor7": (0, 3, 7, 10),
        "7": (0, 4, 7, 10), "maj7": (0, 4, 7, 11), "major7": (0, 4, 7, 11),
    }.get(suffix, (0, 4, 7))
    if quality == "M7":
        intervals = (0, 4, 7, 11)
    return Chord(token, root, intervals)


def parse_progression(chords: str | Iterable[str]) -> tuple[Chord, ...]:
    """解析每小节一个和弦的序列，字符串可用空格或竖线分隔。"""
    tokens = re.split(r"[\s|,;]+", chords.strip()) if isinstance(chords, str) else list(chords)
    parsed = tuple(parse_chord(str(token)) for token in tokens if str(token).strip())
    if not parsed:
        raise ValueError("至少填写一个和弦或 N.C.")
    if len(parsed) > MAX_BARS:
        raise ValueError(f"和弦进行最多支持 {MAX_BARS} 小节")
    return parsed


def _beats_per_bar(meter: str) -> float:
    match = re.fullmatch(r"(\d{1,2})/(1|2|4|8|16)", meter.strip())
    if not match:
        raise ValueError("拍号格式应为 4/4 或 6/8")
    numerator, denominator = map(int, match.groups())
    if not 1 <= numerator <= 16:
        raise ValueError("每小节拍数必须在 1 到 16 之间")
    return numerator * 4 / denominator


def default_progression(key: str, bars: int) -> tuple[str, ...]:
    """按大调 I–V–vi–IV 或小调 i–VI–iv–V7 生成默认进行。"""
    if isinstance(bars, bool) or not isinstance(bars, int) or not 1 <= bars <= MAX_BARS:
        raise ValueError(f"小节数必须在 1 到 {MAX_BARS} 之间")
    match = _KEY.fullmatch(key)
    if not match:
        raise ValueError("调性格式应为 C major、A minor 或 F# major 等常见调性")
    letter, accidental, mode = match.groups()
    root = (letter + accidental).upper()
    tonic = _PITCH_CLASSES[root]
    minor = (mode or "major").lower() in {"minor", "小调", "m"}
    offsets, qualities = ((0, 8, 5, 7), ("m", "", "m", "7")) if minor else ((0, 7, 9, 5), ("", "", "m", ""))
    use_flats = accidental.lower() == "b"
    use_flats = use_flats or (not accidental and minor and letter.upper() in {"C", "D", "F", "G"})
    use_flats = use_flats or (not accidental and not minor and letter.upper() == "F")
    roots = _FLATS if use_flats else _SHARPS
    return tuple(f"{roots[(tonic + offsets[index % 4]) % 12]}{qualities[index % 4]}" for index in range(bars))


def generate_notes(
    chords: str | Iterable[str],
    *,
    style: Style = "block",
    meter: str = "4/4",
    octave: int = 4,
) -> tuple[Note, ...]:
    """生成每小节一和弦的钢琴音符，音区以中央 C 的八度编号选择。"""
    if style not in ("block", "broken"):
        raise ValueError("伴奏型必须为 block（柱式）或 broken（分解）")
    if isinstance(octave, bool) or not isinstance(octave, int) or not 2 <= octave <= 5:
        raise ValueError("音区八度必须在 C2 到 C5 之间")
    bar_beats = _beats_per_bar(meter)
    progression = parse_progression(chords)
    total_beats = len(progression) * bar_beats
    if total_beats > MAX_BEATS:
        raise ValueError(f"作品超过 {MAX_BEATS} 拍的支持上限")
    base = (octave + 1) * 12
    notes: list[Note] = []
    for bar, chord in enumerate(progression):
        if chord.root is None:
            continue
        tones = tuple(base + chord.root + interval for interval in chord.intervals)
        start = bar * bar_beats
        if style == "block":
            notes.extend(Note(pitch, start, max(0.12, bar_beats - 0.08), 78) for pitch in tones)
        else:
            events = max(1, round(bar_beats * 2))
            step = bar_beats / events
            pattern = (0, 1, 2, 3, 2, 1, 2, 1) if len(tones) >= 4 else (0, 1, 2, 1, 2, 1, 0, 1)
            notes.extend(Note(tones[pattern[index % len(pattern)] % len(tones)], start + index * step,
                              max(0.12, step * 0.82), 80 if index % 4 == 0 else 67)
                         for index in range(events))
    if any(note.pitch < 0 or note.pitch > 127 for note in notes):
        raise ValueError("所选音区超出 MIDI 音高范围")
    return tuple(notes)


def _vlq(value: int) -> bytes:
    encoded = [value & 0x7F]
    value >>= 7
    while value:
        encoded.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(encoded)


def _meta(meta_type: int, payload: bytes) -> bytes:
    return b"\xff" + bytes((meta_type,)) + _vlq(len(payload)) + payload


def add_chord_track(
    source: MidiFile,
    chords: str | Iterable[str],
    *,
    style: Style = "block",
    meter: str = "4/4",
    octave: int = 4,
    name: str = "钢琴和弦伴奏",
) -> MidiFile:
    """返回保留所有原轨、末尾添加钢琴和弦轨的多轨 MIDI。"""
    if not name.strip() or len(name.encode("utf-8")) > 127:
        raise ValueError("MIDI 轨道名称必须为 1 到 127 字节")
    progression = parse_progression(chords)
    symbols = tuple(chord.symbol for chord in progression)
    notes = generate_notes(symbols, style=style, meter=meter, octave=octave)
    used_channels = {
        event.status & 0x0F for track in source.tracks for event in track.events
        if event.status is not None and event.status & 0xF0 in (0x80, 0x90, 0xB0, 0xC0, 0xE0)
    }
    channel = next((value for value in range(16) if value != 9 and value not in used_channels), None)
    if channel is None:
        raise ValueError("所有旋律 MIDI 通道均已占用，无法分配伴奏通道")

    events = [
        MidiEvent(0, 0, None, b"", _meta(0x03, name.encode("utf-8"))),
        MidiEvent(0, 1, 0xC0 | channel, bytes((0,))),
    ]
    order = 2
    for note in notes:
        start = round(note.start * source.ticks_per_beat)
        end = max(start + 1, round((note.start + note.duration) * source.ticks_per_beat))
        events.append(MidiEvent(start, order + 1, 0x90 | channel, bytes((note.pitch, note.velocity))))
        events.append(MidiEvent(end, order, 0x80 | channel, bytes((note.pitch, 0))))
        order += 2
    source_end = max((event.tick for track in source.tracks for event in track.events), default=0)
    track_end = max(source_end, math.ceil(len(progression) * _beats_per_bar(meter) * source.ticks_per_beat))
    events.append(MidiEvent(track_end, order + 1_000_000, None, b"", _meta(0x2F, b"")))
    result = copy.deepcopy(source)
    result.format = 1
    result.tracks.append(MidiTrack(events, name=name))
    return result


def compose_midi(
    melody_path: str | Path,
    output_path: str | Path,
    chords: str | Iterable[str] | None = None,
    *,
    key: str = "C major",
    style: Style = "block",
    meter: str = "4/4",
    octave: int = 4,
) -> Path:
    """载入现有 MIDI，保留原轨并写入独立和弦轨。"""
    input_path = Path(melody_path)
    destination = Path(output_path)
    if input_path.resolve() == destination.resolve():
        raise ValueError("输出路径不能覆盖输入 MIDI 文件")
    source = read_midi(input_path)
    bar_beats = _beats_per_bar(meter)
    last_beat = max(note.end for track in source.tracks for note in track.notes) / source.ticks_per_beat
    bars = max(1, math.ceil(last_beat / bar_beats))
    progression = default_progression(key, bars) if chords is None else chords
    result = add_chord_track(source, progression, style=style, meter=meter, octave=octave)
    return write_midi(result, destination)
