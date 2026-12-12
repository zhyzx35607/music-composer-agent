"""Render workstation score data to downloadable WAV or MP3 audio."""

from __future__ import annotations

import shutil
import subprocess
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Literal

from music_composer_agent.audio_preview_export.core import render_wav

AudioFormat = Literal["wav", "mp3"]
_MP3_BITRATES = {"96k", "128k", "160k", "192k", "224k", "256k", "320k"}


def _format(value: str) -> AudioFormat:
    normalized = value.lower().lstrip(".")
    if normalized not in ("wav", "mp3"):
        raise ValueError("音频格式必须是 WAV 或 MP3")
    return normalized  # type: ignore[return-value]


def _encode_mp3(wav: bytes, bitrate: str) -> bytes:
    if bitrate not in _MP3_BITRATES:
        raise ValueError(f"MP3 比特率必须是以下值之一：{', '.join(sorted(_MP3_BITRATES))}")
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise RuntimeError("导出 MP3 需要安装支持 libmp3lame 的 FFmpeg")
    try:
        result = subprocess.run(
            [
                ffmpeg,
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "wav",
                "-i",
                "pipe:0",
                "-codec:a",
                "libmp3lame",
                "-b:a",
                bitrate,
                "-f",
                "mp3",
                "pipe:1",
            ],
            input=wav,
            capture_output=True,
            check=False,
        )
    except OSError as exc:
        raise RuntimeError("无法启动 FFmpeg 导出 MP3") from exc
    if result.returncode:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"FFmpeg 导出 MP3 失败：{detail or '未知错误'}")
    return result.stdout


def render_audio(
    score: Mapping[str, Any],
    *,
    format: AudioFormat | str = "wav",
    include_accompaniment: bool = True,
    start_seconds: float | None = None,
    end_seconds: float | None = None,
    mp3_bitrate: str = "192k",
) -> bytes:
    """Render a composition as WAV or MP3 bytes.

    ``start_seconds`` and ``end_seconds`` select a half-open playback-time range,
    so the same API handles the full composition and a workstation loop selection.
    """
    selected_format = _format(format)
    wav = render_wav(
        score,
        include_accompaniment=include_accompaniment,
        start_seconds=start_seconds,
        end_seconds=end_seconds,
    )
    if selected_format == "wav":
        return wav
    return _encode_mp3(wav, mp3_bitrate)


def write_audio(
    score: Mapping[str, Any],
    destination: str | Path,
    *,
    format: AudioFormat | str | None = None,
    include_accompaniment: bool = True,
    start_seconds: float | None = None,
    end_seconds: float | None = None,
    mp3_bitrate: str = "192k",
) -> Path:
    """Render a WAV or MP3 file, choosing its format from the suffix by default."""
    path = Path(destination)
    selected_format = _format(format or path.suffix)
    if path.suffix and _format(path.suffix) != selected_format:
        raise ValueError("输出文件扩展名与所选音频格式不一致")
    data = render_audio(
        score,
        format=selected_format,
        include_accompaniment=include_accompaniment,
        start_seconds=start_seconds,
        end_seconds=end_seconds,
        mp3_bitrate=mp3_bitrate,
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path
