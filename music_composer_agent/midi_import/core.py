"""标准 MIDI 轨道预览与可编辑作品转换。"""

from __future__ import annotations

import base64
from collections import defaultdict
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import MidiFile, pair_notes, read_smf


def _source(value: bytes | bytearray | memoryview | str | Path) -> bytes:
    if isinstance(value, (str, Path)):
        return Path(value).read_bytes()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    raise TypeError("MIDI 输入必须是文件路径或字节数据")


def _text(payload: bytes) -> str:
    return payload.decode("utf-8", errors="replace").replace("\0", "").strip()


def _tempo(midi: MidiFile) -> int:
    events = sorted(
        (event.tick, track_index, event.order, int.from_bytes(event.payload, "big"))
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51 and len(event.payload) == 3
    )
    micros = events[0][3] if events else 500_000
    if micros <= 0:
        return 120
    return min(220, max(40, round(60_000_000 / micros)))


def _meter(midi: MidiFile) -> str:
    events = sorted(
        (event.tick, track_index, event.order, event.payload)
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x58 and len(event.payload) >= 2
    )
    if not events or events[0][3][0] == 0:
        return "4/4"
    numerator, exponent = events[0][3][:2]
    return f"{numerator}/{2**exponent}"


def _track_name(track: Any) -> str:
    for event in sorted(track.events, key=lambda item: (item.tick, item.order)):
        if event.kind == "meta" and event.meta_type == 0x03:
            name = _text(event.payload)
            if name:
                return name
    return ""


def _programs(track: Any) -> dict[int, list[tuple[int, int, int]]]:
    result: dict[int, list[tuple[int, int, int]]] = defaultdict(list)
    for event in sorted(track.events, key=lambda item: (item.tick, item.order)):
        if event.kind == "midi" and event.status & 0xF0 == 0xC0 and event.data:
            result[event.status & 0x0F].append((event.tick, event.order, event.data[0]))
    return result


def _program_at(changes: list[tuple[int, int, int]], tick: int) -> int:
    return next((program for at, _order, program in reversed(changes) if at <= tick), 0)


def _voice(program: int, channel: int) -> tuple[str, str, bool]:
    if channel == 9:
        return "drums", "standard_drum_kit", True
    if 32 <= program <= 39:
        return "bass", "bass", False
    if 40 <= program <= 51:
        return "strings", "strings", False
    if 4 <= program <= 7:
        return "melody", "electric", False
    return "melody", "piano", False


