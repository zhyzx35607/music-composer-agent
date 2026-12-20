from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    write_smf,
)

ROOT = Path(__file__).resolve().parents[3]


def _run_cli(source: Path, *arguments: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "music_composer_agent", "range-transpose", str(source), *arguments],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )


@pytest.fixture
def source_path(tmp_path: Path) -> Path:
    source = tmp_path / "原曲.mid"
    source.write_bytes(write_smf(MidiFile(0, 480, [
        Track([
            Event(0, "midi", status=0x90, data=bytes((60, 91))),
            Event(120, "midi", status=0x80, data=bytes((60, 23))),
        ]),
    ])))
    return source


@pytest.mark.parametrize("destination_kind", ["original", "symlink", "hardlink"])
def test_score_cli_rejects_source_file_aliases(
    source_path: Path, tmp_path: Path, destination_kind: str,
) -> None:
    original_bytes = source_path.read_bytes()
    output = source_path if destination_kind == "original" else tmp_path / "别名.mid"
    if destination_kind == "symlink":
        output.symlink_to(source_path)
    elif destination_kind == "hardlink":
        output.hardlink_to(source_path)

    result = _run_cli(source_path, "--semitones", "2", "--out", str(output))

    assert result.returncode == 2, result.stderr
    assert "错误：导出路径不能与输入 MIDI 文件相同" in result.stderr
    assert source_path.read_bytes() == original_bytes
    assert output.read_bytes() == original_bytes


@pytest.mark.parametrize(
    ("semitones", "message"),
    [
        ("+68", "超出 MIDI 音高范围"),
        ("-61", "超出 MIDI 音高范围"),
        ("128", "移调半音数必须"),
        ("-128", "移调半音数必须"),
    ],
)
@pytest.mark.parametrize("existing_output", [False, True])
def test_score_cli_rejects_out_of_range_without_writing_output(
    source_path: Path, tmp_path: Path, semitones: str, message: str, existing_output: bool,
) -> None:
    original_bytes = source_path.read_bytes()
    output = tmp_path / "不得改写.mid"
    previous_output = b"existing destination must remain unchanged"
    if existing_output:
        output.write_bytes(previous_output)

    result = _run_cli(source_path, "--semitones", semitones, "--out", str(output))

    assert result.returncode == 2, result.stderr
    assert "错误：" in result.stderr
    assert message in result.stderr
    assert "减小移调幅度" in result.stderr
    assert source_path.read_bytes() == original_bytes
    if existing_output:
        assert output.read_bytes() == previous_output
    else:
        assert not output.exists()


@pytest.mark.parametrize(
    ("arguments", "missing_option"),
    [
        ((), "--semitones"),
        (("--semitones", "2"), "--out"),
        (("--out", "{output}"), "--semitones"),
        (("--track", "1", "--semitones", "2", "--out", "{output}"), "--target-low"),
        (
            ("--target-low", "40", "--target-high", "90", "--semitones", "2", "--out", "{output}"),
            "--track",
        ),
    ],
)
def test_score_cli_rejects_missing_or_partial_mode_arguments(
    source_path: Path, tmp_path: Path, arguments: tuple[str, ...], missing_option: str,
) -> None:
    original_bytes = source_path.read_bytes()
    output = tmp_path / "不完整参数.mid"

    result = _run_cli(source_path, *(argument.format(output=output) for argument in arguments))

    assert result.returncode == 2, result.stderr
    assert "错误：" in result.stderr
    assert missing_option in result.stderr
    assert source_path.read_bytes() == original_bytes
    assert not output.exists()
