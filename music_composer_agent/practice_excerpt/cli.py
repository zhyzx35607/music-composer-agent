"""按小节截取并重复编排 MIDI 练习片段。"""

from __future__ import annotations

import sys
from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import export_practice_midi


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    parser = ChineseArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="输入的标准 MIDI 文件")
    parser.add_argument("--start-bar", type=int, required=True, help="起始小节编号，从 1 开始")
    parser.add_argument("--end-bar", type=int, required=True, help="结束小节编号，包含该小节")
    parser.add_argument(
        "--track",
        type=int,
        action="append",
        required=True,
        metavar="轨道编号",
        help="要练习的轨道编号，从 0 开始；可重复指定",
    )
    parser.add_argument("--repeat", type=int, default=4, help="重复次数，默认 4 次")
    parser.add_argument("--rest-bars", type=int, default=0, help="每次重复后的休息小节数，默认 0")
    parser.add_argument(
        "--output",
        "--out",
        dest="output",
        type=Path,
        required=True,
        help="另存练习 MIDI 的路径",
    )
    args = parser.parse_args(argv)

    try:
        if args.input.resolve() == args.output.resolve():
            raise ValueError("输出路径不能覆盖输入 MIDI 文件")
        content = export_practice_midi(
            args.input,
            args.start_bar,
            args.end_bar,
            args.track,
            args.repeat,
            args.rest_bars,
        )
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(content)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"已导出练习 MIDI 到 {args.output}")


if __name__ == "__main__":
    main()
