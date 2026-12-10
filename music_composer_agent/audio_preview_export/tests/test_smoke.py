from __future__ import annotations

import wave
from pathlib import Path

import pytest

from music_composer_agent.cli import main


def test_original_track_mix_exports_playable_wav_with_range_and_accompaniment(tmp_path: Path) -> None:
    repository = Path(__file__).resolve().parents[3]
    score = repository / "examples" / "track_mix" / "after-rain.music.json"
    full_path = tmp_path / "完整作品.wav"
    range_path = tmp_path / "选段.wav"
    melody_only_path = tmp_path / "无伴奏.wav"

    main(["audio-preview-export", str(score), "--out", str(full_path)])
    main([
        "audio-preview-export", str(score), "--out", str(range_path),
        "--start", "1", "--end", "3",
    ])
    main([
        "audio-preview-export", str(score), "--out", str(melody_only_path),
        "--start", "1", "--end", "3", "--no-accompaniment",
    ])

    with wave.open(str(full_path), "rb") as rendered:
        assert rendered.getnchannels() == 1
        assert rendered.getsampwidth() == 2
        assert rendered.getframerate() == 22_050
        assert abs(rendered.getnframes() / rendered.getframerate() - 10.7848) < 0.001
        assert any(rendered.readframes(rendered.getnframes()))

    with wave.open(str(range_path), "rb") as rendered_range:
        assert abs(rendered_range.getnframes() / rendered_range.getframerate() - 2.35) < 0.001
    assert range_path.read_bytes() != melody_only_path.read_bytes()


def test_cli_does_not_overwrite_input_score(tmp_path: Path) -> None:
    repository = Path(__file__).resolve().parents[3]
    source = tmp_path / "source.music.json"
    source.write_bytes((repository / "examples" / "track_mix" / "after-rain.music.json").read_bytes())
    original = source.read_bytes()

    with pytest.raises(SystemExit):
        main(["audio-preview-export", str(source), "--out", str(source)])

    assert source.read_bytes() == original
