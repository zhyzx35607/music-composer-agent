"""Convert the existing MIDI representation into a single melody staff."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from pathlib import Path

from music_composer_agent.melody_variations.core import MidiFile, read_midi

DIVISIONS = 8
MAJOR_KEYS = [
    "Cb",
    "Gb",
    "Db",
    "Ab",
    "Eb",
    "Bb",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F#",
    "C#",
]
MINOR_KEYS = [
    "Ab",
    "Eb",
    "Bb",
    "F",
    "C",
    "G",
    "D",
    "A",
    "E",
    "B",
    "F#",
    "C#",
    "G#",
    "D#",
    "A#",
]
SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
DURATIONS = [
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
]


@dataclass
class NotationNote:
    pitch: int | None
    offset: int
    duration: int
    type: str
    dotted: bool = False
    tie_start: bool = False
    tie_stop: bool = False


@dataclass
class Measure:
    number: int
    notes: list[NotationNote] = field(default_factory=list)
    chords: list[tuple[int, str]] = field(default_factory=list)
    section: str = ""


@dataclass
class LeadSheet:
    title: str
    composer: str
    key: str
    fifths: int
    mode: str
    tempo: float
    numerator: int
    denominator: int
    measures: list[Measure]
    source: str
    track: int
    quantize: int

    @property
    def measure_duration(self) -> int:
        return self.numerator * DIVISIONS * 4 // self.denominator

    @property
    def time_signature(self) -> str:
        return f"{self.numerator}/{self.denominator}"


def parse_key(key: str) -> tuple[str, int, str]:
    match = re.fullmatch(
        r"([A-Ga-g])([#b♯♭]?)(?:\s*(major|minor|maj|min|m))?", key.strip()
    )
    if not match:
        raise ValueError(
            "Use a major or minor key such as C major, Bb major or F# minor"
        )
    root = match[1].upper() + match[2].replace("♯", "#").replace("♭", "b")
    mode = "minor" if match[3] in ("minor", "min", "m") else "major"
    keys = MINOR_KEYS if mode == "minor" else MAJOR_KEYS
    if root not in keys:
        raise ValueError(f"Unsupported key signature {key!r}")
    return f"{root} {mode}", keys.index(root) - 7, mode


def pitch_spelling(pitch: int, fifths: int) -> tuple[str, int, int]:
    """Prefer the diatonic spelling required by the selected key signature."""
    alterations = dict.fromkeys("CDEFGAB", 0)
    for step in "FCGDAEB"[:fifths] if fifths >= 0 else "BEADGCF"[:-fifths]:
        alterations[step] = 1 if fifths >= 0 else -1
    for step, natural in zip("CDEFGAB", (0, 2, 4, 5, 7, 9, 11)):
        if (natural + alterations[step]) % 12 == pitch % 12:
            return (
                step,
                alterations[step],
                (pitch - natural - alterations[step]) // 12 - 1,
            )
    name = (FLAT_NAMES if fifths < 0 else SHARP_NAMES)[pitch % 12]
    return name[0], -1 if "b" in name else int("#" in name), pitch // 12 - 1


def _metadata(midi: MidiFile) -> list[tuple[int, int, bytes]]:
    result = []
    for track in midi.tracks:
        for event in track.events:
            if event.raw[:1] != b"\xff":
                continue
            cursor = 2
            while event.raw[cursor] & 0x80:
                cursor += 1
            result.append((event.tick, event.raw[1], event.raw[cursor + 1 :]))
    return sorted(result, key=lambda item: item[0])


def _chord_label(text: str) -> str | None:
    text = re.sub(
        r"^(?:chord|harmony)\s*[:=]\s*", "", text.strip(), flags=re.IGNORECASE
    )
    if text == "N.C." or re.fullmatch(
        r"[A-G][#b]?(?:m(?:aj)?7?|dim7?|aug|sus[24]|[2679]|maj7)?(?:/[A-G][#b]?)?", text
    ):
        return text
    return None


def _infer_chord(midi: MidiFile, start: int, end: int, fifths: int, mode: str) -> str:
    weights = [0.0] * 12
    for track in midi.tracks:
        for note in track.notes:
            if note.channel != 9:
                weights[note.pitch % 12] += max(
                    0, min(end, note.end) - max(start, note.start)
                )
    if not sum(weights):
        return "N.C."
    tonic_name = (MINOR_KEYS if mode == "minor" else MAJOR_KEYS)[fifths + 7]
    tonic = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[tonic_name[0]]
    tonic += 1 if "#" in tonic_name else -1 if "b" in tonic_name else 0
    tonic %= 12
    scale = (0, 2, 3, 5, 7, 8, 10) if mode == "minor" else (0, 2, 4, 5, 7, 9, 11)
    diatonic = {(tonic + degree) % 12 for degree in scale}
    candidates = []
    for root in range(12):
        for suffix, intervals in (
            ("", (0, 4, 7)),
            ("m", (0, 3, 7)),
            ("dim", (0, 3, 6)),
        ):
            tones = {(root + interval) % 12 for interval in intervals}
            coverage = sum(weights[tone] for tone in tones)
            evidence = sum(weights[tone] > 0 for tone in tones)
            score = (
                coverage / sum(weights)
                + evidence * 0.12
                + weights[root] / sum(weights) * 0.05
            )
            score += 0.08 if tones <= diatonic else 0
            score += 0.015 if root == tonic else 0
            candidates.append((score, root, suffix))
    _, root, suffix = max(candidates)
    step, alter, _ = pitch_spelling(root + 60, fifths)
    return step + ({-1: "b", 0: "", 1: "#"}[alter]) + suffix


def read_lead_sheet(
    source: str | Path,
    *,
    track: int | None = None,
    key: str | None = None,
    title: str | None = None,
    composer: str = "",
    quantize: int = 16,
    sections: dict[int, str] | None = None,
) -> LeadSheet:
    """Read format 0/1 MIDI, quantize and take the highest voice at each onset.

    Polyphonic melody notes are reduced to one voice. Other pitched tracks are
    retained as evidence for one inferred chord per measure. MIDI chord text
    overrides inference and marker events supply section labels.
    """
    if quantize not in (4, 8, 16, 32):
        raise ValueError("quantize must be 4, 8, 16 or 32")
    midi = read_midi(source)
    candidates = [
        index
        for index, item in enumerate(midi.tracks)
        if any(note.channel != 9 for note in item.notes)
    ]
    if not candidates:
        raise ValueError("MIDI file contains no pitched melody notes")
    if track is None:
        track = next(
            (
                index
                for index in candidates
                if re.search(r"melody|lead", midi.tracks[index].name, re.IGNORECASE)
            ),
            candidates[0],
        )
    if not 0 <= track < len(midi.tracks):
        raise ValueError(f"track must be between 0 and {len(midi.tracks) - 1}")
    notes = [
        note
        for note in midi.tracks[track].notes
        if note.channel != 9 and note.end > note.start
    ]
    if not notes:
        raise ValueError(f"Track {track} contains no pitched melody notes")
    metadata = _metadata(midi)
    tempo, numerator, denominator, midi_key, midi_title = 120.0, 4, 4, "C major", ""
    markers: list[tuple[int, str]] = []
    chord_events: list[tuple[int, str]] = []
    for tick, kind, payload in metadata:
        if kind == 0x51 and len(payload) == 3 and tick == 0:
            microseconds = int.from_bytes(payload, "big")
            if microseconds:
                tempo = 60_000_000 / microseconds
        elif kind == 0x58 and len(payload) >= 2:
            if tick and (payload[0], 2 ** payload[1]) != (numerator, denominator):
                raise ValueError(
                    "Export a constant-meter MIDI passage before creating a lead sheet"
                )
            numerator, denominator = payload[0], 2 ** payload[1]
        elif kind == 0x59 and len(payload) == 2 and tick == 0:
            fifths = int.from_bytes(payload[:1], "big", signed=True)
            if -7 <= fifths <= 7:
                midi_key = f"{(MINOR_KEYS if payload[1] else MAJOR_KEYS)[fifths + 7]} {'minor' if payload[1] else 'major'}"
        elif kind in (1, 3, 5, 6):
            text = payload.decode("utf-8", errors="replace").strip()
            chord = _chord_label(text) if kind in (1, 5, 6) else None
            if chord:
                chord_events.append((tick, chord))
            elif kind == 6:
                markers.append((tick, text))
            elif kind == 3 and tick == 0 and not midi_title:
                midi_title = text
    if numerator < 1 or denominator > 32:
        raise ValueError(
            "Supported meters have a positive numerator and denominator up to 32"
        )
    key_name, fifths, mode = parse_key(key or midi_key)
    bar = numerator * DIVISIONS * 4 // denominator
    grid = DIVISIONS * 4 // quantize
    quantized = {}
    for note in notes:
        start = (
            math.floor(note.start / midi.ticks_per_beat * DIVISIONS / grid + 0.5) * grid
        )
        end = max(
            start + grid,
            math.floor(note.end / midi.ticks_per_beat * DIVISIONS / grid + 0.5) * grid,
        )
        if start not in quantized or note.pitch > quantized[start][1]:
            quantized[start] = (end, note.pitch)
    starts = sorted(quantized)
    spans = []
    cursor = 0
    for index, start in enumerate(starts):
        end, pitch = quantized[start]
        if index + 1 < len(starts):
            end = min(end, starts[index + 1])
        if start > cursor:
            spans.append((cursor, start, None))
        spans.append((start, end, pitch))
        cursor = end
    total = math.ceil(cursor / bar) * bar
    if total > cursor:
        spans.append((cursor, total, None))
    measures = [Measure(number + 1) for number in range(total // bar)]
    for start, end, pitch in spans:
        position = start
        while position < end:
            remaining = min(end - position, bar - position % bar)
            duration, note_type, dotted = next(
                item for item in DURATIONS if item[0] <= remaining
            )
            measures[position // bar].notes.append(
                NotationNote(
                    pitch,
                    position % bar,
                    duration,
                    note_type,
                    dotted,
                    pitch is not None and position + duration < end,
                    pitch is not None and position > start,
                )
            )
            position += duration
    for measure in measures:
        start = (measure.number - 1) * bar
        measure.chords = [
            (round(tick / midi.ticks_per_beat * DIVISIONS) - start, label)
            for tick, label in chord_events
            if start <= tick / midi.ticks_per_beat * DIVISIONS < start + bar
        ]
        if not measure.chords:
            measure.chords = [
                (
                    0,
                    _infer_chord(
                        midi,
                        round(start / DIVISIONS * midi.ticks_per_beat),
                        round((start + bar) / DIVISIONS * midi.ticks_per_beat),
                        fifths,
                        mode,
                    ),
                )
            ]
    for tick, label in markers:
        index = round(tick / midi.ticks_per_beat * DIVISIONS) // bar
        if index < len(measures):
            measures[index].section = label
    for number, label in (sections or {}).items():
        if not 1 <= number <= len(measures):
            raise ValueError(f"Section measure {number} is outside the score")
        measures[number - 1].section = label
    if not any(measure.section for measure in measures):
        measures[0].section = "A"
    return LeadSheet(
        title or midi_title or Path(source).stem,
        composer,
        key_name,
        fifths,
        mode,
        tempo,
        numerator,
        denominator,
        measures,
        Path(source).name,
        track,
        quantize,
    )
