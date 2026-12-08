"""转换 ChordPro 排练谱，或根据和弦名称创建无歌词草稿。"""

from __future__ import annotations

import re
from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import draft_from_chords, parse_chordpro, to_chordpro, to_pdf


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(prog="music-composer chord-sheets", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    convert = commands.add_parser("convert", help="将 ChordPro 文件转换为 PDF 或 ChordPro")
    convert.add_argument("input", type=Path, help="输入的 ChordPro 文件")
    convert.add_argument("--format", choices=("pdf", "chordpro"), default="pdf", help="输出格式")
    convert.add_argument("--out", type=Path, help="输出路径；默认与输入文件同名")
    draft = commands.add_parser("draft", help="根据和弦名称创建无歌词草稿")
    draft.add_argument("--title", required=True, help="作品标题")
    draft.add_argument("--key", default="C", help="调性，默认 C 大调")
    draft.add_argument("--tempo", type=int, default=100, help="速度，默认 100 BPM")
    draft.add_argument("--chords", required=True, help='按顺序填写和弦名称，例如 "C Am F G"')
    draft.add_argument("--out", type=Path, required=True, help="输出 ChordPro 文件路径")
    args = parser.parse_args(argv)
    try:
        if args.command == "draft":
            symbols = re.split(r"\s+|\|", args.chords.strip())
            content = to_chordpro(draft_from_chords(args.title, args.key, args.tempo, symbols))
            output = args.out
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(content, encoding="utf-8")
        else:
            sheet = parse_chordpro(args.input.read_text(encoding="utf-8"))
            output = args.out or args.input.with_suffix("." + args.format)
            output.parent.mkdir(parents=True, exist_ok=True)
            if args.format == "pdf":
                output.write_bytes(to_pdf(sheet))
            else:
                output.write_text(to_chordpro(sheet), encoding="utf-8")
    except OSError as exc:
        parser.error(str(exc))
    print(f"已写入 {output}")
