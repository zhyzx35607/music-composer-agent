"""Build a small, deterministic three-part backing track from chord symbols."""

from __future__ import annotations

import re
import struct
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

Style = Literal["straight", "swing"]
TICKS_PER_BEAT = 480

_PITCH_CLASSES = {
    "C": 0,
    "CB": 11,
    "C#": 1,
    "DB": 1,
    "D": 2,
    "D#": 3,
    "EB": 3,
    "E": 4,
    "E#": 5,
    "F": 5,
    "FB": 4,
    "F#": 6,
    "GB": 6,
    "G": 7,
    "G#": 8,
    "AB": 8,
    "A": 9,
    "A#": 10,
    "BB": 10,
    "B": 11,
    "B#": 0,
}
_CHORD = re.compile(r"^([A-Ga-g])([#b]?)(maj(?:or)?|min(?:or)?|m|7)?$")
_RESTS = {"-", "NC", "N.C.", "REST", "R"}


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


@dataclass(frozen=True)
class Part:
    name: str
    channel: int
    program: int
    notes: tuple[Note, ...]


@dataclass(frozen=True)
class Arrangement:
    chords: tuple[Chord, ...]
    bpm: int
    style: Style
    parts: tuple[Part, ...]

    @property
    def bars(self) -> int:
        return len(self.chords)

    @property
    def total_beats(self) -> int:
        return self.bars * 4


def parse_chord(symbol: str) -> Chord:
    """Parse major, minor, dominant seventh or a rest symbol."""
    text = symbol.strip()
    if text.upper() in _RESTS:
        return Chord(text, None)
    match = _CHORD.fullmatch(text)
    if not match:
        raise ValueError(f"Unsupported chord symbol: {symbol!r}")
    letter, accidental, quality = match.groups()
    root_name = letter.upper() + accidental.upper().replace("B", "b")
    # The pitch-class table uses uppercase flats (e.g. Db).
    root_name = root_name.upper()
    root = _PITCH_CLASSES[root_name]
    normalized_quality = (quality or "").lower()
    intervals = (0, 4, 7, 10) if normalized_quality == "7" else (
        (0, 3, 7) if normalized_quality in {"m", "min", "minor"} else (0, 4, 7)
    )
    return Chord(text, root, intervals)


def parse_progression(chords: str | Iterable[str]) -> tuple[Chord, ...]:
    """Parse one chord or rest per 4/4 bar; vertical bars are visual separators."""
    tokens = chords.replace("|", " ").split() if isinstance(chords, str) else list(chords)
    parsed = tuple(parse_chord(token.strip(",;")) for token in tokens if token.strip("|,;"))
    if not parsed:
        raise ValueError("Enter at least one chord or rest")
    return parsed


def _make_parts(chords: tuple[Chord, ...], style: Style) -> tuple[Part, ...]:
    bass: list[Note] = []
    accompaniment: list[Note] = []
    drums: list[Note] = []
    for bar, chord in enumerate(chords):
        start = bar * 4
        if chord.root is not None:
            root = chord.root
            bass_pattern = ((0, root + 36), (2, root + 43)) if style == "straight" else (
                (0, root + 36), (1.5, root + 43), (3, root + 36)
            )
            for beat, pitch in bass_pattern:
                bass.append(Note(pitch, start + beat, 0.8 if style == "straight" else 0.48, 96))
            voicing = tuple(60 + root + interval for interval in chord.intervals)
            # Straight chords are held as a whole-bar pad; swing uses light offbeat comping.
            comp_pattern = ((0, 3.6, 84),) if style == "straight" else (
                (0, 0.7, 82), (1.5, 0.55, 72), (2.5, 0.55, 78), (3.5, 0.4, 70)
            )
            for beat, duration, velocity in comp_pattern:
                accompaniment.extend(Note(pitch, start + beat, duration, velocity) for pitch in voicing)

        if style == "straight":
            drums.extend((
                Note(36, start, 0.18, 106), Note(38, start + 1, 0.18, 88),
                Note(36, start + 2, 0.18, 96), Note(38, start + 3, 0.18, 88),
            ))
            drums.extend(Note(42, start + eighth, 0.1, 54 if eighth % 1 else 68)
                         for eighth in (0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5))
        else:
            drums.extend((
                Note(36, start, 0.18, 106), Note(38, start + 1, 0.18, 88),
                Note(36, start + 2, 0.18, 96), Note(38, start + 3, 0.18, 88),
            ))
            # Delayed triplet offbeats (2/3 beat) and ride cymbal make the swing explicit.
            drums.extend(Note(51, start + beat, 0.12, 68 if beat % 1 == 0 else 52)
                         for beat in (0, 2 / 3, 1, 5 / 3, 2, 8 / 3, 3, 11 / 3))
    return (
        Part("Bass", 0, 32, tuple(bass)),
        Part("Accompaniment", 1, 0, tuple(accompaniment)),
        Part("Drums", 9, 0, tuple(drums)),
    )


