from __future__ import annotations

import json
from pathlib import Path

import pytest

from music_backend.midi_timeline.midi_timeline import read_smf
from music_composer_agent.cli import main


def _write_score(path: Path, *, notes: list[dict[str, int | float]]) -> None:
    score = {
        "title": "测试乐曲",
        "tempo_bpm": 120,
        "time_signature": "4/4",
        "tracks": [{"name": "旋律", "notes": notes}],
    }
    path.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")


def _tempo_events(path: Path) -> list[tuple[int, int]]:
    midi = read_smf(path.read_bytes())
    return [
        (event.tick, int.from_bytes(event.payload, "big"))
        for event in midi.tracks[0].events
        if event.kind == "meta" and event.meta_type == 0x51
    ]


def test_top_level_midi_export_writes_standard_midi(tmp_path: Path, capsys) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "nested" / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )

    main(["midi-export", str(source), "--out", str(destination)])

    assert destination.read_bytes().startswith(b"MThd")
    captured = capsys.readouterr()
    assert "已导出 MIDI" in captured.out
    assert "速度倍率：1 倍" in captured.out
    assert f"输出路径：{destination}" in captured.out
    assert "导出成功不代表已完成听感验收，请试听确认。" in captured.out
    assert not captured.err


def test_midi_export_tempo_ratio_scales_tempo_event(tmp_path: Path, capsys) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )

    main([
        "midi-export",
        str(source),
        "--out",
        str(destination),
        "--tempo-ratio",
        "0.5",
    ])

    assert _tempo_events(destination) == [(0, 1_000_000)]
    captured = capsys.readouterr()
    assert "速度倍率：0.5 倍" in captured.out
    assert f"输出路径：{destination}" in captured.out
    assert "导出成功不代表已完成听感验收" in captured.out
    assert not captured.err


def test_midi_export_default_tempo_ratio_preserves_tempo(tmp_path: Path) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )

    main(["midi-export", str(source), "--out", str(destination)])

    assert _tempo_events(destination) == [(0, 500_000)]


@pytest.mark.parametrize("ratio", ["0", "-1", "nan", "inf", "-inf", "fast"])
def test_midi_export_rejects_illegal_tempo_ratio(
    tmp_path: Path, capsys, ratio: str
) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )

    with pytest.raises(SystemExit) as exit_info:
        main([
            "midi-export",
            str(source),
            "--out",
            str(destination),
            f"--tempo-ratio={ratio}",
        ])

    assert exit_info.value.code == 2
    assert "速度比例必须是大于 0 的有限数字" in capsys.readouterr().err
    assert not destination.exists()


def test_midi_export_does_not_modify_input_file(tmp_path: Path) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "score.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )
    original = source.read_bytes()

    main([
        "midi-export",
        str(source),
        "--out",
        str(destination),
        "--tempo-ratio",
        "0.5",
    ])

    assert source.read_bytes() == original


def test_midi_export_rejects_source_output_collision_without_modifying_source(
    tmp_path: Path, capsys
) -> None:
    source = tmp_path / "score.music.json"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )
    original = source.read_bytes()

    with pytest.raises(SystemExit) as exit_info:
        main(["midi-export", str(source), "--out", str(source)])

    assert exit_info.value.code == 2
    assert "错误：MIDI 输出路径不能覆盖输入文件" in capsys.readouterr().err
    assert source.read_bytes() == original


def test_midi_export_rejects_hard_link_output_collision_without_modifying_source(
    tmp_path: Path, capsys
) -> None:
    source = tmp_path / "score.music.json"
    destination = tmp_path / "same-file.mid"
    _write_score(
        source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )
    destination.hardlink_to(source)
    original = source.read_bytes()

    with pytest.raises(SystemExit) as exit_info:
        main(["midi-export", str(source), "--out", str(destination)])

    assert exit_info.value.code == 2
    assert "错误：MIDI 输出路径不能覆盖输入文件" in capsys.readouterr().err
    assert source.read_bytes() == original
    assert destination.read_bytes() == original


@pytest.mark.parametrize("explicit_output", [True, False])
def test_midi_export_accepts_smf_input_and_leaves_source_unchanged(
    tmp_path: Path, capsys, explicit_output: bool,
) -> None:
    source = tmp_path / "practice.mid"
    destination = tmp_path / ("practice-fast.mid" if explicit_output else "practice-tempo.mid")
    _write_score(
        tmp_path / "source.music.json",
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )
    json_source = tmp_path / "source.music.json"
    generated = tmp_path / "generated.mid"
    main(["midi-export", str(json_source), "--out", str(generated)])
    source.write_bytes(generated.read_bytes())
    original = source.read_bytes()
    capsys.readouterr()

    command = ["midi-export", str(source), "--tempo-ratio", "0.5"]
    if explicit_output:
        command.extend(("--out", str(destination)))
    main(command)

    assert source.read_bytes() == original
    assert _tempo_events(destination) == [(0, 1_000_000)]
    captured = capsys.readouterr()
    assert "速度倍率：0.5 倍" in captured.out
    assert f"输出路径：{destination}" in captured.out
    assert "导出成功不代表已完成听感验收" in captured.out
    assert not captured.err


@pytest.mark.parametrize("collision", ["same-path", "hard-link", "symbolic-link"])
def test_midi_export_rejects_smf_output_collision_without_modifying_source(
    tmp_path: Path, capsys, collision: str,
) -> None:
    json_source = tmp_path / "source.music.json"
    source = tmp_path / "practice.mid"
    _write_score(
        json_source,
        notes=[{"pitch": 60, "start": 0, "duration": 1, "velocity": 90}],
    )
    main(["midi-export", str(json_source), "--out", str(source)])
    original = source.read_bytes()
    capsys.readouterr()
    destination = source
    if collision != "same-path":
        destination = tmp_path / "same-file.mid"
        if collision == "hard-link":
            destination.hardlink_to(source)
        else:
            destination.symlink_to(source)

    with pytest.raises(SystemExit) as exit_info:
        main(["midi-export", str(source), "--out", str(destination)])

    assert exit_info.value.code == 2
    assert "错误：MIDI 输出路径不能覆盖输入文件" in capsys.readouterr().err
    assert source.read_bytes() == original
    assert destination.read_bytes() == original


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
