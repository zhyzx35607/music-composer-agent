import pytest

from music_composer_agent.cli import main


@pytest.mark.parametrize("arguments", [["--help"], ["export-leadsheet", "--help"]])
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
