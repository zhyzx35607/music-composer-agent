"""分析 MIDI 旋律的音域，并可另存指定半音偏移后的新文件。"""

from __future__ import annotations

from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import analyze_track, pitch_name, transpose_track


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(prog="music-composer range-transpose", description=__doc__)
    parser.add_argument("input", metavar="输入文件", type=Path, help="输入的标准 MIDI 文件")
    parser.add_argument(
        "--track", metavar="轨道编号", type=int, required=True,
        help="旋律 MIDI 轨编号，从 0 开始",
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
        help="手动指定移调半音数；设置后会导出新文件",
    )
    parser.add_argument(
        "--out", metavar="输出文件", type=Path,
        help="导出路径；与 --semitones 同时使用",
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
