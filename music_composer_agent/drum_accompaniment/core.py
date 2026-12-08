"""Add a saveable, separate GM percussion track to an existing MIDI melody."""

from __future__ import annotations

import base64
import json
import math
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    read_smf,
    write_smf,
)

PROJECT_FORMAT = "music-composer-agent/drum-accompaniment"
PROJECT_VERSION = 1
DRUM_TRACK_MARKER = b"music-composer-agent/drum-accompaniment:v1"


def _integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"{label} 必须是 {minimum} 到 {maximum} 之间的整数")
    return value


def _number(value: Any, label: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not minimum <= value <= maximum:
        raise ValueError(f"{label} 必须是 {minimum} 到 {maximum} 之间的数字")
    return float(value)


def _meter(midi: MidiFile) -> tuple[int, int]:
    meters = []
    for track in midi.tracks:
        for event in sorted(track.events, key=lambda item: (item.tick, item.order)):
            if event.kind == "meta" and event.meta_type == 0x58 and len(event.payload) >= 2:
                numerator, exponent = event.payload[0], event.payload[1]
                meters.append((numerator, 2**exponent))
    if not meters:
        return 4, 4
    if any(meter != meters[0] for meter in meters[1:]):
        raise ValueError("首版鼓伴奏仅支持 4/4 拍作品，全曲拍号须保持一致")
    return meters[0]


def _generated_track_index(midi: MidiFile) -> int | None:
    for index, track in enumerate(midi.tracks):
        if any(event.kind == "meta" and event.meta_type == 0x7F
               and event.payload == DRUM_TRACK_MARKER for event in track.events):
            return index
    return None


def _song_end_tick(midi: MidiFile) -> int:
    latest = 0
    for track in midi.tracks:
        for event in track.events:
            if event.kind == "midi" and event.status & 0xF0 in (0x80, 0x90):
                latest = max(latest, event.tick)
    if latest:
        return latest
    return max((event.tick for track in midi.tracks for event in track.events), default=0)


def _song_bars(midi: MidiFile) -> int:
    numerator, denominator = _meter(midi)
    ticks_per_bar = midi.division * 4 * numerator / denominator
    return max(1, math.ceil(_song_end_tick(midi) / ticks_per_bar))


def _source_bpm(midi: MidiFile) -> int:
    tempo_events = sorted(
        (event.tick, track_index, event.order, int.from_bytes(event.payload, "big"))
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51 and len(event.payload) == 3
    )
    return round(60_000_000 / tempo_events[0][3]) if tempo_events and tempo_events[0][3] else 120


def _intensity_gain(value: float) -> float:
    return _number(value, "力度", 0, 127) / 127


def _volume_gain(value: float) -> float:
    number = _number(value, "音量", 0, 127)
    return number if number <= 1 else number / (100 if number <= 100 else 127)


def _pick(config: Mapping[str, Any], camel: str, snake: str, default: Any) -> Any:
    return config.get(camel, config.get(snake, default))


def normalize_config(midi: MidiFile, raw: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Normalize the browser-facing camelCase settings and Python snake_case aliases."""
    raw = raw or {}
    pattern = raw.get("pattern", "pop")
    if pattern not in {"pop", "rock", "light"}:
        raise ValueError("鼓型必须是 pop、rock 或 light")
    if _meter(midi) != (4, 4):
        raise ValueError("首版鼓伴奏仅支持 4/4 拍作品")
    total_bars = _song_bars(midi)
    config = {
        "enabled": bool(raw.get("enabled", True)),
        "pattern": pattern,
        "bpm": _integer(_pick(raw, "bpm", "bpm", _source_bpm(midi)), "速度", 40, 220),
        "intensity": _number(_pick(raw, "intensity", "intensity", 100), "力度", 1, 127),
        "volume": _number(_pick(raw, "volume", "volume", 1), "音量", 0, 127),
        "startBar": _integer(_pick(raw, "startBar", "start_bar", 1), "起始小节", 1, total_bars),
        "endBar": _integer(_pick(raw, "endBar", "end_bar", total_bars), "结束小节", 1, total_bars),
        "muted": bool(raw.get("muted", False)),
    }
    if config["startBar"] > config["endBar"]:
        raise ValueError("起始小节不能晚于结束小节")
    return config


def generate_drum_notes(midi: MidiFile, config: Mapping[str, Any]) -> list[dict[str, int]]:
    """Return GM percussion notes aligned to the source meter and selected bars."""
    config = normalize_config(midi, config)
    if not config["enabled"]:
        return []

    numerator, denominator = _meter(midi)
    ticks_per_quarter = midi.division
    quarter_beats_per_bar = numerator * 4 / denominator
    ticks_per_bar = ticks_per_quarter * quarter_beats_per_bar
    duration = max(1, ticks_per_quarter // 8)
    gain = _intensity_gain(config["intensity"]) * _volume_gain(config["volume"])
    pattern = config["pattern"]
    notes: list[dict[str, int]] = []

    def add(tick: int, pitch: int, base_velocity: int) -> None:
        velocity = round(base_velocity * gain)
        if velocity:
            notes.append({"tick": tick, "pitch": pitch, "velocity": min(127, velocity), "duration": duration})

    for bar in range(config["startBar"] - 1, config["endBar"]):
        bar_start = round(bar * ticks_per_bar)
        if pattern == "rock":
            kicks = (0, 1.5, 2.5)
            snares = (1, 3)
            snare_pitch = 38
            hat_pitch = 42
            hat_velocity = 67
            hat_step = 0.5
        elif pattern == "light":
            kicks = (0, 2)
            snares = (1, 3)
            snare_pitch = 37
            hat_pitch = 42
            hat_velocity = 43
            hat_step = 1
        else:
            kicks = (0, 2)
            snares = (1, 3)
            snare_pitch = 38
            hat_pitch = 42
            hat_velocity = 57
            hat_step = 0.5

        for beat in kicks:
            if beat < quarter_beats_per_bar:
                add(bar_start + round(beat * ticks_per_quarter), 36, 104 if beat == 0 else 91)
        for beat in snares:
            if beat < quarter_beats_per_bar:
                add(bar_start + round(beat * ticks_per_quarter), snare_pitch, 94)
        hat_count = math.ceil(quarter_beats_per_bar / hat_step)
        for eighth in range(hat_count):
            beat = eighth * hat_step
            if pattern == "pop" and bar % 2 == 1 and beat == quarter_beats_per_bar - 0.5:
                continue
            add(bar_start + round(beat * ticks_per_quarter), hat_pitch, hat_velocity + (8 if eighth % 2 == 0 else 0))

        if pattern == "rock" and bar % 4 == 0:
            add(bar_start, 49, 98)
        elif pattern == "pop" and bar % 2 == 1:
            add(bar_start + max(0, round((quarter_beats_per_bar - 0.5) * ticks_per_quarter)), 46, 76)

    return sorted(notes, key=lambda note: (note["tick"], note["pitch"]))


def create_project(source_midi: bytes, config: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Import an existing MIDI melody and attach generated, editable drum data."""
    midi = read_smf(source_midi)
    normalized = normalize_config(midi, config)
    note_config = {**normalized, "volume": 1}
    return {
        "format": PROJECT_FORMAT,
        "version": PROJECT_VERSION,
        "source_midi": base64.b64encode(source_midi).decode("ascii"),
        "midi_format": midi.format,
        "division": midi.division,
        "drumAccompaniment": normalized,
        "drum_notes": generate_drum_notes(midi, note_config),
        "drum_notes_volume": 1,
    }


def _validate_project(
    project: Mapping[str, Any],
) -> tuple[MidiFile, dict[str, Any], list[dict[str, int]], float | None]:
    if project.get("format") != PROJECT_FORMAT or project.get("version") != PROJECT_VERSION:
        raise ValueError("不支持的鼓组作品格式或版本")
    try:
        source = base64.b64decode(project["source_midi"], validate=True)
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("作品中的原始 MIDI 数据无效") from exc
    midi = read_smf(source)
    if midi.format != project.get("midi_format") or midi.division != project.get("division"):
        raise ValueError("作品 MIDI 信息与原始文件不一致")
    config = normalize_config(midi, project.get("drumAccompaniment", project.get("drum_accompaniment")))
    raw_notes = project.get("drum_notes")
    if not isinstance(raw_notes, list):
        raise TypeError("作品缺少鼓轨音符")
    notes: list[dict[str, int]] = []
    for raw in raw_notes:
        if not isinstance(raw, dict):
            raise TypeError("鼓轨音符必须是对象")
        notes.append({
            "tick": _integer(raw.get("tick"), "鼓点位置", 0, 0x7FFFFFFF),
            "pitch": _integer(raw.get("pitch"), "鼓音高", 0, 127),
            "velocity": _integer(raw.get("velocity"), "鼓点力度", 1, 127),
            "duration": _integer(raw.get("duration"), "鼓点时值", 1, 0x7FFFFFFF),
        })
    note_volume = project.get("drum_notes_volume")
    if note_volume is not None:
        note_volume = _number(note_volume, "鼓点生成音量", 0, 127)
    return midi, config, notes, note_volume


def save_project(project: Mapping[str, Any], path: str | Path) -> None:
    """Save the source melody and drum configuration/notes as UTF-8 JSON."""
    _validate_project(project)
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(project, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load_project(path: str | Path) -> dict[str, Any]:
    project = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(project, dict):
        raise TypeError("作品文件根节点必须是对象")
    _validate_project(project)
    return project


def _with_tempo(midi: MidiFile, bpm: int) -> None:
    micros = round(60_000_000 / bpm)
    tick_zero_events = [
        (track, index, event)
        for track in midi.tracks
        for index, event in enumerate(track.events)
        if event.kind == "meta" and event.meta_type == 0x51 and event.tick == 0
    ]
    if tick_zero_events:
        for track, index, event in tick_zero_events:
            track.events[index] = Event(
                event.tick, event.kind, status=event.status, data=event.data,
                meta_type=event.meta_type, payload=micros.to_bytes(3, "big"), order=event.order,
            )
        return
    track = midi.tracks[0]
    order = max((event.order for event in track.events), default=-1) + 1
    track.events.append(Event(0, "meta", meta_type=0x51, payload=micros.to_bytes(3, "big"), order=order))


def export_midi(project: Mapping[str, Any]) -> bytes:
    """Export original tracks unchanged plus a separately named channel-10 drum track."""
    source, config, notes, note_volume = _validate_project(project)
    midi = read_smf(write_smf(source))
    _with_tempo(midi, config["bpm"])
    events = [
        Event(0, "meta", meta_type=0x03, payload="鼓组伴奏".encode(), order=0),
        Event(0, "meta", meta_type=0x7F, payload=DRUM_TRACK_MARKER, order=1),
    ]
    event_order = 1
    volume_scale = 1
    if note_volume is not None and _volume_gain(note_volume):
        volume_scale = _volume_gain(config["volume"]) / _volume_gain(note_volume)
    for note in notes if config["enabled"] and not config["muted"] else []:
        velocity = round(note["velocity"] * volume_scale)
        if not velocity:
            continue
        on = note["tick"]
        off = on + note["duration"]
        events.extend((
            Event(on, "midi", status=0x99, data=bytes((note["pitch"], min(127, velocity))), order=event_order),
            Event(off, "midi", status=0x89, data=bytes((note["pitch"], 0)), order=event_order + 1),
        ))
        event_order += 2
    events.append(Event(0, "meta", meta_type=0x2F, order=event_order))
    events.sort(key=lambda event: (event.tick, event.order))
    midi.format = 1
    drum_track = Track(events)
    target_index = _generated_track_index(midi)
    if target_index is None:
        midi.tracks.append(drum_track)
    else:
        midi.tracks[target_index] = drum_track
    return write_smf(midi)


def add_drum_accompaniment(source_midi: bytes, config: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """Convenience alias for importing a melody into a drum-accompaniment project."""
    return create_project(source_midi, config)
