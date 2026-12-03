"""Small Standard MIDI reader and deterministic melody transformations."""

from __future__ import annotations

import struct
from collections import defaultdict, deque
from dataclasses import dataclass, field
from pathlib import Path


@dataclass
class MidiEvent:
    tick: int
    order: int
    status: int | None
    data: bytes
    raw: bytes = b""
    note_id: int | None = None
    is_note_on: bool = False

    def encode(self) -> bytes:
        if self.status is not None:
            return bytes((self.status,)) + self.data
        return self.raw


@dataclass
class Note:
    pitch: int
    start: int
    end: int
    velocity: int
    channel: int
    on_event: MidiEvent
    off_event: MidiEvent


@dataclass
class MidiTrack:
    events: list[MidiEvent]
    notes: list[Note] = field(default_factory=list)
    name: str = ""


@dataclass
class MidiFile:
    format: int
    ticks_per_beat: int
    tracks: list[MidiTrack]
    melody_track_index: int


@dataclass
class Variation:
    name: str
    description: str
    filename: str
    midi: MidiFile
    changes: int
    track_index: int
    edits: dict[int, tuple[int, int, int] | None]


def _read_vlq(data: bytes, offset: int) -> tuple[int, int]:
    value = 0
    while True:
        if offset >= len(data):
            raise ValueError("Unexpected end of MIDI variable-length value")
        byte = data[offset]
        offset += 1
        value = (value << 7) | (byte & 0x7F)
        if byte < 0x80:
            return value, offset


def _write_vlq(value: int) -> bytes:
    if value < 0 or value > 0x0FFFFFFF:
        raise ValueError("MIDI delta time is outside the supported range")
    encoded = [value & 0x7F]
    value >>= 7
    while value:
        encoded.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(encoded)


def read_midi(path: str | Path) -> MidiFile:
    """Read notes and events from format 0 or 1 Standard MIDI Files."""
    source = Path(path).read_bytes()
    if len(source) < 14 or source[:4] != b"MThd":
        raise ValueError("Input is not a Standard MIDI file")
    header_size = int.from_bytes(source[4:8], "big")
    if header_size < 6 or len(source) < 8 + header_size:
        raise ValueError("Invalid MIDI header")
    midi_format, track_count, division = struct.unpack(">HHH", source[8:14])
    if midi_format not in (0, 1):
        raise ValueError("Only MIDI formats 0 and 1 are supported")
    if division & 0x8000 or division == 0:
        raise ValueError("SMPTE time division is not supported")

    tracks: list[MidiTrack] = []
    offset = 8 + header_size
    while offset + 8 <= len(source) and len(tracks) < track_count:
        chunk_type = source[offset : offset + 4]
        chunk_size = int.from_bytes(source[offset + 4 : offset + 8], "big")
        offset += 8
        chunk = source[offset : offset + chunk_size]
        if len(chunk) != chunk_size:
            raise ValueError("Truncated MIDI track")
        offset += chunk_size
        if chunk_type == b"MTrk":
            tracks.append(_read_track(chunk))
    if len(tracks) != track_count:
        raise ValueError("MIDI header track count does not match its track chunks")
    if not tracks:
        raise ValueError("MIDI file has no tracks")
    melody_track_index = next((index for index, track in enumerate(tracks) if track.notes), -1)
    if melody_track_index < 0:
        raise ValueError("MIDI file contains no complete notes")
    return MidiFile(midi_format, division, tracks, melody_track_index)


def _read_track(data: bytes) -> MidiTrack:
    events: list[MidiEvent] = []
    tick = 0
    offset = 0
    running_status: int | None = None
    track_name = ""
    while offset < len(data):
        delta, offset = _read_vlq(data, offset)
        tick += delta
        if offset >= len(data):
            raise ValueError("Truncated MIDI event")
        first = data[offset]
        if first < 0x80:
            if running_status is None:
                raise ValueError("MIDI event uses running status without a channel status")
            status = running_status
        else:
            status = first
            offset += 1
            if 0x80 <= status < 0xF0:
                running_status = status
            elif status != 0xFF:
                running_status = None

        if status == 0xFF:
            if offset >= len(data):
                raise ValueError("Truncated MIDI meta event")
            meta_type = data[offset]
            length, offset = _read_vlq(data, offset + 1)
            payload = data[offset : offset + length]
            if len(payload) != length:
                raise ValueError("Truncated MIDI meta payload")
            offset += length
            event = MidiEvent(tick, len(events), None, b"", b"\xff" + bytes((meta_type,)) + _write_vlq(length) + payload)
            if meta_type == 0x03:
                try:
                    track_name = payload.decode("utf-8")
                except UnicodeDecodeError:
                    track_name = payload.decode("latin-1")
        elif status in (0xF0, 0xF7):
            length, offset = _read_vlq(data, offset)
            payload = data[offset : offset + length]
            if len(payload) != length:
                raise ValueError("Truncated MIDI system-exclusive payload")
            offset += length
            event = MidiEvent(tick, len(events), None, b"", bytes((status,)) + _write_vlq(length) + payload)
        else:
            kind = status & 0xF0
            width = 1 if kind in (0xC0, 0xD0) else 2
            if offset + width > len(data):
                raise ValueError("Truncated MIDI channel event")
            payload = data[offset : offset + width]
            offset += width
            event = MidiEvent(tick, len(events), status, payload)
        events.append(event)

    # Pair note-ons and note-offs per channel and pitch, preserving overlaps.
    open_notes: dict[tuple[int, int], deque[MidiEvent]] = defaultdict(deque)
    notes: list[Note] = []
    for event in events:
        if event.status is None:
            continue
        kind = event.status & 0xF0
        channel = event.status & 0x0F
        pitch, velocity = event.data[0], event.data[1] if len(event.data) > 1 else 0
        if kind == 0x90 and velocity > 0:
            open_notes[(channel, pitch)].append(event)
        elif kind in (0x80, 0x90):
            waiting = open_notes[(channel, pitch)]
            if waiting:
                on_event = waiting.popleft()
                note_id = len(notes)
                on_event.note_id = note_id
                on_event.is_note_on = True
                event.note_id = note_id
                notes.append(Note(pitch, on_event.tick, event.tick, on_event.data[1], channel, on_event, event))
    return MidiTrack(events, notes, locals().get("track_name", ""))


