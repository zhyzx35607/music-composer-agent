"""Saveable piano-roll projects backed by an original Standard MIDI File."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    pair_notes,
    read_smf,
    write_smf,
)

PROJECT_FORMAT = "music-composer-agent/piano-roll"
PROJECT_VERSION = 1


def _int(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not minimum <= value <= maximum:
        raise ValueError(f"{label} must be an integer from {minimum} to {maximum}")
    return value


def _source(project: dict[str, Any]) -> MidiFile:
    try:
        source = base64.b64decode(project["source_midi"], validate=True)
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("project has invalid source_midi data") from exc
    midi = read_smf(source)
    if midi.format != project.get("midi_format") or midi.division != project.get("division"):
        raise ValueError("project header does not match its source MIDI")
    return midi


def _tempo_map(midi: MidiFile) -> list[dict[str, int]]:
    events = [
        {
            "track": track_index,
            "tick": event.tick,
            "microseconds_per_quarter": int.from_bytes(event.payload, "big"),
            "order": event.order,
        }
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51 and len(event.payload) == 3
    ]
    return sorted(events, key=lambda event: (event["tick"], event["track"], event["order"]))


def _track_name(track: Any) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8", errors="replace")
    return ""


def import_midi(source: bytes, selected_track: int) -> dict[str, Any]:
    """Create an editable project for one track while retaining the source SMF."""
    midi = read_smf(source)
    track_index = _int(selected_track, "selected_track", 0, len(midi.tracks) - 1)
    selected = MidiFile(midi.format, midi.division, [midi.tracks[track_index]])
    notes, findings = pair_notes(selected)
    if findings:
        detail = findings[0].message
        raise ValueError(f"selected track has ambiguous or unmatched notes: {detail}")
    if not notes:
        raise ValueError("selected track contains no notes")

    return {
        "format": PROJECT_FORMAT,
        "version": PROJECT_VERSION,
        "source_midi": base64.b64encode(source).decode("ascii"),
        "midi_format": midi.format,
        "division": midi.division,
        "selected_track": track_index,
        "track_name": _track_name(midi.tracks[track_index]),
        "tempo_map": _tempo_map(midi),
        "notes": [
            {
                "id": f"{track_index}:{note.start_index}",
                "channel": note.channel,
                "pitch": note.pitch,
                "velocity": note.velocity,
                "start": note.start,
                "duration": note.duration,
            }
            for note in notes
        ],
    }


def _validate_project(project: dict[str, Any]) -> tuple[MidiFile, int, list[dict[str, Any]]]:
    if project.get("format") != PROJECT_FORMAT or project.get("version") != PROJECT_VERSION:
        raise ValueError("unsupported piano-roll project format or version")
    midi = _source(project)
    track_index = _int(project.get("selected_track"), "selected_track", 0, len(midi.tracks) - 1)
    raw_notes = project.get("notes")
    if not isinstance(raw_notes, list):
        raise TypeError("project notes must be a list")

    notes: list[dict[str, Any]] = []
    identifiers: set[str] = set()
    for raw in raw_notes:
        if not isinstance(raw, dict):
            raise TypeError("each project note must be an object")
        identifier = raw.get("id")
        if not isinstance(identifier, str) or not identifier or identifier in identifiers:
            raise ValueError("note ids must be unique non-empty strings")
        identifiers.add(identifier)
        notes.append({
            "id": identifier,
            "channel": _int(raw.get("channel"), "note channel", 0, 15),
            "pitch": _int(raw.get("pitch"), "note pitch", 0, 127),
            "velocity": _int(raw.get("velocity"), "note velocity", 1, 127),
            "start": _int(raw.get("start"), "note start", 0, 0x7FFFFFFF),
            "duration": _int(raw.get("duration"), "note duration", 1, 0x7FFFFFFF),
        })
    return midi, track_index, notes


def save_project(project: dict[str, Any], path: str | Path) -> None:
    """Write a project as UTF-8 JSON after checking its source and note data."""
    _validate_project(project)
    Path(path).write_text(json.dumps(project, indent=2) + "\n", encoding="utf-8")


def load_project(path: str | Path) -> dict[str, Any]:
    """Load and validate a saved piano-roll project."""
    project = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(project, dict):
        raise TypeError("project root must be a JSON object")
    _validate_project(project)
    return project


def export_midi(project: dict[str, Any]) -> bytes:
    """Export edited notes and preserve the source's other events and tracks."""
    midi, track_index, notes = _validate_project(project)
    selected = midi.tracks[track_index]
    retained = [
        event for event in selected.events
        if not (
            event.kind == "midi"
            and event.status & 0xF0 in (0x80, 0x90)
        )
    ]
    next_order = max((event.order for event in retained), default=-1) + 1
    note_events: list[tuple[int, int, str, Event]] = []
    for note in notes:
        end = note["start"] + note["duration"]
        note_events.append((
            note["start"],
            1,
            note["id"],
            Event(note["start"], "midi", status=0x90 | note["channel"],
                  data=bytes((note["pitch"], note["velocity"])), order=0),
        ))
        note_events.append((
            end,
            0,
            note["id"],
            Event(end, "midi", status=0x80 | note["channel"],
                  data=bytes((note["pitch"], 0)), order=0),
        ))
    note_events.sort(key=lambda item: (item[0], item[1], item[2]))
    selected.events = retained + [
        Event(event.tick, event.kind, status=event.status, data=event.data,
              meta_type=event.meta_type, payload=event.payload, order=next_order + offset)
        for offset, (_tick, _priority, _identifier, event) in enumerate(note_events)
    ]
    return write_smf(midi)
