"""将 music.json 作品通过命令行导出为可播放音频。"""

from __future__ import annotations

import json
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(
        prog="music-composer audio-export",
        description="试听并导出 music.json 作品的 WAV 或 MP3 音频。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品文件")
    parser.add_argument(
        "--format", choices=("wav", "mp3"), help="音频格式；默认跟随输出文件扩展名，否则使用 WAV"
    )
    parser.add_argument(
        "--out", "--filename", dest="out", type=Path, help="导出文件名或路径"
    )
    parser.add_argument(
        "--range",
        choices=("full", "loop"),
        default="full",
        help="导出完整作品，或导出指定的循环区间",
    )
    parser.add_argument("--start", type=float, help="循环区间起始时间，单位为秒")
    parser.add_argument("--end", type=float, help="循环区间结束时间，单位为秒")
    parser.add_argument(
        "--no-accompaniment",
        action="store_true",
        help="不包含伴奏、和弦、低音或鼓组轨道",
    )
    args = parser.parse_args(argv)

    try:
        if args.range == "loop" and (args.start is None or args.end is None):
            raise ValueError("导出循环区间时必须同时指定 --start 和 --end")
        if args.range == "full" and (args.start is not None or args.end is not None):
            raise ValueError("指定 --start 或 --end 时，请将 --range 设为 loop")

        score = json.loads(args.input.read_text(encoding="utf-8"))
        if not isinstance(score, dict):
            raise TypeError("输入的 music.json 根节点必须是对象")
        stem = re.sub(
            r"[^\w-]+", "-", str(score.get("title", "作品")), flags=re.UNICODE
        ).strip("-")[:80]
        output = args.out
        audio_format = args.format
        if audio_format is None and output and output.suffix.lower() in (".wav", ".mp3"):
            audio_format = output.suffix[1:].lower()
        audio_format = audio_format or "wav"
        destination = output or Path(f"{stem or '作品'}-音频.{audio_format}")
        if destination.suffix.lower() != f".{audio_format}":
            destination = destination.with_suffix(f".{audio_format}")
        if destination.resolve() == args.input.resolve():
            raise ValueError("音频输出路径不能覆盖输入作品")

        from .core import write_audio

        write_audio(
            score,
            destination,
            format=audio_format,
            include_accompaniment=not args.no_accompaniment,
            start_seconds=args.start,
            end_seconds=args.end,
        )
    except (OSError, RuntimeError, UnicodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
        parser.error(str(exc))

    duration = "完整作品" if args.range == "full" else f"{args.start:g}–{args.end:g} 秒循环区间"
    print(f"已导出{duration}的 {audio_format.upper()} 音频到 {destination}")


if __name__ == "__main__":
    main()
