"""Export a generated music score as an editable Standard MIDI File.

The exporter intentionally consumes the same score shape used by the music
generator and workstation.  Timing stays in beats in the input and is encoded
as integer ticks only at the SMF boundary, using the score's PPQN value.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from math import isfinite
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    read_smf,
    write_smf,
)

DEFAULT_TICKS_PER_BEAT = 480
DEFAULT_TEMPO_BPM = 120
MAX_MIDI_MPQN = 0xFFFFFF


def _number(value: Any, label: str, *, minimum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(float(value)):
        raise ValueError(f"{label} 必须是有限数字")
    result = float(value)
    if minimum is not None and result < minimum:
        raise ValueError(f"{label} 必须大于或等于 {minimum:g}")
    return result


def _tempo_ratio(value: Any) -> float:
    """Validate a playback-speed multiplier used to scale MIDI tempo."""

    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError("tempo_ratio 必须是大于 0 的有限数字")
    ratio = float(value)
    if not isfinite(ratio) or ratio <= 0:
        raise ValueError("tempo_ratio 必须是大于 0 的有限数字")
    return ratio


def _scaled_mpqn(microseconds_per_beat: int, tempo_ratio: float) -> int:
    """Scale an MPQN value while keeping it representable in a MIDI tempo event."""

    scaled_value = microseconds_per_beat / tempo_ratio
    if not isfinite(scaled_value):
        raise ValueError("tempo_ratio 缩放后的 MIDI 速度超出支持范围")
    scaled = round(scaled_value)
    if not 1 <= scaled <= MAX_MIDI_MPQN:
        raise ValueError("tempo_ratio 缩放后的 MIDI 速度超出支持范围")
    return scaled


def _integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"{label} 必须是 {minimum}–{maximum} 的整数")
    return value


def _ticks(beats: float, ticks_per_beat: int) -> int:
    # round() uses bankers rounding, which keeps repeated exports deterministic
    # for values exactly halfway between two ticks.
    return round(beats * ticks_per_beat)


def _time_signature(value: Any) -> tuple[int, int]:
    if not isinstance(value, str) or "/" not in value:
        raise ValueError("time_signature 必须形如 4/4")
    numerator_text, denominator_text = value.split("/", 1)
    try:
        numerator = int(numerator_text)
        denominator = int(denominator_text)
    except ValueError as exc:
        raise ValueError("time_signature 必须形如 4/4") from exc
    if not 1 <= numerator <= 255 or denominator <= 0:
        raise ValueError("time_signature 的拍号无效")
    exponent = 0
    while (1 << exponent) < denominator and exponent < 8:
        exponent += 1
    if 1 << exponent != denominator:
        raise ValueError("time_signature 的分母必须是 2 的幂")
    return numerator, exponent


def _text_event(meta_type: int, value: Any) -> Event:
    payload = str(value).encode("utf-8")
    return Event(0, "meta", meta_type=meta_type, payload=payload)


def _positive_notes(track: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    raw_notes = track.get("notes", ())
    if raw_notes is None:
        return []
    if isinstance(raw_notes, (str, bytes, bytearray)) or not isinstance(raw_notes, Sequence):
        raise TypeError("轨道 notes 必须是数组")
    notes: list[Mapping[str, Any]] = []
    for index, raw_note in enumerate(raw_notes):
        if not isinstance(raw_note, Mapping):
            raise TypeError(f"音符 {index} 必须是对象")
        _number(raw_note.get("start"), f"音符 {index} 的 start", minimum=0)
        duration = _number(raw_note.get("duration"), f"音符 {index} 的 duration", minimum=0)
        if duration <= 0:
            continue
        # Validate here so a malformed note cannot produce a partially valid
        # MIDI file.  The original note mapping is retained for metadata-free
        # conversion below.
        _integer(raw_note.get("pitch"), f"音符 {index} 的 pitch", 0, 127)
        _integer(raw_note.get("velocity"), f"音符 {index} 的 velocity", 1, 127)
        notes.append(raw_note)
    return notes


def _note_track(
    track: Mapping[str, Any],
    notes: Sequence[Mapping[str, Any]],
    ticks_per_beat: int,
    total_ticks: int,
) -> Track:
    channel = _integer(track.get("channel", 0), "轨道 channel", 0, 15)
    program = _integer(track.get("program", 0), "轨道 program", 0, 127)
    events: list[Event] = [
        _text_event(0x03, track.get("name", "")),
        Event(0, "midi", status=0xC0 | channel, data=bytes((program,)), order=1),
    ]
    scheduled: list[tuple[int, int, int, Event]] = []
    for note_index, note in enumerate(notes):
        start = _ticks(_number(note["start"], "音符 start", minimum=0), ticks_per_beat)
        end = _ticks(
            _number(note["start"], "音符 start", minimum=0)
            + _number(note["duration"], "音符 duration", minimum=0),
            ticks_per_beat,
        )
        # A positive beat duration can round to zero at an unusually small
        # value.  Keep the note representable in the integer MIDI timeline.
        end = max(start + 1, end)
        pitch = int(note["pitch"])
        velocity = int(note["velocity"])
        scheduled.append((start, 1, note_index, Event(
            start, "midi", status=0x90 | channel,
            data=bytes((pitch, velocity)), order=0,
        )))
        scheduled.append((end, 0, note_index, Event(
            end, "midi", status=0x80 | channel,
            data=bytes((pitch, 0)), order=0,
        )))

    scheduled.sort(key=lambda item: (item[0], item[1], item[2]))
    for order, (_tick, _priority, _note_index, event) in enumerate(scheduled, start=2):
        events.append(Event(
            event.tick,
            event.kind,
            status=event.status,
            data=event.data,
            order=order,
        ))
    terminal_tick = max(total_ticks, max((event.tick for event in events), default=0))
    events.append(Event(terminal_tick, "meta", meta_type=0x2F, order=len(events) + 1))
    return Track(events)


def _midi_bytes(score: Mapping[str, Any], *, tempo_ratio: float = 1.0) -> bytes:
    raw_tracks = score.get("tracks", ())
    if isinstance(raw_tracks, (str, bytes, bytearray)) or not isinstance(raw_tracks, Sequence):
        raise TypeError("tracks 必须是数组")
    track_mappings: list[Mapping[str, Any]] = []
    all_notes: list[Mapping[str, Any]] = []
    for index, raw_track in enumerate(raw_tracks):
        if not isinstance(raw_track, Mapping):
            raise TypeError(f"轨道 {index} 必须是对象")
        notes = _positive_notes(raw_track)
        track_mappings.append(raw_track)
        all_notes.extend(notes)
    if not all_notes:
        raise ValueError("当前作品没有可导出的音符")

    ticks_value = score.get("ticks_per_beat", DEFAULT_TICKS_PER_BEAT)
    ticks_per_beat = _integer(ticks_value, "ticks_per_beat", 1, 0x7FFF)
    ratio = _tempo_ratio(tempo_ratio)
    raw_tempo_events = score.get("tempo_events")
    if raw_tempo_events:
        if isinstance(raw_tempo_events, (str, bytes, bytearray)) or not isinstance(
            raw_tempo_events, Sequence
        ):
            raise TypeError("tempo_events 必须是数组")
        tempo_events: list[tuple[int, int]] = []
        for index, raw_event in enumerate(raw_tempo_events):
            if not isinstance(raw_event, Mapping):
                raise TypeError(f"速度事件 {index} 必须是对象")
            tick = _integer(raw_event.get("tick"), f"速度事件 {index} 的 tick", 0, 0x7FFFFFFFFFFFFFFF)
            event_mpqn = _integer(
                raw_event.get("microseconds_per_beat"),
                f"速度事件 {index} 的 microseconds_per_beat",
                1,
                MAX_MIDI_MPQN,
            )
            tempo_events.append((tick, _scaled_mpqn(event_mpqn, ratio)))
        if not any(tick == 0 for tick, _mpqn in tempo_events):
            tempo_events.insert(0, (0, _scaled_mpqn(500_000, ratio)))
    else:
        tempo = _number(score.get("tempo_bpm", DEFAULT_TEMPO_BPM), "tempo_bpm", minimum=1)
        microseconds_per_beat = round(60_000_000 / tempo)
        if not 1 <= microseconds_per_beat <= MAX_MIDI_MPQN:
            raise ValueError("tempo_bpm 超出 MIDI 支持范围")
        tempo_events = [(0, _scaled_mpqn(microseconds_per_beat, ratio))]
    numerator, denominator_power = _time_signature(score.get("time_signature", "4/4"))

    total_beats = score.get("total_beats")
    if total_beats is None:
        total_beats = max(
            _number(note["start"], "音符 start", minimum=0)
            + _number(note["duration"], "音符 duration", minimum=0)
            for note in all_notes
        )
    total_ticks = _ticks(_number(total_beats, "total_beats", minimum=0), ticks_per_beat)
    tempo_meta_events = [
        Event(tick, "meta", meta_type=0x51, payload=mpqn.to_bytes(3, "big"), order=index + 1)
        for index, (tick, mpqn) in enumerate(tempo_events)
    ]
    time_signature_order = len(tempo_meta_events) + 1
    meta = Track([
        _text_event(0x03, score.get("title", "GPT Music")),
        *tempo_meta_events,
        Event(0, "meta", meta_type=0x58,
              payload=bytes((numerator, denominator_power, 24, 8)), order=time_signature_order),
        Event(total_ticks, "meta", meta_type=0x2F, order=time_signature_order + 1),
    ])
    tracks = [meta]
    for raw_track in track_mappings:
        notes = _positive_notes(raw_track)
        tracks.append(_note_track(raw_track, notes, ticks_per_beat, total_ticks))
    return write_smf(MidiFile(1, ticks_per_beat, tracks))


def _scaled_smf_bytes(data: bytes | bytearray | memoryview, *, tempo_ratio: float) -> bytes:
    ratio = _tempo_ratio(tempo_ratio)
    midi = read_smf(data)
    has_tick_zero_tempo = any(
        event.kind == "meta" and event.meta_type == 0x51 and event.tick == 0
        for track in midi.tracks
        for event in track.events
    )
    tracks: list[Track] = []
    for track in midi.tracks:
        events: list[Event] = []
        for event in track.events:
            if event.kind == "meta" and event.meta_type == 0x51:
                if len(event.payload) != 3:
                    raise ValueError("MIDI 速度事件必须包含 3 字节 MPQN")
                mpqn = int.from_bytes(event.payload, "big")
                event = Event(
                    event.tick,
                    event.kind,
                    status=event.status,
                    data=event.data,
                    meta_type=event.meta_type,
                    payload=_scaled_mpqn(mpqn, ratio).to_bytes(3, "big"),
                    order=event.order,
                )
            events.append(event)
        tracks.append(Track(events))

    if not has_tick_zero_tempo:
        default_tempo = Event(
            0,
            "meta",
            meta_type=0x51,
            payload=_scaled_mpqn(500_000, ratio).to_bytes(3, "big"),
            order=0,
        )
        tracks[0].events.insert(0, default_tempo)

    return write_smf(MidiFile(midi.format, midi.division, tracks))


def write_midi_from_music_json(
    data: Mapping[str, Any], output_path: str | Path, *, tempo_ratio: float = 1.0
) -> Path:
    """Write a generated music score to ``output_path`` and return its path."""
    if not isinstance(data, Mapping):
        raise TypeError("music_json 必须是对象")
    output = Path(output_path)
    midi_data = _midi_bytes(data, tempo_ratio=tempo_ratio)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(midi_data)
    return output


def write_midi_from_smf(
    data: bytes | bytearray | memoryview,
    output_path: str | Path,
    *,
    tempo_ratio: float = 1.0,
) -> Path:
    """Write an SMF copy with its tempo events scaled by ``tempo_ratio``."""
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise TypeError("MIDI 输入必须是字节数据")
    output = Path(output_path)
    midi_data = _scaled_smf_bytes(data, tempo_ratio=tempo_ratio)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(midi_data)
    return output


def export_midi(
    data: Mapping[str, Any], output_path: str | Path, *, tempo_ratio: float = 1.0
) -> Path:
    """Alias for :func:`write_midi_from_music_json` used by workstation tools."""
    return write_midi_from_music_json(data, output_path, tempo_ratio=tempo_ratio)


def write_midi(
    data: Mapping[str, Any], output_path: str | Path, *, tempo_ratio: float = 1.0
) -> Path:
    """Short alias for :func:`write_midi_from_music_json`."""
    return write_midi_from_music_json(data, output_path, tempo_ratio=tempo_ratio)
