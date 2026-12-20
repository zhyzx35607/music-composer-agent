import sys
from types import ModuleType

import pytest

from music_composer_agent.cli import main


def _install_core(monkeypatch, tracks, export_callback=None):
    core = ModuleType("music_composer_agent.midi_minus_one.core")
    core.inspect_tracks = lambda _source: tracks
    core.export_minus_one = export_callback or (lambda *_args: None)
    monkeypatch.setitem(sys.modules, core.__name__, core)
    return core


def test_midi_minus_one_list_shows_original_smf_indices_and_track_details(
    tmp_path, monkeypatch, capsys
):
    source = tmp_path / "输入.mid"
    tracks = [
        {"track_index": 0, "name": "钢琴伴奏", "instrument": "钢琴", "note_count": 12},
        {"track_index": 2, "name": "长笛", "instrument": "长笛", "note_count": 8},
    ]
    _install_core(monkeypatch, tracks)

    main(["midi-minus-one", "list", str(source)])

    output = capsys.readouterr().out
    assert "原始 SMF 音轨编号" in output
    assert "0\t钢琴伴奏\t钢琴\t12" in output
    assert "2\t长笛\t长笛\t8" in output


def test_midi_minus_one_export_reports_the_excluded_voices_in_chinese(
    tmp_path, monkeypatch, capsys
):
    source = tmp_path / "输入.mid"
    source.write_bytes(b"source")
    destination = tmp_path / "导出" / "不含钢琴.mid"
    tracks = [
        {"track_index": 0, "name": "钢琴伴奏", "instrument": "钢琴", "note_count": 12},
        {"track_index": 1, "name": "主旋律", "instrument": "长笛", "note_count": 8},
    ]
    calls = []

    def export(source_arg, destination_arg, track_indices):
        calls.append((source_arg, destination_arg, track_indices))
        destination_arg.write_bytes(b"minus-one")
        return [tracks[index] for index in track_indices]

    _install_core(monkeypatch, tracks, export)

    main(
        [
            "midi-minus-one",
            "export",
            str(source),
            "--exclude-track",
            "1",
            "--exclude-track",
            "0",
            "--exclude-track",
            "1",
            "--out",
            str(destination),
        ]
    )

    assert calls == [(source, destination, [1, 0])]
    assert destination.read_bytes() == b"minus-one"
    output = capsys.readouterr().out
    assert "实际排除声部" in output
    assert "原始轨道 1：主旋律（长笛）" in output
    assert "原始轨道 0：钢琴伴奏（钢琴）" in output


def test_midi_minus_one_export_rejects_overwriting_source(tmp_path, monkeypatch, capsys):
    source = tmp_path / "输入.mid"
    source.write_bytes(b"source")
    tracks = [{"track_index": 0, "name": "主旋律", "instrument": "长笛", "note_count": 8}]
    calls = []
    _install_core(monkeypatch, tracks, lambda *args: calls.append(args))

    with pytest.raises(SystemExit) as exit_info:
        main(
            [
                "midi-minus-one",
                "export",
                str(source),
                "--exclude-track",
                "0",
                "--out",
                str(source),
            ]
        )

    assert exit_info.value.code == 2
    assert "不能覆盖输入 MIDI 文件" in capsys.readouterr().err
    assert calls == []


def test_midi_minus_one_export_help_is_chinese(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["midi-minus-one", "export", "--help"])

    assert exit_info.value.code == 0
    output = capsys.readouterr().out
    assert "用法：" in output
    assert "选项：" in output
    assert "原始 SMF 音轨编号" in output
    assert "可重复指定" in output


def test_main_help_lists_midi_minus_one_command(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["--help"])

    assert exit_info.value.code == 0
    output = capsys.readouterr().out
    assert "midi-minus-one" in output
    assert "练习伴奏" in output
