"""Reader and writer for Standard MIDI Files (formats 0 and 1).

The codec exposes absolute ticks in memory and converts to and from SMF's
delta-time representation at the file boundary. Payloads for meta and SysEx
events remain opaque.
"""

from __future__ import annotations

from .model import Event, MidiFile, Track

MAX_VLQ = 0x0FFFFFFF


class MidiFormatError(ValueError):
    """Raised when an SMF is malformed or uses an unsupported timing mode."""


def encode_vlq(value: int) -> bytes:
    """Encode a non-negative SMF variable-length quantity (at most 4 bytes)."""

    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_VLQ:
        raise MidiFormatError(f"VLQ value must be between 0 and {MAX_VLQ}")
    encoded = bytearray((value & 0x7F,))
    value >>= 7
    while value:
        encoded.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(encoded)


def decode_vlq(data: bytes | bytearray | memoryview, offset: int = 0) -> tuple[int, int]:
    """Decode one bounded SMF VLQ, returning ``(value, next_offset)``."""

    value = 0
    for count in range(4):
        if offset >= len(data):
            raise MidiFormatError("truncated VLQ")
        byte = data[offset]
        offset += 1
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return value, offset
        if count == 3:
            raise MidiFormatError("VLQ exceeds the SMF four-byte limit")
    raise MidiFormatError("invalid VLQ")


def _u16(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset : offset + 2], "big")


def _u32(data: bytes, offset: int) -> int:
    return int.from_bytes(data[offset : offset + 4], "big")


def _channel_data_length(status: int) -> int:
    high = status & 0xF0
    if 0x80 <= status <= 0xEF:
        return 1 if high in (0xC0, 0xD0) else 2
    raise MidiFormatError(f"unsupported MIDI status byte 0x{status:02x}")


def _read_track(chunk: bytes, track_index: int) -> Track:
    events: list[Event] = []
    pos = 0
    tick = 0
    running_status: int | None = None
    ended = False

    while pos < len(chunk):
        if ended:
            raise MidiFormatError(f"track {track_index}: data follows end-of-track")
        delta, pos = decode_vlq(chunk, pos)
        tick += delta
        if pos >= len(chunk):
            raise MidiFormatError(f"track {track_index}: missing event after delta time")

        first = chunk[pos]
        used_running_status = first < 0x80
        if used_running_status:
            if running_status is None:
                raise MidiFormatError(f"track {track_index}: data byte without running status")
            status = running_status
        else:
            status = first
            pos += 1

        if 0x80 <= status <= 0xEF:
            running_status = status
            data_length = _channel_data_length(status)
            data = bytearray()
            if used_running_status:
                data.append(first)
                pos += 1
            while len(data) < data_length:
                if pos >= len(chunk):
                    raise MidiFormatError(f"track {track_index}: truncated MIDI event")
                value = chunk[pos]
                pos += 1
                if value & 0x80:
                    raise MidiFormatError(f"track {track_index}: status byte in MIDI data")
                data.append(value)
            events.append(Event(tick, "midi", status=status, data=bytes(data), order=len(events)))
            continue

        running_status = None
        if status == 0xFF:
            if pos >= len(chunk):
                raise MidiFormatError(f"track {track_index}: truncated meta event type")
            meta_type = chunk[pos]
            pos += 1
            length, pos = decode_vlq(chunk, pos)
            end = pos + length
            if end > len(chunk):
                raise MidiFormatError(f"track {track_index}: truncated meta payload")
            payload = chunk[pos:end]
            pos = end
            if meta_type == 0x2F:
                if payload:
                    raise MidiFormatError(f"track {track_index}: end-of-track payload must be empty")
                ended = True
            events.append(Event(tick, "meta", meta_type=meta_type, payload=payload, order=len(events)))
            continue

        if status in (0xF0, 0xF7):
            length, pos = decode_vlq(chunk, pos)
            end = pos + length
            if end > len(chunk):
                raise MidiFormatError(f"track {track_index}: truncated SysEx payload")
            payload = chunk[pos:end]
            pos = end
            events.append(Event(tick, "sysex", status=status, payload=payload, order=len(events)))
            continue

        raise MidiFormatError(f"track {track_index}: unsupported system status 0x{status:02x}")

    if not ended:
        # A missing EOT is common in damaged exports. Normalize it here so
        # subsequent writes always produce a valid, self-contained track.
        events.append(Event(tick, "meta", meta_type=0x2F, order=len(events)))
    return Track(events)


def read_smf(data: bytes | bytearray | memoryview) -> MidiFile:
    """Parse an SMF document, rejecting SMPTE timing and format 2."""

    raw = bytes(data)
    if len(raw) < 14 or raw[:4] != b"MThd":
        raise MidiFormatError("missing or truncated MThd header")
    header_length = _u32(raw, 4)
    if header_length < 6 or 8 + header_length > len(raw):
        raise MidiFormatError("invalid MThd header length")
    fmt = _u16(raw, 8)
    track_count = _u16(raw, 10)
    division = _u16(raw, 12)
    if fmt == 2:
        raise MidiFormatError("SMF format 2 is unsupported")
    if fmt not in (0, 1):
        raise MidiFormatError(f"unsupported SMF format {fmt}")
    if division & 0x8000:
        raise MidiFormatError("SMPTE timing division is unsupported; PPQN is required")
    if division == 0:
        raise MidiFormatError("PPQN division must be positive")
    if fmt == 0 and track_count != 1:
        raise MidiFormatError("SMF format 0 must contain exactly one track")
    if fmt == 1 and track_count == 0:
        raise MidiFormatError("SMF format 1 must contain at least one track")

    pos = 8 + header_length
    tracks: list[Track] = []
    for track_index in range(track_count):
        if pos + 8 > len(raw) or raw[pos : pos + 4] != b"MTrk":
            raise MidiFormatError(f"missing MTrk chunk for track {track_index}")
        length = _u32(raw, pos + 4)
        start = pos + 8
        end = start + length
        if end > len(raw):
            raise MidiFormatError(f"truncated MTrk chunk for track {track_index}")
        tracks.append(_read_track(raw[start:end], track_index))
        pos = end
    if pos != len(raw):
        raise MidiFormatError("unexpected bytes after declared track chunks")
    return MidiFile(fmt, division, tracks)