def write_midi(midi: MidiFile, path: str | Path, selected_track: int | None = None,
               edits: dict[int, tuple[int, int, int] | None] | None = None) -> Path:
    """Write parsed events, optionally replacing selected-track note start, pitch, and end."""
    output = Path(path)
    output.parent.mkdir(parents=True, exist_ok=True)
    if edits is None:
        edits = {}
    chunks = []
    for track_index, track in enumerate(midi.tracks):
        events: list[tuple[int, int, bytes]] = []
        for event in track.events:
            tick = event.tick
            encoded = event.encode()
            if track_index == selected_track and event.note_id is not None and edits is not None:
                change = edits.get(event.note_id, (event.tick, track.notes[event.note_id].pitch, track.notes[event.note_id].end))
                if change is None:
                    continue
                note_start, pitch, note_end = change
                tick = note_start if event.is_note_on else note_end
                encoded = bytes((event.status, pitch)) + event.data[1:]
            events.append((tick, event.order, encoded))
        last_event_tick = max((tick for tick, _, data in events if data != b"\xff\x2f\x00"), default=0)
        events = [
            (max(tick, last_event_tick) if data == b"\xff\x2f\x00" else tick, order, data)
            for tick, order, data in events
        ]
        events.sort(key=lambda item: (item[0], item[1]))
        track_bytes = bytearray()
        previous = 0
        for tick, _, encoded in events:
            track_bytes.extend(_write_vlq(tick - previous))
            track_bytes.extend(encoded)
            previous = tick
        chunks.append(b"MTrk" + struct.pack(">I", len(track_bytes)) + track_bytes)
    header = b"MThd" + struct.pack(">IHHH", 6, midi.format, len(chunks), midi.ticks_per_beat)
    output.write_bytes(header + b"".join(chunks))
    return output


def generate_variations(midi: MidiFile, track_index: int) -> list[Variation]:
    """Return transposed, lightly swung, and rhythmically simplified copies."""
    track = midi.tracks[track_index]
    notes = track.notes
    if not notes:
        raise ValueError(f"Track {track_index} contains no complete notes")

    transpose = {
        index: (note.start, min(127, note.pitch + 2), note.end)
        for index, note in enumerate(notes)
    }
    transpose_count = sum(note.pitch < 127 for note in notes)

    swing = {}
    swing_count = 0
    for index, note in enumerate(notes):
        start = note.start
        end = note.end
        half_beat = midi.ticks_per_beat // 2
        if half_beat and start % midi.ticks_per_beat == half_beat and end - start <= half_beat:
            shift = midi.ticks_per_beat // 6
            start += shift
            end += shift
            swing_count += 1
        swing[index] = (start, note.pitch, end)

    simplify: dict[int, tuple[int, int, int] | None] = {}
    simplified_count = 0
    short_limit = midi.ticks_per_beat // 2
    index = 0
    while index < len(notes):
        note = notes[index]
        duration = note.end - note.start
        if (index + 1 < len(notes) and duration <= short_limit
                and notes[index + 1].end - notes[index + 1].start <= short_limit
                and note.pitch == notes[index + 1].pitch
                and note.end == notes[index + 1].start):
            simplify[index] = (note.start, note.pitch, notes[index + 1].end)
            simplify[index + 1] = None
            simplified_count += 1
            index += 2
            continue
        # Snap small timing imperfections to the nearest eighth note while retaining note length.
        grid = max(1, midi.ticks_per_beat // 2)
        start = round(note.start / grid) * grid
        end = start + max(grid, round(duration / grid) * grid)
        if (start, end) != (note.start, note.end):
            simplified_count += 1
        simplify[index] = (start, note.pitch, end)
        index += 1

    return [
        Variation("Up a step", "Move the melody up two semitones.", "variation-1-transpose-up-2.mid", midi, transpose_count, track_index, transpose),
        Variation("Light swing", "Delay straight offbeat eighth notes by one third of a beat.", "variation-2-light-swing.mid", midi, swing_count, track_index, swing),
        Variation("Simpler rhythm", "Combine repeated eighth notes and smooth timing to an eighth-note grid.", "variation-3-simplified-rhythm.mid", midi, simplified_count, track_index, simplify),
    ]
