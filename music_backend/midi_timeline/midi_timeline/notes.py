"""Note pairing for MIDI events, including explicit ambiguity reporting."""

from __future__ import annotations

from collections import defaultdict, deque
from dataclasses import dataclass


@dataclass(frozen=True)
class Finding:
    code: str
    message: str
    track: int | None = None
    tick: int | None = None
    channel: int | None = None
    pitch: int | None = None


@dataclass(frozen=True)
class Note:
    track: int
    channel: int
    pitch: int
    velocity: int
    start: int
    end: int
    start_order: int
    end_order: int
    start_index: int = -1
    end_index: int = -1

    @property
    def duration(self) -> int:
        return self.end - self.start


class NotePairingError(ValueError):
    """Raised when ambiguous note streams are configured to be rejected."""

    def __init__(self, findings: list[Finding]):
        self.findings = tuple(findings)
        super().__init__(findings[0].message if findings else "ambiguous note stream")


def _note_event(event: object) -> tuple[str, int, int, int] | None:
    if getattr(event, "kind", None) != "midi":
        return None
    status = getattr(event, "status", 0)
    data = bytes(getattr(event, "data", b""))
    if not 0x80 <= status <= 0x9F or len(data) < 2:
        return None
    channel = status & 0x0F
    pitch, velocity = data[0], data[1]
    if status & 0xF0 == 0x90 and velocity > 0:
        return "on", channel, pitch, velocity
    return "off", channel, pitch, velocity


def pair_notes(midi: object, same_pitch_overlap: str = "fifo") -> tuple[list[Note], list[Finding]]:
    """Pair note-on/off messages, reporting overlapping same-key ambiguity.

    FIFO pairs a note-off with the oldest outstanding note-on; LIFO pairs it
    with the newest. Both policies return an ``ambiguous_note_overlap`` finding
    whenever another same-track/channel/pitch note is already open. ``error``
    performs FIFO pairing for diagnostics, then raises :class:`NotePairingError`
    carrying all findings if an overlap was seen.
    """
    if same_pitch_overlap not in {"fifo", "lifo", "error"}:
        raise ValueError("pairing policy must be 'fifo', 'lifo', or 'error'")

    notes: list[Note] = []
    findings: list[Finding] = []
    for track_index, track in enumerate(getattr(midi, "tracks", ())):
        pending: dict[tuple[int, int], deque[tuple[int, int, int, int]]] = defaultdict(deque)
        ordered = sorted(
            enumerate(track.events),
            key=lambda item: (item[1].tick, getattr(item[1], "order", item[0]), item[0]),
        )
        for event_index, event in ordered:
            decoded = _note_event(event)
            if decoded is None:
                continue
            kind, channel, pitch, velocity = decoded
            key = (channel, pitch)
            opened = pending[key]
            if kind == "on":
                if opened:
                    findings.append(Finding(
                        "ambiguous_note_overlap",
                        f"overlapping note-on for channel {channel}, pitch {pitch}; "
                        f"using {same_pitch_overlap} pairing",
                        track_index,
                        event.tick,
                        channel,
                        pitch,
                    ))
                opened.append((event.tick, velocity, getattr(event, "order", event_index), event_index))
                continue

            if not opened:
                findings.append(Finding(
                    "unmatched_note_off",
                    f"note-off has no matching note-on for channel {channel}, pitch {pitch}",
                    track_index,
                    event.tick,
                    channel,
                    pitch,
                ))
                continue
            start, start_velocity, start_order, start_index = (
                opened.popleft() if same_pitch_overlap != "lifo" else opened.pop()
            )
            notes.append(Note(
                track=track_index,
                channel=channel,
                pitch=pitch,
                velocity=start_velocity,
                start=start,
                end=event.tick,
                start_order=start_order,
                end_order=getattr(event, "order", event_index),
                start_index=start_index,
                end_index=event_index,
            ))

        for (channel, pitch), opened in sorted(pending.items()):
            for start, _velocity, _order, _index in opened:
                findings.append(Finding(
                    "unmatched_note_on",
                    f"note-on has no matching note-off for channel {channel}, pitch {pitch}",
                    track_index,
                    start,
                    channel,
                    pitch,
                ))

    notes.sort(key=lambda note: (note.start, note.track, note.start_order, note.start_index))
    if same_pitch_overlap == "error" and any(
        finding.code == "ambiguous_note_overlap" for finding in findings
    ):
        raise NotePairingError(findings)
    return notes, findings
