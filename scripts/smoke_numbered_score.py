"""用原创双轨作品检查简谱转换和命令行打印导出。"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from fractions import Fraction
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from music_composer_agent.numbered_score import build_numbered_score

EXAMPLE = ROOT / "examples" / "numbered_score" / "窗沿的晴光.music.json"


def main() -> None:
    original = EXAMPLE.read_bytes()
    source = json.loads(original)
    sheet = build_numbered_score(source, track=0, tonic="C", page_size="A4")
    measures = sheet["measures"]

    assert len(measures) == 2
    assert [
        sum((Fraction(str(event["duration"])) for event in measure["events"]), Fraction())
        for measure in measures
    ] == [4, 4]
    first, second = measures
    first_notes = [event for event in first["events"] if event["pitch"] is not None]
    second_notes = [event for event in second["events"] if event["pitch"] is not None]
    rests = [event for measure in measures for event in measure["events"] if event["pitch"] is None]
    assert [(event["pitch"], event["duration"]) for event in first_notes] == [
        (73, 0.5), (48, 0.5), (64, 2),
    ]
    assert [event["octave"] for event in first_notes[:2]] == [5, 3]
    assert len(rests) == 1 and rests[0]["duration"] == 1
    assert first_notes[-1]["tie_start"] is True
    assert second_notes[0]["pitch"] == 64 and second_notes[0]["tie_stop"] is True
    assert (second_notes[1]["pitch"], second_notes[1]["degree"], second_notes[1]["accidental"]) == (
        66, 4, "#",
    )
    assert second_notes[1]["duration"] == 1.5 and second_notes[1]["dotted"] is True
    assert (second_notes[2]["pitch"], second_notes[2]["degree"], second_notes[2]["accidental"]) == (
        63, 3, "b",
    )

    temporary_root = ROOT / ".tmp"
    temporary_root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="简谱冒烟-", dir=temporary_root) as temporary:
        output = Path(temporary)
        for format_name in ("html", "svg"):
            destination = output / f"窗沿的晴光.{format_name}"
            subprocess.run(
                [
                    sys.executable, "-m", "music_composer_agent", "export-numbered-score",
                    str(EXAMPLE), "--track", "0", "--tonic", "C", "--title", "窗沿的晴光",
                    "--page-size", "A4", "--format", format_name, "--out", str(destination),
                ],
                cwd=ROOT,
                check=True,
                stdout=subprocess.DEVNULL,
            )
            content = destination.read_text(encoding="utf-8")
            assert "窗沿的晴光" in content and "♯" in content and "♭" in content
            if format_name == "html":
                assert '<html lang="zh-CN">' in content and "@page{size:A4" in content
                assert content.count("<svg ") == 1 and "<script src=" not in content
            else:
                document = ET.fromstring(content)
                assert document.tag.endswith("svg")
                assert document.findtext("{http://www.w3.org/2000/svg}title") == "窗沿的晴光"

    assert EXAMPLE.read_bytes() == original
    print("简谱冒烟通过：两小节各 4 拍，休止、附点、升降音、八度与跨小节延音正确，HTML/SVG 已生成且原作未变。")


if __name__ == "__main__":
    main()
