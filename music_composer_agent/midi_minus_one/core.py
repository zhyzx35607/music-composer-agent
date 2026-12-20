"""Inspect MIDI tracks and export minus-one arrangements."""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import (
    MidiFile,
    Track,
    read_smf,
    write_smf,
)
from music_composer_agent.midi_import import inspect_midi

MidiSource = bytes | bytearray | memoryview | str | Path


def _source_bytes(source: MidiSource) -> bytes:
    if isinstance(source, (str, Path)):
        return Path(source).read_bytes()
    if isinstance(source, (bytes, bytearray, memoryview)):
        return bytes(source)
    raise TypeError("MIDI 输入必须是文件路径或字节数据")


def _track_name(track: Track, index: int) -> str:
    for event in sorted(track.events, key=lambda item: (item.tick, item.order)):
        if event.kind == "meta" and event.meta_type == 0x03:
            name = event.payload.decode("utf-8", errors="replace").replace("\0", "").strip()
            if name:
                return name
    return f"轨道 {index + 1}"


def _track_descriptors(midi: MidiFile, source: bytes) -> list[dict[str, object]]:
    inspected = inspect_midi(source)["tracks"]
    by_track: dict[int, list[dict[str, Any]]] = {}
    for descriptor in inspected:
        by_track.setdefault(descriptor["track_index"], []).append(descriptor)

    tracks: list[dict[str, object]] = []
    for index, track in enumerate(midi.tracks):
        channels = by_track.get(index, [])
        instruments = list(dict.fromkeys(item["instrument"] for item in channels))
        tracks.append({
            "track_index": index,
            "name": _track_name(track, index),
            "instrument": ", ".join(instruments) if instruments else "piano",
            "note_count": sum(item["note_count"] for item in channels),
        })
    return tracks


def inspect_tracks(source: MidiSource) -> list[dict[str, object]]:
    """Return a descriptor for each physical SMF track, including empty tracks."""
    data = _source_bytes(source)
    midi = read_smf(data)
    return _track_descriptors(midi, data)


def _validated_indices(track_indices: Iterable[int], track_count: int) -> set[int]:
    if isinstance(track_indices, (str, bytes, bytearray)) or not isinstance(track_indices, Iterable):
        raise TypeError("轨道编号必须是整数序列")

    selected: set[int] = set()
    for index in track_indices:
        if isinstance(index, bool) or not isinstance(index, int):
            raise TypeError("轨道编号必须是整数")
        if index < 0 or index >= track_count:
            raise ValueError(f"轨道编号 {index} 超出范围 0 到 {track_count - 1}")
        if index in selected:
            raise ValueError(f"轨道编号 {index} 重复")
        selected.add(index)
    return selected


def _same_source_and_destination(source: MidiSource, destination: Path) -> bool:
    if not isinstance(source, (str, Path)):
        return False
    source_path = Path(source)
    try:
        if source_path.resolve() == destination.resolve():
            return True
        return source_path.samefile(destination)
    except OSError:
        return False


def _is_note_message(event: Any) -> bool:
    return event.kind == "midi" and event.status & 0xF0 in (0x80, 0x90)


def export_minus_one(
    source: MidiSource,
    destination: str | Path,
    track_indices: Iterable[int],
) -> list[dict[str, object]]:
    """Write an SMF with note messages removed from the selected physical tracks."""
    if not isinstance(destination, (str, Path)):
        raise TypeError("目标文件必须是路径")
    output = Path(destination)
    if _same_source_and_destination(source, output):
        raise ValueError("源文件和目标文件不能相同")

    data = _source_bytes(source)
    midi = read_smf(data)
    selected = _validated_indices(track_indices, len(midi.tracks))
    descriptors = _track_descriptors(midi, data)

    for index in selected:
        track = midi.tracks[index]
        track.events = [event for event in track.events if not _is_note_message(event)]

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(write_smf(midi))
    return [descriptor.copy() for descriptor in descriptors if descriptor["track_index"] in selected]
