"""Export a ``music.json`` score as partwise MusicXML."""

from __future__ import annotations

import os
import tempfile
import xml.etree.ElementTree as ET
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from math import ceil, isfinite
from pathlib import Path
from typing import Any

from music_composer_agent.lead_sheet_export.core import parse_key, pitch_spelling

DIVISIONS = 8
GRID_TOLERANCE = 1e-8
NOTE_VALUES = (
    (48, "whole", True),
    (32, "whole", False),
    (24, "half", True),
    (16, "half", False),
    (12, "quarter", True),
    (8, "quarter", False),
    (6, "eighth", True),
    (4, "eighth", False),
    (3, "16th", True),
    (2, "16th", False),
    (1, "32nd", False),
)


@dataclass(frozen=True)
class NoteEvent:
    start: int
    end: int
    pitches: tuple[int, ...]


@dataclass(frozen=True)
class TrackData:
    name: str
    instrument: str
    channel: int
    program: int
    events: tuple[NoteEvent, ...]


@dataclass(frozen=True)
class NotationValue:
    duration: int
    note_type: str
    dotted: bool


def _number(value: Any, label: str, *, minimum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"{label} 必须是数字")
    result = float(value)
    if not isfinite(result):
        raise ValueError(f"{label} 必须是有限数字")
    if minimum is not None and result < minimum:
        raise ValueError(f"{label} 必须大于或等于 {minimum:g}")
    return result


def _integer(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"{label} 必须是整数")
    if not minimum <= value <= maximum:
        raise ValueError(f"{label} 必须是 {minimum}–{maximum} 之间的整数")
    return value


def _grid_units(value: Any, label: str, *, minimum: float = 0) -> int:
    beats = _number(value, label, minimum=minimum)
    units = round(beats * DIVISIONS)
    if abs(beats * DIVISIONS - units) > GRID_TOLERANCE:
        raise ValueError(
            f"{label}={beats:g} 不在可表示的 1/8 quarter-beat 网格上"
        )
    return units


def _time_signature(value: Any) -> tuple[int, int, int]:
    if not isinstance(value, str) or "/" not in value:
        raise ValueError("time_signature 必须形如 4/4")
    numerator_text, denominator_text = value.split("/", 1)
    try:
        numerator = int(numerator_text)
        denominator = int(denominator_text)
    except ValueError as exc:
        raise ValueError("time_signature 必须形如 4/4") from exc
    if not 1 <= numerator <= 255:
        raise ValueError("time_signature 的分子必须是 1–255 的整数")
    if denominator not in (1, 2, 4, 8, 16, 32):
        raise ValueError("time_signature 的分母必须是 1、2、4、8、16 或 32")
    measure_units = numerator * 4 * DIVISIONS // denominator
    if measure_units <= 0 or numerator * 4 * DIVISIONS % denominator:
        raise ValueError("time_signature 的小节长度无法用当前时值网格表示")
    return numerator, denominator, measure_units


def _tempo(score: Mapping[str, Any]) -> float:
    events = score.get("tempo_events")
    if events:
        if isinstance(events, (str, bytes, bytearray)) or not isinstance(events, Sequence):
            raise TypeError("tempo_events 必须是数组")
        if len(events) != 1:
            raise ValueError("MusicXML 导出目前只支持单一固定速度")
        event = events[0]
        if not isinstance(event, Mapping):
            raise TypeError("速度事件 0 必须是对象")
        tick = _integer(
            event.get("tick"), "速度事件 0 的 tick", 0, 0x7FFFFFFFFFFFFFFF
        )
        if tick != 0:
            raise ValueError("MusicXML 导出目前不支持速度变化事件")
        mpqn = _integer(
            event.get("microseconds_per_beat"),
            "速度事件 0 的 microseconds_per_beat",
            1,
            0xFFFFFF,
        )
        return 60_000_000 / mpqn
    return _number(score.get("tempo_bpm", 120), "tempo_bpm", minimum=1)


def _note_values(duration: int) -> list[NotationValue]:
    values: list[NotationValue] = []
    remaining = duration
    for units, note_type, dotted in NOTE_VALUES:
        while remaining >= units:
            values.append(NotationValue(units, note_type, dotted))
            remaining -= units
    if remaining:
        raise ValueError(f"无法表示时值 {duration} 个 divisions")
    return values


