"""Command-line entry point for exporting a music.json score as WAV."""

from __future__ import annotations

import json
import re
from pathlib import Path

from music_composer_agent._cli import ChineseArgumentParser

from .core import write_wav


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(
        prog="music-composer audio-preview-export",
        description="将作品轨道渲染为普通播放器可打开的 PCM WAV 音频预览。",
    )
    parser.add_argument("input", type=Path, help="输入的 music.json 作品文件")
    parser.add_argument("--out", type=Path, help="输出的 WAV 文件路径")
    parser.add_argument(
        "--no-accompaniment",
        action="store_true",
        help="不包含标记为伴奏、和弦、低音或鼓组的音轨",
    )
    parser.add_argument("--start", type=float, help="导出起始时间，单位为秒，默认从作品开头开始")
    parser.add_argument("--end", type=float, help="导出结束时间，单位为秒，默认导出到作品结尾")
    args = parser.parse_args(argv)
    try:
        score = json.loads(args.input.read_text(encoding="utf-8"))
        if not isinstance(score, dict):
            raise TypeError("输入的 music.json 根节点必须是对象")
        stem = re.sub(r"[^\w-]+", "-", str(score.get("title", "作品")), flags=re.UNICODE).strip("-")[:80]
        destination = args.out or Path(f"{stem or '作品'}-音频预览.wav")
        if destination.resolve() == args.input.resolve():
            raise ValueError("音频预览输出路径不能覆盖输入作品")
        write_wav(
            score,
            destination,
            include_accompaniment=not args.no_accompaniment,
            start_seconds=args.start,
            end_seconds=args.end,
        )
    except (OSError, UnicodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
        parser.error(str(exc))
    duration = args.end if args.end is not None else None
    start = args.start or 0
    if duration is None:
        duration_text = "作品范围"
    else:
        duration_text = f"{max(0, duration - start):.2f} 秒"
    print(f"已导出 {duration_text} 的 WAV 音频预览到 {destination}")


if __name__ == "__main__":
    main()