def _pitch_name(pitch: int) -> str:
    return ("C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B")[pitch % 12] + str(pitch // 12 - 1)


def _inspect(midi: MidiFile) -> dict[str, Any]:
    tempo = _tempo(midi)
    notes, _findings = pair_notes(midi)
    grouped: dict[tuple[int, int], list[Any]] = defaultdict(list)
    for note in notes:
        if note.end > note.start:
            grouped[(note.track, note.channel)].append(note)

    descriptors = []
    for (source_track, channel), channel_notes in sorted(grouped.items()):
        track = midi.tracks[source_track]
        first_tick = min(note.start for note in channel_notes)
        program = _program_at(_programs(track).get(channel, []), first_tick)
        name = _track_name(track) or f"轨道 {source_track + 1}"
        channels = {note.channel for note in notes if note.track == source_track}
        if len(channels) > 1:
            name += f" · 通道 {channel + 1}"
        pitches = [note.pitch for note in channel_notes]
        start = min(note.start for note in channel_notes)
        end = max(note.end for note in channel_notes)
        role, instrument, is_drum = _voice(program, channel)
        descriptors.append({
            "id": f"{source_track}:{channel}",
            "track_index": source_track,
            "channel": channel,
            "name": name,
            "role": role,
            "instrument": instrument,
            "program": program,
            "is_drum": is_drum,
            "note_count": len(channel_notes),
            "min_pitch": min(pitches),
            "max_pitch": max(pitches),
            "pitch_range": f"{_pitch_name(min(pitches))}–{_pitch_name(max(pitches))}",
            "start_beat": start / midi.division,
            "end_beat": end / midi.division,
        })
    return {
        "format": midi.format,
        "division": midi.division,
        "tempo_bpm": tempo,
        "time_signature": _meter(midi),
        "tracks": descriptors,
    }


def inspect_midi(source: bytes | bytearray | memoryview | str | Path) -> dict[str, Any]:
    """读取可播放轨道的名称、音符范围、数量及 MIDI 基础速度信息。"""
    return _inspect(read_smf(_source(source)))


def _track_chunks(data: bytes, midi: MidiFile) -> list[str]:
    # The validated codec has already checked chunk boundaries. Retain source
    # chunks verbatim because the editor uses them when saving imported works.
    pos = 8 + int.from_bytes(data[4:8], "big")
    chunks: list[str] = []
    for _ in midi.tracks:
        length = int.from_bytes(data[pos + 4:pos + 8], "big")
        chunk = data[pos:pos + 8 + length]
        chunks.append(base64.b64encode(chunk).decode("ascii"))
        pos += 8 + length
    return chunks


def import_midi_track(
    source: bytes | bytearray | memoryview | str | Path,
    track_index: int,
    channel: int | None = None,
    title: str | None = None,
) -> dict[str, Any]:
    """将选择的 SMF 轨道（及可选 MIDI 通道）转为编辑器 Score 数据。"""
    data = _source(source)
    midi = read_smf(data)
    inspected = _inspect(midi)
    choices = [item for item in inspected["tracks"] if item["track_index"] == track_index
               and (channel is None or item["channel"] == channel)]
    if not choices:
        raise ValueError("所选 MIDI 轨道中没有可导入的音符")
    if channel is None and len(choices) > 1:
        raise ValueError("所选轨道包含多个通道，请指定要导入的通道")
    selected = choices[0]
    notes, _findings = pair_notes(midi)
    channel_notes = [note for note in notes if note.track == track_index
                     and note.channel == selected["channel"] and note.end > note.start]
    role, instrument, is_drum = _voice(selected["program"], selected["channel"])
    imported_notes = [
        {"pitch": note.pitch, "start": note.start / midi.division,
         "duration": (note.end - note.start) / midi.division, "velocity": note.velocity}
        for note in sorted(channel_notes, key=lambda item: (item.start, item.pitch, item.start_order))
    ]
    end_beat = max((note["start"] + note["duration"] for note in imported_notes), default=0)
    tempo = inspected["tempo_bpm"]
    meter = inspected["time_signature"]
    numerator, denominator = (int(part) for part in meter.split("/"))
    beats_per_bar = numerator * 4 / denominator
    total_beats = max(1, end_beat, 5 * tempo / 60)
    total_beats = (int((total_beats + beats_per_bar - 1e-9) // beats_per_bar) +
                   (1 if total_beats % beats_per_bar > 1e-9 else 0)) * beats_per_bar
    base_title = title or selected["name"]
    if base_title.lower().endswith((".mid", ".midi")):
        base_title = base_title.rsplit(".", 1)[0]
    return {
        "version": "1.0",
        "title": base_title or "导入的旋律",
        "description": "从 MIDI 文件导入的作品",
        "tempo_bpm": tempo,
        "duration_seconds": total_beats * 60 / tempo,
        "key": "C major",
        "time_signature": meter,
        "ticks_per_beat": 480,
        "total_beats": total_beats,
        "style": "导入的 MIDI",
        "mood": ["original"],
        "chord_progression": ["N.C."],
        "tracks": [{
            "name": selected["name"], "role": role, "instrument": instrument,
            "channel": selected["channel"], "program": selected["program"],
            "is_drum": is_drum, "notes": imported_notes,
        }],
        "midi_source": {
            "format": midi.format, "division": midi.division,
            "track_chunks": _track_chunks(data, midi),
            "score_track_sources": [track_index],
            "score_track_channels": [selected["channel"]],
        },
    }
