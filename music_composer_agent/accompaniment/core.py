"""Deterministic chord-progression accompaniment for piano and bass tracks."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

Style = Literal["block", "broken", "bass"]
TICKS_PER_BEAT = 480
MAX_BEATS = 672

_PITCH_CLASSES = {
    "C": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
    "E": 4, "F": 5, "F#": 6, "GB": 6, "G": 7, "G#": 8,
    "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11,
}
_CHORD = re.compile(
    r"^([A-Ga-g])([#b]?)(maj(?:or)?7?|min(?:or)?7?|m7|m|7)?$",
    re.IGNORECASE,
)
_RESTS = {"-", "NC", "N.C.", "REST", "R"}
_METER_UNITS = {1, 2, 4, 8, 16}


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
class Accompaniment:
    """A single editable MIDI part generated from a chord progression."""

    chords: tuple[Chord, ...]
    style: Style
    bpm: int
    meter: str
    bars_per_chord: int
    register: int
    density: int
    notes: tuple[Note, ...]
    total_beats: float

    @property
    def name(self) -> str:
        return {"block": "Block Chords", "broken": "Broken Piano", "bass": "Chord Bass"}[self.style]

    @property
    def role(self) -> str:
        return "bass" if self.style == "bass" else "harmony"

    @property
    def program(self) -> int:
        return 32 if self.style == "bass" else 0

    @property
    def instrument(self) -> str:
        return "acoustic_bass" if self.style == "bass" else "acoustic_grand_piano"


def parse_chord(symbol: str) -> Chord:
    """Parse major, minor, dominant/major/minor seventh chords, or a rest."""
    text = symbol.strip()
    if text.upper() in _RESTS:
        return Chord(text, None)
    match = _CHORD.fullmatch(text)
    if not match:
        raise ValueError(
            f"Unsupported chord {symbol!r}; use major, minor, seventh, or N.C."
        )
    letter, accidental, quality = match.groups()
    root = _PITCH_CLASSES[(letter + accidental).upper()]
    suffix = (quality or "").lower()
    if suffix in {"maj7", "major7"}:
        intervals = (0, 4, 7, 11)
    elif suffix in {"m7", "min7", "minor7"}:
        intervals = (0, 3, 7, 10)
    elif suffix == "7":
        intervals = (0, 4, 7, 10)
    elif suffix in {"m", "min", "minor"}:
        intervals = (0, 3, 7)
    else:
        intervals = (0, 4, 7)
    return Chord(text, root, intervals)


def parse_progression(chords: str | Iterable[str]) -> tuple[Chord, ...]:
    """Parse whitespace/comma/semicolon separated symbols; ``|`` is a separator."""
    if isinstance(chords, str):
        tokens = re.split(r"[\s|,;]+", chords.strip())
    else:
        tokens = list(chords)
    parsed = tuple(parse_chord(str(token).strip()) for token in tokens if str(token).strip())
    if not parsed:
        raise ValueError("Enter at least one chord or N.C.")
    if len(parsed) > 128:
        raise ValueError("A progression can contain at most 128 chords.")
    return parsed


def _meter_beats(meter: str) -> float:
    match = re.fullmatch(r"(\d{1,2})/(\d{1,2})", meter.strip())
    if not match:
        raise ValueError("Meter must look like 4/4 or 6/8.")
    numerator, denominator = map(int, match.groups())
    if not 1 <= numerator <= 16 or denominator not in _METER_UNITS:
        raise ValueError("Meter must have 1–16 beats and a denominator of 1, 2, 4, 8, or 16.")
    return numerator * 4 / denominator


def generate_accompaniment(
    chords: str | Iterable[str],
    style: Style = "block",
    *,
    bpm: int = 100,
    meter: str = "4/4",
    bars_per_chord: int = 1,
    register: int = 0,
    density: int = 2,
) -> Accompaniment:
    """Generate one piano or bass part, with beat positions suitable for a score track.

    ``register`` shifts the default voicing by octaves (-2 through +2). ``density``
    sets chord attacks per bar for block/bass, or notes per beat for broken piano.
    """
    if style not in ("block", "broken", "bass"):
        raise ValueError("style must be 'block', 'broken', or 'bass'")
    if isinstance(bpm, bool) or not isinstance(bpm, int) or not 40 <= bpm <= 240:
        raise ValueError("bpm must be an integer between 40 and 240")
    if isinstance(bars_per_chord, bool) or not isinstance(bars_per_chord, int) or not 1 <= bars_per_chord <= 8:
        raise ValueError("bars_per_chord must be an integer from 1 to 8")
    if isinstance(register, bool) or not isinstance(register, int) or not -2 <= register <= 2:
        raise ValueError("register must be an octave shift from -2 to 2")
    if isinstance(density, bool) or not isinstance(density, int) or not 1 <= density <= 4:
        raise ValueError("density must be an integer from 1 to 4")

    parsed = parse_progression(chords)
    beats_per_bar = _meter_beats(meter)
    total_beats = len(parsed) * bars_per_chord * beats_per_bar
    if total_beats > MAX_BEATS:
        raise ValueError(f"Progression exceeds the {MAX_BEATS}-beat composition timeline.")

    notes: list[Note] = []
    octave_shift = register * 12
    for chord_index, chord in enumerate(parsed):
        if chord.root is None:
            continue
        chord_start = chord_index * bars_per_chord * beats_per_bar
        chord_tones = tuple(60 + chord.root + interval + octave_shift for interval in chord.intervals)
        for bar_index in range(bars_per_chord):
            bar_start = chord_start + bar_index * beats_per_bar
            if style == "broken":
                event_count = max(1, round(beats_per_bar * density))
                step = beats_per_bar / event_count
                duration = step * 0.88
                for event in range(event_count):
                    pitch = chord_tones[event % len(chord_tones)]
                    notes.append(Note(pitch, bar_start + event * step, duration, 76 if event else 88))
            elif style == "bass":
                root = 36 + chord.root + octave_shift
                step = beats_per_bar / density
                duration = step * 0.88
                for event in range(density):
                    notes.append(Note(root, bar_start + event * step, duration, 92 if event == 0 else 78))
            else:
                step = beats_per_bar / density
                duration = step * 0.92
                for event in range(density):
                    notes.extend(Note(pitch, bar_start + event * step, duration, 84 if event == 0 else 72)
                                 for pitch in chord_tones)

    if any(note.pitch < 0 or note.pitch > 127 for note in notes):
        raise ValueError("Register shifts a generated note outside the MIDI pitch range.")
    return Accompaniment(parsed, style, bpm, meter.strip(), bars_per_chord, register, density,
                         tuple(notes), total_beats)
