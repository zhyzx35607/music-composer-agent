"""将 music.json 作品通过命令行导出为 MusicXML 乐谱。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser


def main(argv: list[str] | None = None) -> None:
    """Read one workstation composition and export its MusicXML score."""
    parser = ChineseArgumentParser(
        prog="music-composer export-musicxml",
        description="将 music.json 作品的多轨音符与乐曲信息导出为 MusicXML 乐谱。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品文件")
    parser.add_argument(
        "--out",
        type=Path,
        help="输出 MusicXML 文件路径；未指定时按作品标题生成文件名",
    )
    args = parser.parse_args(argv)

    try:
        score = json.loads(args.input.read_text(encoding="utf-8"))
        if not isinstance(score, dict):
            raise TypeError("输入的 music.json 根节点必须是对象")
        stem = re.sub(
            r"[^\w-]+", "-", str(score.get("title") or "作品"), flags=re.UNICODE
        ).strip("-")[:80]
        destination = args.out or Path(f"{stem or '作品'}.musicxml")
        try:
            same_file = args.input.samefile(destination)
        except FileNotFoundError:
            same_file = False
        if args.input.resolve() == destination.resolve() or same_file:
            raise ValueError("MusicXML 输出路径不能覆盖输入作品")

        from . import write_musicxml

        write_musicxml(score, destination)
    except json.JSONDecodeError as exc:
        parser.error(f"输入文件不是有效的 music.json 作品（第 {exc.lineno} 行第 {exc.colno} 列）")
    except UnicodeError:
        parser.error("输入作品必须使用 UTF-8 编码")
    except FileNotFoundError as exc:
        parser.error(f"找不到文件 {exc.filename or args.input}")
    except (OSError, OverflowError, RuntimeError, TypeError, ValueError) as exc:
        parser.error(str(exc))

    print(f"已导出 MusicXML 乐谱到 {destination}")


if __name__ == "__main__":
    main()
