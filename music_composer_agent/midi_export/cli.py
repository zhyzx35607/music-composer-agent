"""将 music.json 作品或标准 MIDI 文件导出为标准 MIDI 文件。"""

from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import write_midi_from_music_json, write_midi_from_smf


def _tempo_ratio(value: str) -> float:
    """Parse a positive, finite tempo multiplier for the command line."""
    try:
        ratio = float(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("速度比例必须是大于 0 的有限数字") from exc
    if not math.isfinite(ratio) or ratio <= 0:
        raise argparse.ArgumentTypeError("速度比例必须是大于 0 的有限数字")
    return ratio


def main(argv: list[str] | None = None) -> None:
    """Parse arguments and export one score or MIDI file."""
    parser = ChineseArgumentParser(
        prog="music-composer midi-export",
        description="处理 music.json 或标准 MIDI 文件，并导出标准 MIDI 文件。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品或标准 MIDI 文件")
    parser.add_argument(
        "--out",
        type=Path,
        help="输出 MIDI 文件路径；未指定时 JSON 按作品标题命名，MIDI 使用原名加 -tempo",
    )
    parser.add_argument(
        "--tempo-ratio",
        type=_tempo_ratio,
        default=1.0,
        metavar="倍率",
        help="速度倍率，必须是大于 0 的有限数字；默认 1.0（原速）",
    )
    args = parser.parse_args(argv)

    try:
        input_data = args.input.read_bytes()
        is_smf = input_data.startswith(b"MThd")
        if is_smf:
            destination = args.out or args.input.with_name(f"{args.input.stem}-tempo.mid")
        else:
            score = json.loads(input_data.decode("utf-8"))
            if not isinstance(score, dict):
                raise TypeError("输入的 music.json 根节点必须是对象")
            stem = re.sub(
                r"[^\w-]+", "-", str(score.get("title", "作品")), flags=re.UNICODE
            ).strip("-")[:80]
            destination = args.out or Path(f"{stem or '作品'}.mid")

        try:
            same_file = args.input.samefile(destination)
        except FileNotFoundError:
            same_file = False
        if args.input.resolve() == destination.resolve() or same_file:
            raise ValueError("MIDI 输出路径不能覆盖输入文件")

        if is_smf:
            output = write_midi_from_smf(
                input_data,
                destination,
                tempo_ratio=args.tempo_ratio,
            )
        else:
            output = write_midi_from_music_json(
                score,
                destination,
                tempo_ratio=args.tempo_ratio,
            )
    except (
        OSError,
        OverflowError,
        RuntimeError,
        UnicodeError,
        json.JSONDecodeError,
        TypeError,
        ValueError,
    ) as exc:
        parser.error(str(exc))

    print(f"已导出 MIDI；速度倍率：{args.tempo_ratio:g} 倍；输出路径：{output}")
    print("导出成功不代表已完成听感验收，请试听确认。")


if __name__ == "__main__":
    main()