def _parse_tracks(score: Mapping[str, Any]) -> tuple[list[TrackData], int]:
    raw_tracks = score.get("tracks", ())
    if isinstance(raw_tracks, (str, bytes, bytearray)) or not isinstance(
        raw_tracks, Sequence
    ):
        raise TypeError("tracks 必须是数组")
    if not raw_tracks:
        raise ValueError("作品至少需要一个轨道")

    tracks: list[TrackData] = []
    latest_note_end = 0
    for track_index, raw_track in enumerate(raw_tracks):
        if not isinstance(raw_track, Mapping):
            raise TypeError(f"轨道 {track_index} 必须是对象")
        channel = _integer(raw_track.get("channel", 0), f"轨道 {track_index} 的 channel", 0, 15)
        program = _integer(raw_track.get("program", 0), f"轨道 {track_index} 的 program", 0, 127)
        if channel == 9 or raw_track.get("is_drum") is True:
            raise ValueError(f"轨道 {track_index} 是打击乐轨道，当前 MusicXML 导出不支持打击乐记谱")
        if "is_drum" in raw_track and not isinstance(raw_track["is_drum"], bool):
            raise TypeError(f"轨道 {track_index} 的 is_drum 必须是布尔值")

        name_value = raw_track.get("name", f"Track {track_index + 1}")
        instrument_value = raw_track.get("instrument", name_value)
        if not isinstance(name_value, str) or not isinstance(instrument_value, str):
            raise TypeError(f"轨道 {track_index} 的 name 和 instrument 必须是字符串")
        name = name_value or f"Track {track_index + 1}"
        instrument = instrument_value or name

        raw_notes = raw_track.get("notes", ())
        if raw_notes is None:
            raw_notes = ()
        if isinstance(raw_notes, (str, bytes, bytearray)) or not isinstance(
            raw_notes, Sequence
        ):
            raise TypeError(f"轨道 {track_index} 的 notes 必须是数组")
        groups: dict[tuple[int, int], list[int]] = {}
        for note_index, note in enumerate(raw_notes):
            label = f"轨道 {track_index} 音符 {note_index}"
            if not isinstance(note, Mapping):
                raise TypeError(f"{label} 必须是对象")
            start = _grid_units(note.get("start"), f"{label} 的 start")
            duration_beats = _number(note.get("duration"), f"{label} 的 duration", minimum=0)
            if duration_beats <= 0:
                continue
            duration = _grid_units(duration_beats, f"{label} 的 duration", minimum=0)
            if duration <= 0:
                raise ValueError(f"{label} 的 duration 必须至少为一个 32 分音符")
            pitch = _integer(note.get("pitch"), f"{label} 的 pitch", 0, 127)
            end = start + duration
            latest_note_end = max(latest_note_end, end)
            groups.setdefault((start, end), []).append(pitch)

        events = tuple(
            NoteEvent(start, end, tuple(sorted(pitches)))
            for (start, end), pitches in sorted(groups.items())
        )
        tracks.append(TrackData(name, instrument, channel, program, events))
    return tracks, latest_note_end


def _assign_voices(events: Sequence[NoteEvent]) -> list[list[NoteEvent]]:
    voices: list[list[NoteEvent]] = []
    voice_ends: list[int] = []
    for event in sorted(events, key=lambda item: (item.start, item.end, item.pitches)):
        for voice_index, end in enumerate(voice_ends):
            if end <= event.start:
                voices[voice_index].append(event)
                voice_ends[voice_index] = event.end
                break
        else:
            voices.append([event])
            voice_ends.append(event.end)
    return voices or [[]]


def _append_text(parent: ET.Element, tag: str, value: str | int) -> ET.Element:
    child = ET.SubElement(parent, tag)
    child.text = str(value)
    return child


def _add_pitch(parent: ET.Element, pitch: int, fifths: int) -> None:
    step, alter, octave = pitch_spelling(pitch, fifths)
    pitch_node = ET.SubElement(parent, "pitch")
    _append_text(pitch_node, "step", step)
    if alter:
        _append_text(pitch_node, "alter", alter)
    _append_text(pitch_node, "octave", octave)


