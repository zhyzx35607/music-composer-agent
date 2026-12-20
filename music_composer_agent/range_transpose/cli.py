"""离线分析标准 MIDI 旋律音域，或将单轨、全曲移调后另存为新 MIDI。

此命令不会直接操作编辑器中的作品，也不提供编辑器内的试听和另存交互；
编辑器移调请使用“音轨移调与对比试听”面板。
"""

from __future__ import annotations

from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser, ChineseHelpFormatter

from .core import analyze_track, pitch_name, transpose_score, transpose_track


class _RangeTransposeHelpFormatter(ChineseHelpFormatter):
    def _fill_text(self, text: str, width: int, indent: str) -> str:
        lines = []
        for line in text.splitlines():
            leading = line[: len(line) - len(line.lstrip())]
            if line.strip():
                formatted = super()._fill_text(line.strip(), width, indent + leading)
                lines.append(formatted.rstrip("\n"))
            else:
                lines.append("")
        return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(
        prog="music-composer range-transpose",
        description=__doc__,
        epilog=(
            "全曲移调（移调所有非鼓轨）：\n"
            "  music-composer range-transpose 原曲.mid --semitones +2 \\\n"
            "    --out 全曲升高.mid\n"
            "  music-composer range-transpose 原曲.mid --semitones -3 \\\n"
            "    --out 全曲降低.mid\n"
            "示例：仅分析第 0 轨相对目标音域的候选移调量：\n"
            "  music-composer range-transpose 原曲.mid --track 0 \\\n"
            "    --target-low 48 --target-high 84\n"
            "将第 0 轨升高两个半音并另存为新文件：\n"
            "  music-composer range-transpose 原曲.mid --track 0 \\\n"
            "    --target-low 48 --target-high 84 --semitones 2 \\\n"
            "    --out 新版本.mid\n"
            "目标音域用于分析并建议候选偏移；手动指定 --semitones 时不会强制落入目标音域。\n"
            "全曲模式只移调非鼓轨；单轨模式只会移调所选轨道，其他轨道（包括鼓轨）保持原样。\n"
            "超出 MIDI 音高范围时会报错；全曲模式请减小移调幅度后重试。"
        ),
    )
    parser.formatter_class = _RangeTransposeHelpFormatter
    parser.add_argument("input", metavar="输入文件", type=Path, help="输入的标准 MIDI 文件")
    parser.add_argument(
        "--track", metavar="轨道编号", type=int,
        help="旋律 MIDI 轨编号，从 0 开始；用于单轨分析或只移调所选轨道",
    )
    parser.add_argument(
        "--target-low", metavar="最低音高编号", type=int,
        help="目标音域最低 MIDI 音高编号（单轨模式必填）",
    )
    parser.add_argument(
        "--target-high", metavar="最高音高编号", type=int,
        help="目标音域最高 MIDI 音高编号（单轨模式必填）",
    )
    parser.add_argument(
        "--semitones", metavar="半音数", type=int,
        help="指定移调半音数；正数升高、负数降低，设置后另存新文件",
    )
    parser.add_argument(
        "--out", metavar="输出文件", type=Path,
        help="新 MIDI 输出路径；与 --semitones 同时使用，不能覆盖输入文件",
    )
    args = parser.parse_args(argv)

    has_track_options = any(
        value is not None for value in (args.track, args.target_low, args.target_high)
    )

    if args.semitones is None and args.out is not None:
        parser.error("指定 --out 时也必须指定 --semitones")
    if args.semitones is not None and args.out is None:
        parser.error("指定 --semitones 时必须提供 --out，避免覆盖输入作品")

    if has_track_options:
        missing_track_options = [
            option
            for option, value in (
                ("--track", args.track),
                ("--target-low", args.target_low),
                ("--target-high", args.target_high),
            )
            if value is None
        ]
        if missing_track_options:
            parser.error(
                "单轨模式必须同时指定 --track、--target-low 和 --target-high；"
                "全曲移调请只指定 --semitones 与 --out"
            )
    elif args.semitones is None:
        parser.error(
            "全曲移调必须指定 --semitones 与 --out；单轨模式必须指定 --track、"
            "--target-low 和 --target-high"
        )

    full_score_mode = not has_track_options

    try:
        if args.out is not None and (
            args.input.resolve() == args.out.resolve()
            or (args.out.exists() and args.input.samefile(args.out))
        ):
            parser.error("导出路径不能与输入 MIDI 文件相同")

        if full_score_mode:
            transposed = transpose_score(args.input.read_bytes(), args.semitones)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_bytes(transposed)
            print(f"已将全曲所有非鼓轨移调 {args.semitones:+d} 个半音并另存到：{args.out}")
            return

        analysis = analyze_track(args.input, args.track, args.target_low, args.target_high)
        print(f"所选轨道：{analysis.track_index}，共分析 {analysis.note_count} 个旋律音符")
        print(
            f"原曲最低音：{pitch_name(analysis.lowest_pitch)}，"
            f"最高音：{pitch_name(analysis.highest_pitch)}，"
            f"超出目标音域：{analysis.out_of_range_count} 个音符"
        )
        if analysis.can_fit:
            offsets = "、".join(f"{offset:+d}" for offset in analysis.feasible_offsets)
            print(f"可完整落入目标音域的偏移量（半音）：{offsets}")
        else:
            print(analysis.limitation)
            print("仍可通过 --semitones 指定偏移量并试听或导出。")

        if args.semitones is None:
            return

        transposed = transpose_track(args.input, args.track, args.semitones)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_bytes(transposed)
        print(f"已将 {args.semitones:+d} 个半音的移调版本另存到：{args.out}")
    except (OSError, TypeError, ValueError) as exc:
        message = str(exc)
        if (
            "超出 MIDI 音高范围" in message or "移调半音数" in message
        ) and "减小移调幅度" not in message:
            message += "；请减小移调幅度后重试"
        parser.error(message)


if __name__ == "__main__":
    main()
