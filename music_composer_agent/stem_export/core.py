"""将作品中的每条音轨分别渲染为同格式、同长度的 WAV 文件。"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    read_smf,
    write_smf,
)
from music_composer_agent.audio_preview_export.core import _composition, render_wav

_GLOBAL_META_TYPES = frozenset((0x51, 0x54, 0x58, 0x59))


@dataclass(frozen=True)
class StemAudio:
    track_index: int
    track_name: str
    filename: str
    audio: bytes


def _filename_part(value: Any, fallback: str) -> str:
    text = re.sub(r"[^\w-]+", "-", str(value), flags=re.UNICODE).strip(" .-")
    return text[:80] or fallback


def _stem_filenames(score: Mapping[str, Any]) -> list[tuple[str, str]]:
    title = _filename_part(score.get("title") or "作品", "作品")
    tracks = score["tracks"]
    filenames: list[tuple[str, str]] = []
    used: set[str] = set()
    for index, track in enumerate(tracks):
        name = str(track.get("name") or f"轨道{index + 1}")
        safe_name = _filename_part(name, f"轨道{index + 1}")
        base = f"{title}-{safe_name}"
        filename = f"{base}.wav"
        suffix = 2
        while filename.casefold() in used:
            filename = f"{base}-{suffix}.wav"
            suffix += 1
        used.add(filename.casefold())
        filenames.append((name, filename))
    return filenames


def render_stems(score: Mapping[str, Any]) -> list[StemAudio]:
    """渲染每条音轨，所有文件覆盖完整作品并使用 PCM WAV 格式。"""
    if not isinstance(score, Mapping):
        raise TypeError("作品数据必须是 JSON 对象")
    _, tracks, content_end = _composition(score)
    filenames = _stem_filenames(score)
    stem_length = content_end
    rendered: list[StemAudio] = []
    for index, (track, _) in enumerate(tracks):
        stem_score = dict(score)
        stem_score["tracks"] = [track]
        stem_score["total_beats"] = stem_length
        name, filename = filenames[index]
        rendered.append(StemAudio(index, name, filename, render_wav(stem_score)))
    return rendered


def write_stems(score: Mapping[str, Any], directory: str | Path) -> list[Path]:
    """将作品的全部音轨分别保存到目录，并返回生成文件路径。"""
    destination = Path(directory)
    stems = render_stems(score)
    destination.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    for stem in stems:
        path = destination / stem.filename
        path.write_bytes(stem.audio)
        paths.append(path)
    return paths


def export_midi_track(
    source: bytes | bytearray | memoryview | str | Path,
    track_index: int,
) -> bytes:
    """Export one zero-based source track as a single-track Standard MIDI File."""
    if isinstance(source, (str, Path)):
        midi = read_smf(Path(source).read_bytes())
    elif isinstance(source, (bytes, bytearray, memoryview)):
        midi = read_smf(source)
    else:
        raise TypeError("MIDI 输入必须是文件路径或 MIDI 字节数据")

    if isinstance(track_index, bool) or not isinstance(track_index, int):
        raise TypeError("轨道编号必须是整数")
    if not 0 <= track_index < len(midi.tracks):
        raise ValueError(f"轨道编号必须在 0 到 {len(midi.tracks) - 1} 之间")

    selected_events: list[tuple[int, int, int, int, Event]] = []
    sequence = 0
    for source_index, track in enumerate(midi.tracks):
        for event in track.events:
            if event.kind == "meta" and event.meta_type == 0x2F:
                continue
            is_selected = source_index == track_index
            is_global_meta = (
                event.kind == "meta"
                and event.meta_type in _GLOBAL_META_TYPES
            )
            if not is_selected and not is_global_meta:
                continue
            selected_events.append((
                event.tick,
                0 if is_global_meta and not is_selected else 1,
                source_index,
                event.order,
                event,
            ))
            sequence += 1

    selected_events.sort(key=lambda entry: entry[:4])
    events = [
        Event(
            event.tick,
            event.kind,
            status=event.status,
            data=event.data,
            meta_type=event.meta_type,
            payload=event.payload,
            order=order,
        )
        for order, (*_, event) in enumerate(selected_events)
    ]
    selected_track_end = max(
        (
            event.tick
            for event in midi.tracks[track_index].events
            if event.kind == "meta" and event.meta_type == 0x2F
        ),
        default=0,
    )
    terminal_tick = max(
        selected_track_end,
        max((event.tick for event in events), default=0),
    )
    events.append(Event(terminal_tick, "meta", meta_type=0x2F, order=len(events)))
    return write_smf(MidiFile(0, midi.division, [Track(events)]))
