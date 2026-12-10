"""为现有旋律 MIDI 生成并导出钢琴和弦伴奏轨。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import compose_midi


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(prog="music-composer chord-accompaniment", description=__doc__)
    parser.add_argument("input", type=Path, help="输入的标准 MIDI 作品")
    parser.add_argument("--out", type=Path, required=True, help="输出的多轨 MIDI 文件")
    parser.add_argument("--key", default="C major", help="调性；未填写和弦时用于生成默认进行，例如 C major、A minor")
    parser.add_argument("--chords", help="每小节一个和弦，以空格或竖线分隔；例如 C Am F G C Am F G")
    parser.add_argument("--style", choices=("block", "broken"), default="block",
                        help="柱式和弦（block）或分解和弦（broken）")
    parser.add_argument("--meter", default="4/4", help="拍号，例如 4/4 或 6/8")
    parser.add_argument("--octave", type=int, default=4, help="钢琴音区 C2 至 C5，默认 C4")
    args = parser.parse_args(argv)
    try:
        destination = compose_midi(args.input, args.out, args.chords, key=args.key,
                                   style=args.style, meter=args.meter, octave=args.octave)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"已保留原始 MIDI 轨道并导出和弦伴奏：{destination}")


if __name__ == "__main__":
    main()
