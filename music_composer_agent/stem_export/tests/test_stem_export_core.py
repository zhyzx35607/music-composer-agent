from __future__ import annotations

import copy
import io
import wave
from pathlib import Path

from music_composer_agent.audio_preview_export.core import render_wav
from music_composer_agent.stem_export import render_stems, write_stems


def _score() -> dict:
    return {
        "title": "雨后小径",
        "tempo_bpm": 120,
        "total_beats": 4,
        "tracks": [
            {
                "name": "旋律",
                "role": "melody",
                "program": 0,
                "notes": [
                    {"pitch": 60, "start": 0, "duration": 1, "velocity": 100},
                ],
            },
            {
                "name": "低音",
                "role": "bass",
                "program": 32,
                "notes": [
                    {"pitch": 48, "start": 1, "duration": 1, "velocity": 100},
                ],
            },
        ],
    }


def _read_wav(audio: bytes) -> tuple[wave._wave_params, bytes]:
    with wave.open(io.BytesIO(audio), "rb") as rendered:
        params = rendered.getparams()
        frames = rendered.readframes(rendered.getnframes())
    return params, frames


def test_render_stems_returns_isolated_equal_length_pcm_wavs() -> None:
    score = _score()
    before = copy.deepcopy(score)

    stems = render_stems(score)

    assert [(stem.track_index, stem.track_name, stem.filename) for stem in stems] == [
        (0, "旋律", "雨后小径-旋律.wav"),
        (1, "低音", "雨后小径-低音.wav"),
    ]
    rendered = [_read_wav(stem.audio) for stem in stems]
    assert all(params.nchannels == 1 for params, _ in rendered)
    assert all(params.sampwidth == 2 for params, _ in rendered)
    assert all(params.framerate == 22_050 for params, _ in rendered)
    assert len({params.nframes for params, _ in rendered}) == 1
    assert abs(rendered[0][0].nframes / rendered[0][0].framerate - 2.35) < 0.001
    assert all(any(frames) for _, frames in rendered)
    assert stems[0].audio != stems[1].audio
    assert score == before

    for index, stem in enumerate(stems):
        expected_score = dict(score)
        expected_score["tracks"] = [score["tracks"][index]]
        expected_score["total_beats"] = 4
        assert stem.audio == render_wav(expected_score)


def test_render_stems_keeps_empty_tracks_silent_and_full_length() -> None:
    score = _score()
    score["tracks"].insert(1, {"name": "空轨道", "notes": []})

    stems = render_stems(score)

    assert [stem.track_name for stem in stems] == ["旋律", "空轨道", "低音"]
    rendered = [_read_wav(stem.audio) for stem in stems]
    assert len({params.nframes for params, _ in rendered}) == 1
    assert rendered[1][1] == b"\x00" * len(rendered[1][1])
    assert all(any(frames) for _, frames in (rendered[0], rendered[2]))


def test_render_stems_sanitizes_names_and_disambiguates_collisions() -> None:
    score = {
        "title": "???",
        "tempo_bpm": 120,
        "total_beats": 1,
        "tracks": [
            {"name": "A/B", "notes": [{"pitch": 60, "start": 0, "duration": 1, "velocity": 100}]},
            {"name": "A B", "notes": [{"pitch": 64, "start": 0, "duration": 1, "velocity": 100}]},
            {"name": "a-b", "notes": [{"pitch": 67, "start": 0, "duration": 1, "velocity": 100}]},
        ],
    }

    stems = render_stems(score)

    assert [stem.filename for stem in stems] == [
        "作品-A-B.wav",
        "作品-A-B-2.wav",
        "作品-a-b-3.wav",
    ]
    assert len({stem.filename.casefold() for stem in stems}) == len(stems)
    assert all("/" not in stem.filename and "\\" not in stem.filename for stem in stems)


def test_write_stems_creates_directory_and_returns_written_paths(tmp_path: Path) -> None:
    score = _score()
    destination = tmp_path / "nested" / "stems"

    paths = write_stems(score, destination)

    assert paths == [destination / "雨后小径-旋律.wav", destination / "雨后小径-低音.wav"]
    assert all(path.is_file() for path in paths)
    assert [path.read_bytes() for path in paths] == [stem.audio for stem in render_stems(score)]
