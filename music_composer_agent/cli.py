"""本地音乐创作工具的命令行入口。"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from ._cli import ChineseArgumentParser


def section_label(value: str) -> tuple[int, str]:
    """解析从 1 开始的小节编号及排练标签。"""
    measure, separator, label = value.partition("=")
    if not separator or not measure.isdigit() or int(measure) < 1 or not label.strip():
        raise argparse.ArgumentTypeError("格式应为 小节=标签，例如 1=主歌")
    return int(measure), label.strip()


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "tap-rhythm":
        from .tap_rhythm.cli import main as tap_rhythm_main

        tap_rhythm_main(argv[1:])
        return
    if argv and argv[0] == "accompaniment":
        from .accompaniment.cli import main as accompaniment_main

        accompaniment_main(argv[1:])
        return
    if argv and argv[0] == "chord-accompaniment":
        from .chord_accompaniment.cli import main as chord_accompaniment_main

        chord_accompaniment_main(argv[1:])
        return
    if argv and argv[0] == "chord-sheets":
        from .chord_sheets.cli import main as chord_sheets_main

        chord_sheets_main(argv[1:])
        return
    if argv and argv[0] == "drum-accompaniment":
        from .drum_accompaniment.cli import main as drum_accompaniment_main

        drum_accompaniment_main(argv[1:])
        return
    if argv and argv[0] == "range-transpose":
        from .range_transpose.cli import main as range_transpose_main

        range_transpose_main(argv[1:])
        return
    parser = ChineseArgumentParser(prog="music-composer", description="离线音乐创作工具。")
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser(
        "export-leadsheet", help="将 MIDI 旋律导出为 MusicXML 或 SVG 乐谱"
    )
    export.add_argument(
        "input", type=Path, help="输入的标准 MIDI 文件（格式 0 或 1）"
    )
    export.add_argument("--format", choices=("musicxml", "svg"), default="musicxml", help="输出格式")
    export.add_argument(
        "--out", type=Path, help="输出路径；默认使用作品标题生成文件名"
    )
    export.add_argument("--track", type=int, help="旋律轨编号（从 0 开始）")
    export.add_argument(
        "--key", help="调号，例如 Bb 大调或 D 小调"
    )
    export.add_argument("--title", help="作品标题；默认读取 MIDI 元数据")
    export.add_argument("--composer", default="", help="作曲者署名")
    export.add_argument("--quantize", type=int, choices=(4, 8, 16, 32), default=16, help="量化细分")
    export.add_argument(
        "--section",
        action="append",
        type=section_label,
        default=[],
        metavar="MEASURE=LABEL",
        help="排练段落，可重复指定，例如 1=主歌",
    )
    commands.add_parser("tap-rhythm", help="录制、量化并导出鼓循环")
    commands.add_parser("accompaniment", help="生成并导出和弦伴奏")
    commands.add_parser("chord-accompaniment", help="为已有 MIDI 旋律生成独立钢琴和弦轨")
    commands.add_parser("chord-sheets", help="创建或导出歌词与和弦谱")
    commands.add_parser("drum-accompaniment", help="为已有旋律添加、保存并导出鼓组伴奏")
    commands.add_parser("range-transpose", help="分析 MIDI 旋律音域并另存移调版本")
    args = parser.parse_args(argv)
    try:
        from .lead_sheet_export import read_lead_sheet, to_musicxml, to_svg

        sheet = read_lead_sheet(
            args.input,
            track=args.track,
            key=args.key,
            title=args.title,
            composer=args.composer,
            quantize=args.quantize,
            sections=dict(args.section),
        )
        stem = re.sub(r"[^\w-]+", "-", sheet.title, flags=re.UNICODE).strip("-")[:80]
        destination = args.out or Path(
            f"{stem or 'composition'}-lead-sheet.{args.format}"
        )
        content = to_musicxml(sheet) if args.format == "musicxml" else to_svg(sheet)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(content, encoding="utf-8")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"已将 {len(sheet.measures)} 小节导出到 {destination}")


if __name__ == "__main__":
    main()
