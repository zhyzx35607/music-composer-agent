import subprocess
import sys
from pathlib import Path

import pytest

from music_composer_agent.cli import main


@pytest.mark.parametrize(
    "arguments",
    [
        ["--help"],
        ["export-leadsheet", "--help"],
        ["drum-accompaniment", "--help"],
        ["range-transpose", "--help"],
        ["export-musicxml", "--help"],
    ],
)
def test_cli_help_uses_simplified_chinese(arguments, capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(arguments)

    assert exit_info.value.code == 0
    output = capsys.readouterr().out
    assert "用法：" in output
    assert "选项：" in output
    assert "显示此帮助信息并退出" in output
    assert "positional arguments" not in output
    assert "show this help message and exit" not in output


def test_range_transpose_help_uses_chinese_argument_labels(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(["range-transpose", "--help"])

    assert exit_info.value.code == 0
    output = capsys.readouterr().out
    assert "输入文件" in output
    assert "轨道编号" in output
    assert "最低音高编号" in output
    assert "正数升高、负数降低" in output
    assert "包括鼓轨" in output
    assert "超出 MIDI 音高范围时会报错" in output
    assert "TARGET_LOW" not in output


def test_cli_errors_use_simplified_chinese_prefix(capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(
            [
                "range-transpose",
                "examples/range_transpose/after-rain.mid",
                "--track", "1",
                "--target-low", "62",
                "--target-high", "74",
                "--out", ".tmp/range-transpose-invalid.mid",
            ]
        )

    assert exit_info.value.code == 2
    captured = capsys.readouterr()
    assert "错误：指定 --out 时也必须指定 --semitones" in captured.err
    assert "error:" not in captured.err


def test_top_level_help_lists_musicxml_export():
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        [sys.executable, "-m", "music_composer_agent", "--help"],
        cwd=root,
        capture_output=True,
        check=True,
        text=True,
    )

    assert "export-musicxml" in result.stdout
    assert "将 music.json 多轨作品导出为 MusicXML 乐谱" in result.stdout


def test_drum_example_generator_help_uses_simplified_chinese():
    root = Path(__file__).resolve().parents[2]
    result = subprocess.run(
        [sys.executable, "examples/drum_accompaniment/generate_examples.py", "--help"],
        cwd=root,
        capture_output=True,
        check=True,
        text=True,
    )

    assert "用法：" in result.stdout
    assert "MIDI 文件输出目录" in result.stdout
    assert "usage:" not in result.stdout