def _append_notated_note(
    measure: ET.Element,
    pitches: tuple[int, ...] | None,
    value: NotationValue,
    voice: int,
    fifths: int,
    *,
    tie_stop: bool = False,
    tie_start: bool = False,
) -> None:
    for pitch_index, pitch in enumerate(pitches or (None,)):
        note_node = ET.SubElement(measure, "note")
        if pitch_index:
            ET.SubElement(note_node, "chord")
        if pitch is None:
            ET.SubElement(note_node, "rest")
        else:
            _add_pitch(note_node, pitch, fifths)
        _append_text(note_node, "duration", value.duration)
        if tie_stop:
            ET.SubElement(note_node, "tie", {"type": "stop"})
        if tie_start:
            ET.SubElement(note_node, "tie", {"type": "start"})
        _append_text(note_node, "voice", voice)
        _append_text(note_node, "type", value.note_type)
        if value.dotted:
            ET.SubElement(note_node, "dot")
        _append_text(note_node, "staff", 1)
        if tie_stop or tie_start:
            notations = ET.SubElement(note_node, "notations")
            if tie_stop:
                ET.SubElement(notations, "tied", {"type": "stop"})
            if tie_start:
                ET.SubElement(notations, "tied", {"type": "start"})


def _append_gap(measure: ET.Element, duration: int, voice: int, fifths: int) -> None:
    for value in _note_values(duration):
        _append_notated_note(measure, None, value, voice, fifths)


def _append_event(
    measure: ET.Element,
    event: NoteEvent,
    clipped_start: int,
    clipped_end: int,
    voice: int,
    fifths: int,
) -> None:
    for chunk_index, value in enumerate(_note_values(clipped_end - clipped_start)):
        tie_stop = clipped_start > event.start or chunk_index > 0
        tie_start = clipped_end < event.end or chunk_index < len(
            _note_values(clipped_end - clipped_start)
        ) - 1
        _append_notated_note(
            measure,
            event.pitches,
            value,
            voice,
            fifths,
            tie_stop=tie_stop,
            tie_start=tie_start,
        )


def _add_attributes(
    measure: ET.Element, fifths: int, mode: str, numerator: int, denominator: int
) -> None:
    attributes = ET.SubElement(measure, "attributes")
    _append_text(attributes, "divisions", DIVISIONS)
    key = ET.SubElement(attributes, "key")
    _append_text(key, "fifths", fifths)
    _append_text(key, "mode", mode)
    time = ET.SubElement(attributes, "time")
    _append_text(time, "beats", numerator)
    _append_text(time, "beat-type", denominator)
    _append_text(attributes, "staves", 1)


def _append_tempo(measure: ET.Element, bpm: float) -> None:
    direction = ET.SubElement(measure, "direction", {"placement": "above"})
    direction_type = ET.SubElement(direction, "direction-type")
    metronome = ET.SubElement(direction_type, "metronome")
    _append_text(metronome, "beat-unit", "quarter")
    _append_text(metronome, "per-minute", f"{bpm:.8g}")
    ET.SubElement(direction, "sound", {"tempo": f"{bpm:.8g}"})


