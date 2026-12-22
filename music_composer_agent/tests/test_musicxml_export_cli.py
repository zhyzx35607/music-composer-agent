from __future__ import annotations

import json
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from music_composer_agent.cli import main


def _example_score_path() -> Path:
    return (
        Path(__file__).resolve().parents[2]
        / "examples"
        / "musicxml_export"
        / "纸上回声.music.json"
    )


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def test_export_musicxml_writes_parseable_multitrack_score_and_preserves_input(
    tmp_path: Path, capsys
) -> None:
    source = _example_score_path()
    original = source.read_bytes()
    destination = tmp_path / "nested" / "score.musicxml"

    main(["export-musicxml", str(source), "--out", str(destination)])

    root = ET.parse(destination).getroot()
    assert _local_name(root.tag) == "score-partwise"
    assert len([child for child in root if _local_name(child.tag) == "part"]) == 2
    assert source.read_bytes() == original
    captured = capsys.readouterr()
    assert f"已导出 MusicXML 乐谱到 {destination}" in captured.out
    assert not captured.err


def test_export_musicxml_uses_sanitized_title_when_output_is_omitted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "score.music.json"
    score = json.loads(_example_score_path().read_text(encoding="utf-8"))
    score["title"] = "  春雨 / 纸上回声?  "
    source.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")
    monkeypatch.chdir(tmp_path)

    main(["export-musicxml", str(source)])

    assert (tmp_path / "春雨-纸上回声.musicxml").is_file()


@pytest.mark.parametrize("collision", ["same-path", "hard-link", "symbolic-link"])
def test_export_musicxml_rejects_source_output_collisions(
    tmp_path: Path, capsys, collision: str
) -> None:
    source = tmp_path / "score.music.json"
    source.write_bytes(_example_score_path().read_bytes())
    original = source.read_bytes()
    destination = source
    if collision != "same-path":
        destination = tmp_path / "score-alias.musicxml"
        if collision == "hard-link":
            destination.hardlink_to(source)
        else:
            destination.symlink_to(source)

    with pytest.raises(SystemExit) as exit_info:
        main(["export-musicxml", str(source), "--out", str(destination)])

    assert exit_info.value.code == 2
    assert "错误：MusicXML 输出路径不能覆盖输入作品" in capsys.readouterr().err
    assert source.read_bytes() == original
    assert destination.read_bytes() == original


@pytest.mark.parametrize(
    ("contents", "message"),
    [
        (b"{invalid", "输入文件不是有效的 music.json 作品"),
        (b"[]", "输入的 music.json 根节点必须是对象"),
        (b"\xff", "输入作品必须使用 UTF-8 编码"),
    ],
)
def test_export_musicxml_reports_invalid_input_in_simplified_chinese(
    tmp_path: Path, capsys, contents: bytes, message: str
) -> None:
    source = tmp_path / "score.music.json"
    source.write_bytes(contents)
    destination = tmp_path / "score.musicxml"

    with pytest.raises(SystemExit) as exit_info:
        main(["export-musicxml", str(source), "--out", str(destination)])

    assert exit_info.value.code == 2
    assert f"错误：{message}" in capsys.readouterr().err
    assert not destination.exists()


def test_export_musicxml_reports_missing_input_in_simplified_chinese(
    tmp_path: Path, capsys
) -> None:
    source = tmp_path / "missing.music.json"

    with pytest.raises(SystemExit) as exit_info:
        main(["export-musicxml", str(source)])

    assert exit_info.value.code == 2
    assert "错误：找不到文件" in capsys.readouterr().err


def test_module_entry_point_exports_musicxml(tmp_path: Path) -> None:
    source = _example_score_path()
    destination = tmp_path / "module.musicxml"
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "music_composer_agent",
            "export-musicxml",
            str(source),
            "--out",
            str(destination),
        ],
        cwd=Path(__file__).resolve().parents[2],
        capture_output=True,
        check=True,
        text=True,
    )

    assert _local_name(ET.parse(destination).getroot().tag) == "score-partwise"
    assert "已导出 MusicXML 乐谱" in result.stdout
    assert not result.stderr