def generate_arrangement(chords: str | Iterable[str], style: Style = "straight", bpm: int = 100) -> Arrangement:
    """Create bass, chord accompaniment and drums for one 4/4 bar per token."""
    if style not in ("straight", "swing"):
        raise ValueError("style must be 'straight' or 'swing'")
    if not 40 <= bpm <= 240:
        raise ValueError("bpm must be between 40 and 240")
    parsed = parse_progression(chords)
    return Arrangement(parsed, bpm, style, _make_parts(parsed, style))


def _vlq(value: int) -> bytes:
    encoded = [value & 0x7F]
    value >>= 7
    while value:
        encoded.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(encoded)


def _meta(kind: int, payload: bytes) -> bytes:
    return b"\xff" + bytes((kind,)) + _vlq(len(payload)) + payload


def _track_chunk(part: Part, arrangement: Arrangement, index: int) -> bytes:
    events: list[tuple[int, int, bytes]] = []
    events.append((0, -3, _meta(0x03, part.name.encode("utf-8"))))
    if index == 0:
        micros_per_beat = round(60_000_000 / arrangement.bpm)
        events.append((0, -2, _meta(0x51, micros_per_beat.to_bytes(3, "big"))))
        events.append((0, -1, _meta(0x58, bytes((4, 2, 24, 8)))))
    if part.name != "Drums":
        events.append((0, 0, bytes((0xC0 | part.channel, part.program))))
    for note in part.notes:
        start = round(note.start * TICKS_PER_BEAT)
        end = round((note.start + note.duration) * TICKS_PER_BEAT)
        events.append((start, 1, bytes((0x90 | part.channel, note.pitch, note.velocity))))
        events.append((max(start + 1, end), 0, bytes((0x80 | part.channel, note.pitch, 0))))
    events.sort(key=lambda event: (event[0], event[1]))
    payload = bytearray()
    previous = 0
    for tick, _, event in events:
        payload.extend(_vlq(tick - previous))
        payload.extend(event)
        previous = tick
    payload.extend(_vlq(0))
    payload.extend(_meta(0x2F, b""))
    return b"MTrk" + struct.pack(">I", len(payload)) + payload


def write_midi(arrangement: Arrangement, path: str | Path) -> Path:
    """Write a format-1 Standard MIDI file with three named part tracks."""
    output = Path(path)
    output.parent.mkdir(parents=True, exist_ok=True)
    tracks = b"".join(_track_chunk(part, arrangement, i) for i, part in enumerate(arrangement.parts))
    header = b"MThd" + struct.pack(">IHHH", 6, 1, len(arrangement.parts), TICKS_PER_BEAT)
    output.write_bytes(header + tracks)
    return output


def export_backing_track(
    chords: str | Iterable[str], path: str | Path, style: Style = "straight", bpm: int = 100
) -> Arrangement:
    """Generate and write a backing track, returning its arrangement for inspection."""
    arrangement = generate_arrangement(chords, style, bpm)
    write_midi(arrangement, path)
    return arrangement