def _add_part(
    root: ET.Element,
    track: TrackData,
    part_index: int,
    measure_count: int,
    measure_units: int,
    fifths: int,
    mode: str,
    numerator: int,
    denominator: int,
    bpm: float,
    include_tempo: bool,
) -> None:
    part_id = f"P{part_index + 1}"
    part_list = root.find("part-list")
    assert part_list is not None
    score_part = ET.SubElement(part_list, "score-part", {"id": part_id})
    _append_text(score_part, "part-name", track.name)
    instrument_id = f"{part_id}-I1"
    score_instrument = ET.SubElement(score_part, "score-instrument", {"id": instrument_id})
    _append_text(score_instrument, "instrument-name", track.instrument)
    midi_instrument = ET.SubElement(score_part, "midi-instrument", {"id": instrument_id})
    _append_text(midi_instrument, "midi-channel", track.channel + 1)
    _append_text(midi_instrument, "midi-program", track.program + 1)

    part = ET.SubElement(root, "part", {"id": part_id})
    voices = _assign_voices(track.events)
    for measure_index in range(measure_count):
        measure_start = measure_index * measure_units
        measure_end = measure_start + measure_units
        measure = ET.SubElement(part, "measure", {"number": str(measure_index + 1)})
        if measure_index == 0:
            _add_attributes(measure, fifths, mode, numerator, denominator)
        if measure_index == 0 and include_tempo:
            _append_tempo(measure, bpm)

        for voice_index, voice_events in enumerate(voices):
            voice_number = voice_index + 1
            position = 0
            for event in voice_events:
                if event.end <= measure_start or event.start >= measure_end:
                    continue
                clipped_start = max(event.start, measure_start)
                clipped_end = min(event.end, measure_end)
                local_start = clipped_start - measure_start
                local_end = clipped_end - measure_start
                if local_start > position:
                    _append_gap(measure, local_start - position, voice_number, fifths)
                _append_event(
                    measure,
                    event,
                    clipped_start,
                    clipped_end,
                    voice_number,
                    fifths,
                )
                position = local_end
            if position < measure_units:
                _append_gap(measure, measure_units - position, voice_number, fifths)
            if voice_index < len(voices) - 1:
                backup = ET.SubElement(measure, "backup")
                _append_text(backup, "duration", measure_units)


def to_musicxml(score: Mapping[str, Any]) -> str:
    """Return a partwise MusicXML document for a ``music.json`` score.

    Onsets and durations must lie on a 1/8-quarter-beat grid, represented by
    the fixed MusicXML divisions value of 8. Overlapping passages are assigned
    voices, simultaneous equal-length pitches are emitted as chords, and long
    notes are tied across notation values and barlines.
    """
    if not isinstance(score, Mapping):
        raise TypeError("music_json 必须是对象")
    tracks, latest_note_end = _parse_tracks(score)
    title = score.get("title", "")
    composer = score.get("composer", "")
    if not isinstance(title, str) or not isinstance(composer, str):
        raise TypeError("title 和 composer 必须是字符串")
    key_text = score.get("key", "C major")
    if not isinstance(key_text, str):
        raise TypeError("key 必须是字符串")
    _normalized_key, fifths, mode = parse_key(key_text)
    numerator, denominator, measure_units = _time_signature(
        score.get("time_signature", "4/4")
    )
    bpm = _tempo(score)

    total_beats = score.get("total_beats")
    if total_beats is None:
        total_units = latest_note_end
    else:
        total_units = _grid_units(total_beats, "total_beats")
        if total_units < latest_note_end:
            raise ValueError("total_beats 不能早于最后一个音符结束时间")
    measure_count = max(1, ceil(total_units / measure_units))

    root = ET.Element("score-partwise", {"version": "4.0"})
    if title:
        work = ET.SubElement(root, "work")
        _append_text(work, "work-title", title)
        _append_text(root, "movement-title", title)
    if composer:
        identification = ET.SubElement(root, "identification")
        _append_text(identification, "creator", composer).set("type", "composer")
    ET.SubElement(root, "part-list")
    for part_index, track in enumerate(tracks):
        _add_part(
            root,
            track,
            part_index,
            measure_count,
            measure_units,
            fifths,
            mode,
            numerator,
            denominator,
            bpm,
            include_tempo=part_index == 0,
        )

    ET.indent(root, space="  ")
    xml = ET.tostring(root, encoding="unicode", xml_declaration=True)
    doctype = (
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
        '"http://www.musicxml.org/dtds/partwise.dtd">'
    )
    declaration_end = xml.find("?>") + 2
    return f"{xml[:declaration_end]}\n{doctype}{xml[declaration_end:]}"


def write_musicxml(score: Mapping[str, Any], output_path: str | Path) -> Path:
    """Validate and atomically write a MusicXML export to ``output_path``."""
    xml = to_musicxml(score)
    output = Path(output_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    file_descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{output.name}.", suffix=".tmp", dir=output.parent
    )
    try:
        with os.fdopen(file_descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(xml)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_name, output)
    except BaseException:
        try:
            os.unlink(temporary_name)
        except FileNotFoundError:
            pass
        raise
    return output