def _validate_event(event: Event, track_index: int) -> None:
    if isinstance(event.tick, bool) or not isinstance(event.tick, int) or event.tick < 0:
        raise MidiFormatError(f"track {track_index}: event tick must be a non-negative integer")
    if isinstance(event.order, bool) or not isinstance(event.order, int) or event.order < 0:
        raise MidiFormatError(f"track {track_index}: event order must be a non-negative integer")
    if event.kind == "midi":
        size = _channel_data_length(event.status)
        if len(event.data) != size or any(not isinstance(b, int) or b < 0 or b > 0x7F for b in event.data):
            raise MidiFormatError(f"track {track_index}: invalid channel event data")
    elif event.kind == "meta":
        if event.meta_type is None or isinstance(event.meta_type, bool) or not 0 <= event.meta_type <= 0xFF:
            raise MidiFormatError(f"track {track_index}: meta event type must be a byte")
        if event.meta_type == 0x2F and event.payload:
            raise MidiFormatError(f"track {track_index}: end-of-track payload must be empty")
    elif event.kind == "sysex":
        if event.status not in (0xF0, 0xF7):
            raise MidiFormatError(f"track {track_index}: SysEx status must be 0xF0 or 0xF7")
    else:
        raise MidiFormatError(f"track {track_index}: unknown event kind {event.kind!r}")
    for field_name, value in (("data", event.data), ("payload", event.payload)):
        if not isinstance(value, bytes):
            raise MidiFormatError(f"track {track_index}: event {field_name} must be bytes")


def _write_track(track: Track, track_index: int) -> bytes:
    indexed_events = list(enumerate(track.events))
    for _, event in indexed_events:
        _validate_event(event, track_index)
    indexed_events.sort(key=lambda pair: (pair[1].tick, pair[1].order, pair[0]))

    eot_events = [(index, event) for index, event in indexed_events if event.kind == "meta" and event.meta_type == 0x2F]
    if len(eot_events) > 1:
        raise MidiFormatError(f"track {track_index}: multiple end-of-track events")
    terminal_tick = max((event.tick for _, event in indexed_events), default=0)
    if eot_events:
        eot_order = max((event.order for _, event in indexed_events), default=0) + 1
        indexed_events = [(i, event) for i, event in indexed_events if not (event.kind == "meta" and event.meta_type == 0x2F)]
        # EOT is structural; place it after all events so time edits cannot
        # accidentally truncate the track at an old terminal position.
        indexed_events.append((len(track.events), Event(terminal_tick, "meta", meta_type=0x2F, order=eot_order)))
    else:
        indexed_events.append((len(track.events), Event(terminal_tick, "meta", meta_type=0x2F, order=2**63 - 1)))
    indexed_events.sort(key=lambda pair: (pair[1].tick, pair[1].order, pair[0]))

    out = bytearray()
    previous_tick = 0
    for _, event in indexed_events:
        if event.tick < previous_tick:
            raise MidiFormatError(f"track {track_index}: events are not ordered by tick")
        out.extend(encode_vlq(event.tick - previous_tick))
        previous_tick = event.tick
        if event.kind == "midi":
            # Emitting explicit statuses is deterministic and avoids carrying
            # running status across opaque events.
            out.append(event.status)
            out.extend(event.data)
        elif event.kind == "meta":
            out.extend((0xFF, event.meta_type))
            out.extend(encode_vlq(len(event.payload)))
            out.extend(event.payload)
        else:
            out.append(event.status)
            out.extend(encode_vlq(len(event.payload)))
            out.extend(event.payload)
    if len(out) > 0xFFFFFFFF:
        raise MidiFormatError(f"track {track_index}: encoded track is too large")
    return bytes(out)


def write_smf(midi: MidiFile) -> bytes:
    """Serialize a format 0 or 1 document using valid bounded delta VLQs."""

    if midi.format == 2:
        raise MidiFormatError("SMF format 2 is unsupported")
    if midi.format not in (0, 1):
        raise MidiFormatError(f"unsupported SMF format {midi.format}")
    if isinstance(midi.division, bool) or not isinstance(midi.division, int) or not 1 <= midi.division <= 0x7FFF:
        raise MidiFormatError("PPQN division must be between 1 and 32767; SMPTE timing is unsupported")
    if not 0 <= len(midi.tracks) <= 0xFFFF:
        raise MidiFormatError("track count exceeds the SMF header limit")
    if midi.format == 0 and len(midi.tracks) != 1:
        raise MidiFormatError("SMF format 0 must contain exactly one track")
    if midi.format == 1 and not midi.tracks:
        raise MidiFormatError("SMF format 1 must contain at least one track")

    chunks: list[bytes] = []
    for index, track in enumerate(midi.tracks):
        payload = _write_track(track, index)
        chunks.append(b"MTrk" + len(payload).to_bytes(4, "big") + payload)
    header = b"MThd" + (6).to_bytes(4, "big")
    header += midi.format.to_bytes(2, "big") + len(midi.tracks).to_bytes(2, "big") + midi.division.to_bytes(2, "big")
    return header + b"".join(chunks)
