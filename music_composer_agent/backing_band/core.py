"""Arrange a monophonic MIDI melody with deterministic bass, chords, and drums."""

from __future__ import annotations

import math
import re
import sys
import wave
from array import array
from collections.abc import Iterable
from copy import deepcopy
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from music_composer_agent.melody_variations.core import (
    MidiEvent,
    MidiFile,
    MidiTrack,
    read_midi,
    write_midi,
)
from music_composer_agent.melody_variations.core import (
    Note as MidiNote,
)

Style = Literal["pop", "rock", "swing"]
TICKS_PER_BEAT = 480
SAMPLE_RATE = 22_050
CHORD_PATTERN = re.compile(r"^([A-Ga-g])([#b]?)(maj(?:or)?|min(?:or)?|m|7)?$")
PITCH_CLASSES = {"C": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
                 "E": 4, "F": 5, "F#": 6, "GB": 6, "G": 7, "G#": 8,
                 "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11}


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
    channel: int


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
    volume: float
    melody: MidiFile
    melody_track: int
    parts: tuple[Part, ...]

    @property
    def bars(self) -> int:
        return len(self.chords)

    @property
    def beats(self) -> int:
        return self.bars * 4


def parse_chord(symbol: str) -> Chord:
    token = symbol.strip()
    if token.upper() in {"-", "NC", "N.C.", "REST", "R"}:
        return Chord(token, None)
    match = CHORD_PATTERN.fullmatch(token)
    if not match:
        raise ValueError(f"Unsupported chord {symbol!r}; use major, minor, dominant 7, or N.C.")
    letter, accidental, quality = match.groups()
    root = PITCH_CLASSES[(letter + accidental).upper()]
    quality = (quality or "").lower()
    intervals = (0, 3, 7) if quality in {"m", "min", "minor"} else (
        (0, 4, 7, 10) if quality == "7" else (0, 4, 7)
    )
    return Chord(token, root, intervals)


def parse_progression(chords: str | Iterable[str]) -> tuple[Chord, ...]:
    tokens = chords.replace("|", " ").split() if isinstance(chords, str) else list(chords)
    parsed = tuple(parse_chord(token.strip(",;")) for token in tokens if token.strip("|,;"))
    if not parsed:
        raise ValueError("Enter at least one chord or rest")
    if len(parsed) > 128:
        raise ValueError("A progression can contain at most 128 bars")
    return parsed


def _make_parts(chords: tuple[Chord, ...], style: Style, volume: float,
                channels: tuple[int, int] = (0, 1)) -> tuple[Part, ...]:
    bass: list[Note] = []
    chords_part: list[Note] = []
    drums: list[Note] = []

    def add(target: list[Note], pitch: int, beat: float, duration: float, velocity: int, channel: int) -> None:
        target.append(Note(pitch, beat, duration, max(1, min(127, round(velocity * volume))), channel))

    for bar, chord in enumerate(chords):
        start = bar * 4
        if chord.root is not None:
            root = 36 + chord.root
            tones = tuple(60 + chord.root + interval for interval in chord.intervals)
            if style == "swing":
                walking = (root, root + chord.intervals[min(1, len(chord.intervals) - 1)], root + 7, root + 9)
                for beat, pitch in enumerate(walking):
                    add(bass, pitch, start + beat, 0.82, 92 if beat == 0 else 76, 0)
                comp = ((0.67, 0.62, 68), (2.67, 0.62, 72))
            elif style == "rock":
                for beat, pitch in ((0, root), (1.5, root), (2, root + 7), (3, root)):
                    add(bass, pitch, start + beat, 0.42, 94, 0)
                comp = tuple((beat, 0.38, 70) for beat in (0.5, 1.5, 2.5, 3.5))
            else:
                for beat, pitch in ((0, root), (2, root + 7)):
                    add(bass, pitch, start + beat, 0.82, 88, 0)
                comp = ((0, 1.75, 72), (2, 1.75, 68))
            for beat, duration, velocity in comp:
                for tone in tones:
                    add(chords_part, tone, start + beat, duration, velocity, 1)

        if style == "swing":
            for beat, pitch, velocity in ((0, 36, 104), (1, 38, 80), (2, 36, 92), (3, 38, 86)):
                add(drums, pitch, start + beat, 0.16, velocity, 9)
            for beat in (0, 2 / 3, 1, 5 / 3, 2, 8 / 3, 3, 11 / 3):
                add(drums, 51, start + beat, 0.12, 65 if beat % 1 == 0 else 48, 9)
        elif style == "rock":
            for beat, pitch, velocity in ((0, 36, 108), (1, 38, 92), (2, 36, 102), (3, 38, 96)):
                add(drums, pitch, start + beat, 0.18, velocity, 9)
            for eighth in range(8):
                add(drums, 42, start + eighth * 0.5, 0.09, 62 if eighth % 2 == 0 else 52, 9)
        else:
            for beat, pitch, velocity in ((0, 36, 104), (1, 38, 88), (2, 36, 98), (3, 38, 88)):
                add(drums, pitch, start + beat, 0.18, velocity, 9)
            for eighth in range(8):
                add(drums, 42, start + eighth * 0.5, 0.09, 62 if eighth % 2 == 0 else 48, 9)

    if volume == 0:
        bass.clear()
        chords_part.clear()
        drums.clear()
    return (Part("Bass", channels[0], 38, tuple(bass)),
            Part("Chords", channels[1], 0, tuple(chords_part)),
            Part("Drums", 9, 0, tuple(drums)))


def _tempo_from_midi(midi: MidiFile) -> int | None:
    for track in midi.tracks:
        for event in track.events:
            raw = event.raw
            if event.tick == 0 and raw.startswith(b"\xff\x51") and len(raw) >= 6:
                size = raw[2]
                if size == 3:
                    micros = int.from_bytes(raw[3:6], "big")
                    if micros:
                        return round(60_000_000 / micros)
    return None


def generate_arrangement(
    melody_path: str | Path,
    chords: str | Iterable[str],
    style: Style = "pop",
    bpm: int | None = None,
    volume: float = 0.8,
    melody_track: int | None = None,
) -> Arrangement:
    """Arrange one chord per 4/4 bar around the selected source melody track."""
    if style not in ("pop", "rock", "swing"):
        raise ValueError("style must be 'pop', 'rock', or 'swing'")
    source = read_midi(melody_path)
    selected_track = source.melody_track_index if melody_track is None else melody_track
    if not 0 <= selected_track < len(source.tracks):
        raise ValueError(f"track must be between 0 and {len(source.tracks) - 1}")
    if not source.tracks[selected_track].notes:
        raise ValueError(f"track {selected_track} contains no complete notes")
    tempo = bpm if bpm is not None else (_tempo_from_midi(source) or 100)
    if not 40 <= tempo <= 240:
        raise ValueError("bpm must be between 40 and 240")
    if not 0 <= volume <= 1:
        raise ValueError("volume must be between 0 and 1")
    progression = parse_progression(chords)
    used_channels = {note.channel for track in source.tracks for note in track.notes}
    available = [channel for channel in range(16) if channel != 9 and channel not in used_channels]
    fallback = [channel for channel in range(16) if channel != 9]
    channels = tuple((available + fallback)[:2])
    return Arrangement(progression, tempo, style, volume, source, selected_track,
                       _make_parts(progression, style, volume, channels))


def _named_event(name: str) -> MidiEvent:
    payload = name.encode("utf-8")
    if len(payload) >= 128:
        raise ValueError("MIDI track name is too long")
    return MidiEvent(0, 0, None, b"", b"\xff\x03" + bytes((len(payload),)) + payload)


def _part_track(part: Part, bpm: int, first: bool = False) -> MidiTrack:
    events = [_named_event(part.name)]
    if part.channel != 9:
        events.append(MidiEvent(0, 1, 0xC0 | part.channel, bytes((part.program,))))
    order = 2
    for note in part.notes:
        start = round(note.start * TICKS_PER_BEAT)
        end = max(start + 1, round((note.start + note.duration) * TICKS_PER_BEAT))
        events.append(MidiEvent(start, order, 0x90 | note.channel, bytes((note.pitch, note.velocity))))
        events.append(MidiEvent(end, order + 1, 0x80 | note.channel, bytes((note.pitch, 0))))
        order += 2
    if first:
        micros = round(60_000_000 / bpm)
        events.append(MidiEvent(0, -1, None, b"", b"\xff\x51\x03" + micros.to_bytes(3, "big")))
        events.append(MidiEvent(0, -2, None, b"", b"\xff\x58\x04\x04\x02\x18\x08"))
    events.append(MidiEvent(0, 1_000_000, None, b"", b"\xff\x2f\x00"))
    events.sort(key=lambda event: (event.tick, event.order))
    return MidiTrack(events)


def write_arrangement_midi(arrangement: Arrangement, path: str | Path) -> Path:
    """Write original MIDI tracks followed by named Bass, Chords, and Drums tracks."""
    source = deepcopy(arrangement.melody)
    # Remove source tempo events so the exported tempo matches playback and WAV.
    for track in source.tracks:
        track.events[:] = [event for event in track.events if not event.raw.startswith(b"\xff\x51")]
    source.format = 1
    source.tracks.extend(_part_track(part, arrangement.bpm, index == 0)
                         for index, part in enumerate(arrangement.parts))
    return write_midi(source, path)


def _event_end(note: MidiNote, division: int, bpm: int) -> tuple[float, float]:
    seconds_per_tick = 60 / (bpm * division)
    return note.start * seconds_per_tick, max(0.025, note.end - note.start) * seconds_per_tick


def _synthesize_note(samples: array, start_frame: int, length: int, pitch: int, velocity: int,
                     channel: int, program: int, seed: int) -> None:
    if start_frame >= len(samples) or length <= 0:
        return
    length = min(length, len(samples) - start_frame)
    amp = (velocity / 127) ** 1.5 * (0.23 if channel == 9 else 0.17)
    frequency = 440 * 2 ** ((pitch - 69) / 12)
    drum = channel == 9
    for offset in range(length):
        t = offset / SAMPLE_RATE
        phase = offset
        if drum and pitch in (35, 36):
            fraction = offset / max(1, length)
            sample = math.sin(2 * math.pi * (120 * t - 42 * t * fraction)) * math.exp(-t * 24)
        elif drum:
            seed = (1664525 * seed + 1013904223) & 0xFFFFFFFF
            noise = seed / 2147483648 - 1
            if pitch in (42, 44, 46, 51, 53, 55, 57, 59):
                sample = noise * (0.65 if pitch == 51 else 0.45) * math.exp(-t * (27 if pitch == 51 else 52))
            else:
                tone = math.sin(2 * math.pi * 185 * t) * 0.45
                sample = (noise * 0.55 + tone) * math.exp(-t * 18)
        else:
            envelope = min(1, offset / max(1, int(SAMPLE_RATE * 0.006))) * math.exp(-t * (1.8 if program == 38 else 2.8))
            fundamental = math.sin(2 * math.pi * frequency * t)
            second = math.sin(2 * math.pi * frequency * 2 * t)
            third = math.sin(2 * math.pi * frequency * 3 * t)
            sample = fundamental * 0.72 + second * 0.20 + third * 0.08
            sample *= envelope
        samples[start_frame + phase] += amp * sample


def write_arrangement_wav(arrangement: Arrangement, path: str | Path) -> Path:
    """Render the source MIDI plus backing parts to mono PCM without external samples."""
    beat_seconds = 60 / arrangement.bpm
    source_notes = [
        (note, track_index)
        for track_index, track in enumerate(arrangement.melody.tracks)
        for note in track.notes
    ]
    backing_notes = [(note, part.program) for part in arrangement.parts for note in part.notes]
    last_beat = max(
        [arrangement.beats]
        + [note.end / arrangement.melody.ticks_per_beat for note, _ in source_notes]
        + [note.start + note.duration for note, _ in backing_notes]
    )
    total_frames = max(1, math.ceil((last_beat * beat_seconds + 0.35) * SAMPLE_RATE))
    samples = array("f", [0.0]) * total_frames

    for note, track_index in source_notes:
        track = arrangement.melody.tracks[track_index]
        start_seconds, duration_seconds = _event_end(note, arrangement.melody.ticks_per_beat, arrangement.bpm)
        start = round(start_seconds * SAMPLE_RATE)
        length = round(duration_seconds * SAMPLE_RATE)
        program = 0
        for event in track.events:
            if event.tick <= note.start and event.status is not None and event.status & 0xF0 == 0xC0:
                program = event.data[0]
        _synthesize_note(samples, start, length, note.pitch, note.velocity, note.channel, program,
                         (note.pitch << 16) ^ note.start ^ track_index)

    for part in arrangement.parts:
        for note in part.notes:
            start = round(note.start * beat_seconds * SAMPLE_RATE)
            length = round(note.duration * beat_seconds * SAMPLE_RATE)
            _synthesize_note(samples, start, length, note.pitch, note.velocity, note.channel, part.program,
                             (note.pitch << 16) ^ start)

    output = Path(path)
    output.parent.mkdir(parents=True, exist_ok=True)
    pcm = array("h", (round(max(-1.0, min(1.0, sample)) * 32767) for sample in samples))
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(output), "wb") as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(SAMPLE_RATE)
        target.writeframes(pcm.tobytes())
    return output


def export_arrangement(
    melody_path: str | Path,
    chords: str | Iterable[str],
    out: str | Path,
    style: Style = "pop",
    bpm: int | None = None,
    volume: float = 0.8,
    melody_track: int | None = None,
) -> tuple[Arrangement, Path, Path]:
    arrangement = generate_arrangement(melody_path, chords, style, bpm, volume, melody_track)
    output = Path(out)
    if output.suffix.lower() in {".mid", ".midi", ".wav"}:
        output = output.with_suffix("")
    midi_path = write_arrangement_midi(arrangement, output.with_suffix(".mid"))
    wav_path = write_arrangement_wav(arrangement, output.with_suffix(".wav"))
    return arrangement, midi_path, wav_path
