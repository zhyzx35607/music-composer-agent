"""本地音乐创作工具的命令行入口。"""

from __future__ import annotations

import argparse
import json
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
    if argv and argv[0] == "chord-suggestions":
        from .chord_suggestions.cli import main as chord_suggestions_main

        chord_suggestions_main(argv[1:])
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
    if argv and argv[0] == "practice-excerpt":
        from .practice_excerpt.cli import main as practice_excerpt_main

        practice_excerpt_main(argv[1:])
        return
    if argv and argv[0] == "audio-preview-export":
        from .audio_preview_export.cli import main as audio_preview_export_main

        audio_preview_export_main(argv[1:])
        return
    if argv and argv[0] == "audio-export":
        from .audio_export.cli import main as audio_export_main

        audio_export_main(argv[1:])
        return
    if argv and argv[0] == "midi-export":
        from .midi_export.cli import main as midi_export_main

        midi_export_main(argv[1:])
        return
    if argv and argv[0] == "export-musicxml":
        from .musicxml_export.cli import main as musicxml_export_main

        musicxml_export_main(argv[1:])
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
    numbered = commands.add_parser(
        "export-numbered-score", help="将 music_json 旋律导出为可打印简谱"
    )
    numbered.add_argument("input", type=Path, help="输入的 music_json 作品文件")
    numbered.add_argument("--track", type=int, default=0, help="旋律轨编号（从 0 开始）")
    numbered.add_argument(
        "--tonic", "--key", dest="tonic", default="C",
        help="主音，例如 C、F# 或 Bb；默认为 C 大调",
    )
    numbered.add_argument("--title", help="乐谱标题；默认沿用作品标题")
    numbered.add_argument(
        "--page-size",
        choices=("A3", "A4", "A5", "Letter", "Legal"),
        default="A4",
        help="打印页面尺寸",
    )
    numbered.add_argument(
        "--format", choices=("html", "svg"), default="html", help="输出 HTML 或 SVG 文件"
    )
    numbered.add_argument("--out", type=Path, help="输出路径；默认按标题生成文件名")
    commands.add_parser("tap-rhythm", help="录制、量化并导出鼓循环")
    commands.add_parser("accompaniment", help="生成并导出和弦伴奏")
    commands.add_parser("chord-accompaniment", help="为已有 MIDI 旋律生成独立钢琴和弦轨")
    commands.add_parser("chord-suggestions", help="按旋律小节生成和弦建议并试听或导出")
    commands.add_parser("chord-sheets", help="创建或导出歌词与和弦谱")
    commands.add_parser("drum-accompaniment", help="为已有旋律添加、保存并导出鼓组伴奏")
    commands.add_parser("range-transpose", help="分析 MIDI 音域，将单轨或全曲移调并另存")
    commands.add_parser("practice-excerpt", help="截取 MIDI 小节并重复编排为练习片段")
    commands.add_parser("audio-export", help="将 music.json 作品导出为 WAV 或 MP3 音频")
    commands.add_parser("audio-preview-export", help="将 music.json 作品渲染为 WAV 音频预览")
    commands.add_parser("midi-export", help="将作品或已有 MIDI 按速度倍率导出为新 MIDI 文件")
    commands.add_parser("export-musicxml", help="将 music.json 多轨作品导出为 MusicXML 乐谱")
    args = parser.parse_args(argv)
    try:
        if args.command == "export-numbered-score":
            from .numbered_score.core import build_numbered_score
            from .numbered_score.renderer import render_html, render_svg

            score = json.loads(args.input.read_text(encoding="utf-8"))
            if not isinstance(score, dict):
                raise ValueError("输入的 music_json 根节点必须是对象")
            sheet = build_numbered_score(
                score,
                track=args.track,
                tonic=args.tonic,
                title=args.title,
                page_size=args.page_size,
            )
            stem = re.sub(r"[^\w-]+", "-", sheet["title"], flags=re.UNICODE).strip("-")[:80]
            destination = args.out or Path(
                f"{stem or '作品'}-简谱.{args.format}"
            )
            if destination.resolve() == args.input.resolve():
                raise ValueError("简谱输出路径不能覆盖输入作品")
            content = render_html(sheet) if args.format == "html" else render_svg(sheet)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(content, encoding="utf-8")
            print(f"已将 {len(sheet['measures'])} 小节简谱导出到 {destination}")
            return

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
