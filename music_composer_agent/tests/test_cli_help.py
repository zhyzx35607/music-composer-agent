import subprocess
import sys
from pathlib import Path

import pytest

from music_composer_agent.cli import main


@pytest.mark.parametrize(
    "arguments",
    [["--help"], ["export-leadsheet", "--help"], ["drum-accompaniment", "--help"]],
)
def test_cli_help_uses_simplified_chinese(arguments, capsys):
    with pytest.raises(SystemExit) as exit_info:
        main(arguments)

    assert exit_info.value.code == 0
    output = capsys.readouterr().out
    assert "用法：" in output
    assert "选项:" in output
    assert "显示此帮助信息并退出" in output
    assert "positional arguments" not in output
    assert "show this help message and exit" not in output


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
