"""将 music.json 作品导出为标准 MIDI 文件。"""

from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import write_midi_from_music_json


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
    """Parse arguments and export one music.json score as a MIDI file."""
    parser = ChineseArgumentParser(
        prog="music-composer midi-export",
        description="将 music.json 作品导出为标准 MIDI 文件。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品文件")
    parser.add_argument(
        "--out",
        type=Path,
        help="输出 MIDI 文件路径；未指定时按作品标题生成文件名",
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
        score = json.loads(args.input.read_text(encoding="utf-8"))
        if not isinstance(score, dict):
            raise TypeError("输入的 music.json 根节点必须是对象")

        stem = re.sub(
            r"[^\w-]+", "-", str(score.get("title", "作品")), flags=re.UNICODE
        ).strip("-")[:80]
        destination = args.out or Path(f"{stem or '作品'}.mid")
        if destination.resolve() == args.input.resolve():
            raise ValueError("MIDI 输出路径不能覆盖输入作品")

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

    print(f"已导出 MIDI 到 {output}")


if __name__ == "__main__":
    main()
