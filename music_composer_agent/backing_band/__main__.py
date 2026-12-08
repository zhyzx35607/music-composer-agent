"""为旋律 MIDI 文件添加流行、摇滚或摇摆风格的伴奏乐队。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import export_arrangement


def main() -> None:
    parser = ChineseArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    arrange = subparsers.add_parser("arrange", help="按四拍小节为单声部旋律编配伴奏")
    arrange.add_argument("melody", type=Path, help="输入的标准 MIDI 旋律文件")
    arrange.add_argument("--chords", required=True, help="每个 4/4 小节填写一个和弦或 N.C.")
    arrange.add_argument("--style", choices=("pop", "rock", "swing"), default="pop")
    arrange.add_argument("--bpm", type=int, help="速度（BPM）；默认沿用 MIDI 速度或使用 100")
    arrange.add_argument("--volume", type=float, default=0.8,
                         help="伴奏音量，范围 0（静音）到 1（最大），默认 0.8")
    arrange.add_argument("--track", type=int, help="旋律 MIDI 轨编号（从 0 开始）；默认选择首条含音符的轨道")
    arrange.add_argument("--out", type=Path, required=True, help="输出文件基础路径，将生成 .mid 和 .wav 文件")
    args = parser.parse_args()
    try:
        arrangement, midi_path, wav_path = export_arrangement(
            args.melody, args.chords, args.out, args.style, args.bpm, args.volume, args.track,
        )
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Arranged {arrangement.bars} bars at {arrangement.bpm} BPM ({arrangement.style})")
    print(f"MIDI: {midi_path}")
    print(f"WAV:  {wav_path}")


if __name__ == "__main__":
    main()
