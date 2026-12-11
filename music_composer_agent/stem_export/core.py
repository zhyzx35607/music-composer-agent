"""将作品中的每条音轨分别渲染为同格式、同长度的 WAV 文件。"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from music_composer_agent.audio_preview_export.core import _composition, render_wav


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
