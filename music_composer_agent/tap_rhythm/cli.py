"""将敲击节奏录音预览、写入作品或导出为鼓 MIDI。"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .._cli import ChineseArgumentParser
from .core import add_to_score, export_midi, preview_quantization


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _pattern(path: Path) -> tuple[dict[str, Any], float, list[dict[str, Any]], int, str, bool | None]:
    pattern = _read_json(path)
    if not isinstance(pattern, dict):
        raise TypeError("节奏文件必须是 JSON 对象")
    loop_beats = pattern.get("loop_beats")
    hits = pattern.get("hits")
    if not isinstance(hits, list):
        raise TypeError("节奏文件必须包含 hits 列表")
    return (
        pattern,
        loop_beats,
        hits,
        pattern.get("tempo_bpm", 120),
        pattern.get("quantization", "off"),
        pattern.get("retain_original"),
    )


def main(argv: list[str] | None = None) -> None:
    parser = ChineseArgumentParser(
        prog="music-composer tap-rhythm",
        description="预览敲击节奏的量化结果，将鼓点写入作品或导出 MIDI。",
    )
    commands = parser.add_subparsers(dest="action", required=True)
    preview = commands.add_parser("preview", help="查看原始及量化后的鼓点时间")
    preview.add_argument("pattern", type=Path, help="敲击节奏 JSON 文件")
    apply = commands.add_parser("apply", help="将鼓点添加到作品 JSON")
    apply.add_argument("pattern", type=Path, help="敲击节奏 JSON 文件")
    apply.add_argument("score", type=Path, help="作品乐谱 JSON 文件")
    apply.add_argument("--out", type=Path, required=True, help="输出作品 JSON 路径")
    export = commands.add_parser("export", help="导出打击乐 MIDI 文件")
    export.add_argument("pattern", type=Path, help="敲击节奏 JSON 文件")
    export.add_argument("--out", type=Path, required=True, help="输出 MIDI 文件路径")
    timing_help = "选择保留原始或量化后的时间线"
    for command in (apply, export):
        command.add_argument("--timing", choices=("original", "quantized"),
                             help=timing_help)
    args = parser.parse_args(argv)
    try:
        _raw, loop_beats, hits, tempo_bpm, quantization, retain_original = _pattern(args.pattern)
        if args.action == "preview":
            result = preview_quantization(hits, loop_beats, quantization)
            print(json.dumps(result, indent=2))
            return
        if args.timing is not None:
            retain_original = args.timing == "original"
        if quantization != "off" and not isinstance(retain_original, bool):
            parser.error("请在节奏 JSON 中选择时间线，或通过 --timing original|quantized 指定")
        retain_original = True if retain_original is None else retain_original
        if args.action == "apply":
            score = _read_json(args.score)
            result = add_to_score(score, hits, loop_beats, tempo_bpm=tempo_bpm,
                                  quantization=quantization,
                                  retain_original=retain_original)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
            print(f"已将 {len(hits)} 个敲击鼓点写入 {args.out}")
        else:
            data = export_midi(hits, tempo_bpm=tempo_bpm, loop_beats=loop_beats,
                               quantization=quantization, retain_original=retain_original)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_bytes(data)
            print(f"已将 {len(hits)} 个敲击鼓点导出到 {args.out}")
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))
