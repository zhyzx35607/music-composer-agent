"""分析 MIDI 旋律音域，或将所选旋律轨按半音移调后另存为新 MIDI。"""

from __future__ import annotations

from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import analyze_track, pitch_name, transpose_track


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(
        prog="music-composer range-transpose",
        description=__doc__,
        epilog=(
            "示例：先分析目标音域，再把第 0 轨升高两个半音并另存。\n"
            "  music-composer range-transpose 原曲.mid --track 0 "
            "--target-low 48 --target-high 84 --semitones 2 --out 新版本.mid\n"
            "只会移调所选轨道，其他轨道（包括鼓轨）保持原样；超出 MIDI 音高范围时会报错。"
        ),
    )
    parser.add_argument("input", metavar="输入文件", type=Path, help="输入的标准 MIDI 文件")
    parser.add_argument(
        "--track", metavar="轨道编号", type=int, required=True,
        help="旋律 MIDI 轨编号，从 0 开始；只移调所选轨道",
    )
    parser.add_argument(
        "--target-low", metavar="最低音高编号", type=int, required=True,
        help="目标音域最低 MIDI 音高编号",
    )
    parser.add_argument(
        "--target-high", metavar="最高音高编号", type=int, required=True,
        help="目标音域最高 MIDI 音高编号",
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

    try:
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
            if args.out is not None:
                parser.error("指定 --out 时也必须指定 --semitones")
            return
        if args.out is None:
            parser.error("指定 --semitones 时必须提供 --out，避免覆盖输入作品")
        if args.input.resolve() == args.out.resolve():
            parser.error("导出路径不能与输入 MIDI 文件相同")

        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_bytes(transpose_track(args.input, args.track, args.semitones))
        print(f"已将 {args.semitones:+d} 个半音的移调版本另存到：{args.out}")
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
