"""将 music.json 作品导出为标准 MIDI 文件。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import write_midi_from_music_json


def main(argv: list[str] | None = None) -> None:
    """Parse arguments and export one music.json score as a MIDI file."""
    parser = ChineseArgumentParser(
        prog="music-composer midi-export",
        description="将 music.json 作品导出为标准 MIDI 文件。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品文件")
    parser.add_argument(
        "--out",
        type=Path,
        help="输出 MIDI 文件路径；未指定时按作品标题生成文件名",
    )
    args = parser.parse_args(argv)

    try:
        score = json.loads(args.input.read_text(encoding="utf-8"))
        if not isinstance(score, dict):
            raise TypeError("输入的 music.json 根节点必须是对象")

        stem = re.sub(
            r"[^\w-]+", "-", str(score.get("title", "作品")), flags=re.UNICODE
        ).strip("-")[:80]
        destination = args.out or Path(f"{stem or '作品'}.mid")
        if destination.resolve() == args.input.resolve():
            raise ValueError("MIDI 输出路径不能覆盖输入作品")

        output = write_midi_from_music_json(score, destination)
    except (
        OSError,
        RuntimeError,
        UnicodeError,
        json.JSONDecodeError,
        TypeError,
        ValueError,
    ) as exc:
        parser.error(str(exc))

    print(f"已导出 MIDI 到 {output}")


if __name__ == "__main__":
    main()
