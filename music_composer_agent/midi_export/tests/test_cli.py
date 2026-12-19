from __future__ import annotations

import json
from pathlib import Path

import pytest

from music_composer_agent.cli import main


def _write_score(path: Path, *, notes: list[dict[str, int | float]]) -> None:
    score = {
        "title": "测试乐曲",
        "tempo_bpm": 120,
        "time_signature": "4/4",
        "tracks": [{"name": "旋律", "notes": notes}],
    }
    path.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")


def test_top_level_midi_export_writes_standard_midi(tmp_path: Path, capsys) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "nested" / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )

    main(["midi-export", str(source), "--out", str(destination)])

    assert destination.read_bytes().startswith(b"MThd")
    assert "已导出 MIDI" in capsys.readouterr().out


def test_midi_export_reports_empty_score_in_simplified_chinese(
    tmp_path: Path, capsys
) -> None:
    source = tmp_path / "empty.music.json"
    destination = tmp_path / "empty.mid"
    _write_score(source, notes=[])

    with pytest.raises(SystemExit) as exit_info:
        main(["midi-export", str(source), "--out", str(destination)])

    assert exit_info.value.code == 2
    assert "错误：当前作品没有可导出的音符" in capsys.readouterr().err
    assert not destination.exists()
