"""根据旋律与调性生成和弦建议，并将所选建议写入独立伴奏轨。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from ..melody_variations.core import read_midi, write_midi
from .core import add_suggestion_track, suggest_for_midi


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(prog="music-composer chord-suggestions", description=__doc__)
    parser.add_argument("input", type=Path, help="输入的标准 MIDI 作品")
    parser.add_argument("--out", type=Path, required=True, help="输出的多轨 MIDI 文件")
    parser.add_argument("--key", required=True, help="作品调性，例如 C major、Bb major 或 A minor")
    parser.add_argument("--start-bar", type=int, required=True, help="建议起始小节，从 1 开始")
    parser.add_argument("--end-bar", type=int, required=True, help="建议结束小节（包含）")
    parser.add_argument("--track", type=int, help="旋律轨道编号，从 1 开始；默认自动选择")
    parser.add_argument("--choice", type=int, default=1, help="导出第几个候选，默认第 1 个")
    parser.add_argument("--meter", default="4/4", help="拍号，例如 4/4 或 6/8")
    parser.add_argument("--style", choices=("block", "broken"), default="block", help="柱式和弦或分解和弦")
    parser.add_argument("--octave", type=int, default=3, help="钢琴音区 C2 至 C5，默认 C3")
    args = parser.parse_args(argv)
    try:
        source = read_midi(args.input)
        track_index = None if args.track is None else args.track - 1
        suggestions = suggest_for_midi(source, args.key, start_bar=args.start_bar, end_bar=args.end_bar,
                                       meter=args.meter, track_index=track_index)
        for index, suggestion in enumerate(suggestions, 1):
            print(f"{index}. {suggestion.name}（匹配度 {suggestion.fit:.0%}）："
                  f"{' | '.join(suggestion.chords)}  [{ ' '.join(suggestion.roman_numerals) }]")
        if not 1 <= args.choice <= len(suggestions):
            raise ValueError(f"候选编号必须在 1 到 {len(suggestions)} 之间")
        result = add_suggestion_track(source, suggestions[args.choice - 1], start_bar=args.start_bar,
                                     meter=args.meter, style=args.style, octave=args.octave)
        destination = write_midi(result, args.out)
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))
    print(f"已保留原始轨道并写入所选和弦伴奏：{destination}")


if __name__ == "__main__":
    main()
