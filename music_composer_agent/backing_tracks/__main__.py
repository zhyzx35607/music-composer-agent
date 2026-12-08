"""生成包含贝斯、和弦伴奏和鼓组的 MIDI 伴奏。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import export_backing_track


def main() -> None:
    parser = ChineseArgumentParser(description=__doc__)
    parser.add_argument("--chords", required=True, help="每个 4/4 小节填写一个和弦名称或休止符")
    parser.add_argument("--style", choices=("straight", "swing"), default="straight")
    parser.add_argument("--bpm", type=int, default=100)
    parser.add_argument("--out", type=Path, required=True, help="输出标准 MIDI 文件路径")
    args = parser.parse_args()
    try:
        arrangement = export_backing_track(args.chords, args.out, args.style, args.bpm)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Wrote {len(arrangement.parts)} MIDI tracks ({arrangement.bars} bars, {args.bpm} BPM, {args.style}) to {args.out}")


if __name__ == "__main__":
    main()
