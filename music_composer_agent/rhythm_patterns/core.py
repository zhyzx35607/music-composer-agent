"""Reusable named rhythm patterns for composition score notes."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from copy import deepcopy
from dataclasses import dataclass
from itertools import pairwise
from math import isfinite
from typing import Any


@dataclass(frozen=True)
class RhythmEvent:
    """A note's onset and duration in beats relative to a pattern's start."""

    start: float
    duration: float


@dataclass(frozen=True)
class RhythmPattern:
    """A named, ordered sequence of relative onset/duration events."""

    name: str
    events: tuple[RhythmEvent, ...]

    def to_dict(self) -> dict[str, Any]:
        """Return a JSON-friendly representation of this pattern."""
        return {
            "name": self.name,
            "events": [
                {"start": event.start, "duration": event.duration}
                for event in self.events
            ],
        }


def _beat(value: Any, label: str, *, allow_zero: bool) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"{label} must be a finite number")
    try:
        result = float(value)
    except OverflowError as exc:
        raise ValueError(f"{label} must be a finite number") from exc
    if not isfinite(result):
        raise ValueError(f"{label} must be a finite number")
    if result < 0 or (not allow_zero and result == 0):
        qualifier = "non-negative" if allow_zero else "greater than zero"
        raise ValueError(f"{label} must be {qualifier}")
    return result


def _event(value: Any) -> RhythmEvent:
    if isinstance(value, RhythmEvent):
        start, duration = value.start, value.duration
    elif isinstance(value, Mapping):
        try:
            start, duration = value["start"], value["duration"]
        except KeyError as exc:
            raise ValueError("each rhythm event requires start and duration") from exc
    else:
        raise TypeError("each rhythm event must be a mapping or RhythmEvent")
    return RhythmEvent(
        start=_beat(start, "event start", allow_zero=True),
        duration=_beat(duration, "event duration", allow_zero=False),
    )


def validate_rhythm_pattern(pattern: RhythmPattern | Mapping[str, Any]) -> RhythmPattern:
    """Validate a pattern and return its immutable, normalized representation.

    Mapping inputs use ``{"name": ..., "events": [{"start": ..., "duration": ...}]}``.
    ``notes`` is also accepted as an alias for ``events`` for score-oriented data.
    The first event must start at beat zero and subsequent events must be ordered.
    """
    if isinstance(pattern, RhythmPattern):
        name, raw_events = pattern.name, pattern.events
    elif isinstance(pattern, Mapping):
        name = pattern.get("name")
        if "events" in pattern and "notes" in pattern:
            raise ValueError("pattern must contain events or notes, not both")
        raw_events = pattern.get("events", pattern.get("notes"))
    else:
        raise TypeError("pattern must be a RhythmPattern or mapping")

    if not isinstance(name, str) or not name.strip():
        raise ValueError("pattern name must be a non-empty string")
    if not isinstance(raw_events, (list, tuple)):
        raise TypeError("pattern events must be a list or tuple")
    if not raw_events:
        raise ValueError("pattern must contain at least one event")

    events = tuple(_event(raw) for raw in raw_events)
    if events[0].start != 0:
        raise ValueError("the first pattern event must start at beat zero")
    if any(
        current.start < previous.start
        for previous, current in pairwise(events)
    ):
        raise ValueError("pattern events must be ordered by start")
    return RhythmPattern(name=name.strip(), events=events)


def _notes(value: Sequence[Mapping[str, Any]], label: str) -> list[Mapping[str, Any]]:
    if not isinstance(value, (list, tuple)):
        raise TypeError(f"{label} must be a list or tuple")
    if not value:
        raise ValueError(f"{label} must contain at least one note")
    for note in value:
        if not isinstance(note, Mapping):
            raise TypeError(f"each {label[:-1]} must be a mapping")
    return list(value)


def extract_rhythm_pattern(
    notes: Sequence[Mapping[str, Any]], name: str
) -> RhythmPattern:
    """Extract relative starts and durations from score notes.

    Notes are ordered by onset (stable for simultaneous notes), and the earliest
    onset becomes beat zero. Pitch, velocity, and other note properties are ignored.
    """
    validated_notes = _notes(notes, "notes")
    name_pattern = validate_rhythm_pattern({
        "name": name,
        "events": [{"start": 0, "duration": 1}],
    }).name

    timed_notes: list[tuple[float, float, int]] = []
    for index, note in enumerate(validated_notes):
        if "start" not in note or "duration" not in note:
            raise ValueError("each note requires start and duration")
        timed_notes.append((
            _beat(note["start"], "note start", allow_zero=True),
            _beat(note["duration"], "note duration", allow_zero=False),
            index,
        ))
    timed_notes.sort(key=lambda item: (item[0], item[2]))
    origin = timed_notes[0][0]
    return validate_rhythm_pattern(RhythmPattern(
        name_pattern,
        tuple(RhythmEvent(start - origin, duration) for start, duration, _ in timed_notes),
    ))


def apply_rhythm_pattern(
    notes: Sequence[Mapping[str, Any]],
    pattern: RhythmPattern | Mapping[str, Any],
    *,
    start_at: float | None = None,
) -> list[dict[str, Any]]:
    """Apply pattern timing to notes without changing pitch, velocity, or metadata.

    Pattern events are matched to target notes in chronological order. The target's
    earliest onset is retained as the pattern origin unless ``start_at`` is given.
    The returned notes keep the input list order and the inputs are not mutated.
    """
    validated_notes = _notes(notes, "notes")
    rhythm = validate_rhythm_pattern(pattern)
    if len(validated_notes) != len(rhythm.events):
        raise ValueError("target note count must match the number of pattern events")

    timed_targets: list[tuple[float, int]] = []
    for index, note in enumerate(validated_notes):
        if "start" not in note:
            raise ValueError("each target note requires start")
        timed_targets.append((_beat(note["start"], "note start", allow_zero=True), index))
    timed_targets.sort(key=lambda item: (item[0], item[1]))

    origin = (
        _beat(start_at, "start_at", allow_zero=True)
        if start_at is not None
        else timed_targets[0][0]
    )
    result = [deepcopy(dict(note)) for note in validated_notes]
    for event, (_target_start, target_index) in zip(rhythm.events, timed_targets):
        result[target_index]["start"] = origin + event.start
        result[target_index]["duration"] = event.duration
    return result


__all__ = [
    "RhythmEvent",
    "RhythmPattern",
    "apply_rhythm_pattern",
    "extract_rhythm_pattern",
    "validate_rhythm_pattern",
]
