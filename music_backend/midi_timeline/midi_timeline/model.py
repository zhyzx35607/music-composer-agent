"""Small immutable event records used by the Standard MIDI File codec."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Event:
    """An event at an absolute tick position.

    ``kind`` is ``"midi"``, ``"meta"`` or ``"sysex"``. MIDI ``data`` does
    not include its channel status byte. Meta and SysEx payloads are retained
    byte-for-byte. ``order`` records source order for events at the same tick.
    """

    tick: int
    kind: str
    status: int = 0
    data: bytes = b""
    meta_type: int | None = None
    payload: bytes = b""
    order: int = 0


@dataclass
class Track:
    """A MIDI track containing events with absolute tick positions."""

    events: list[Event] = field(default_factory=list)


@dataclass
class MidiFile:
    """An SMF format 0 or 1 document using positive PPQN division."""

    format: int
    division: int
    tracks: list[Track] = field(default_factory=list)
