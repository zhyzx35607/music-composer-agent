from __future__ import annotations

import json
import shutil
import subprocess
import wave
from pathlib import Path

import pytest

from music_composer_agent.audio_export import write_audio


def _example() -> dict:
    repository = Path(__file__).resolve().parents[3]
    return json.loads((repository / "examples/track_mix/after-rain.music.json").read_text(encoding="utf-8"))


def test_exports_full_and_selected_wav_ranges(tmp_path: Path) -> None:
    score = _example()
    full = write_audio(score, tmp_path / "完整作品.wav")
    loop = write_audio(score, tmp_path / "循环片段.wav", start_seconds=1, end_seconds=3)

    with wave.open(str(full), "rb") as audio:
        assert audio.getframerate() == 22_050
        assert abs(audio.getnframes() / audio.getframerate() - 10.7848) < 0.001
        assert any(audio.readframes(audio.getnframes()))
    with wave.open(str(loop), "rb") as audio:
        assert abs(audio.getnframes() / audio.getframerate() - 2.35) < 0.001


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="需要 FFmpeg 验证 MP3 编码和解码")
def test_exports_decodable_mp3(tmp_path: Path) -> None:
    destination = write_audio(_example(), tmp_path / "循环片段.mp3", start_seconds=1, end_seconds=3)
    assert destination.read_bytes().startswith(b"ID3")
    decoded = subprocess.run(
        [shutil.which("ffmpeg") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(destination), "-f", "null", "-"],
        capture_output=True,
        check=False,
    )
    assert decoded.returncode == 0, decoded.stderr.decode("utf-8", errors="replace")
