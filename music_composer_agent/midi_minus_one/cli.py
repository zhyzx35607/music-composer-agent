"""列出 MIDI 音轨并导出指定声部的伴奏练习版本。"""

from __future__ import annotations

import sys
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from .._cli import ChineseArgumentParser


def _field(track: Any, name: str, default: Any = None) -> Any:
    if isinstance(track, Mapping):
        return track.get(name, default)
    return getattr(track, name, default)


def _track_index(track: Any) -> int:
    index = _field(track, "track_index", _field(track, "index"))
    if index is None:
        raise ValueError("音轨信息缺少原始 SMF 音轨编号")
    return int(index)


def _track_name(track: Any) -> str:
    name = _field(track, "name", "")
    return str(name).strip() or f"未命名音轨（原始轨道 {_track_index(track)}）"


def _instrument(track: Any) -> str:
    instrument = _field(track, "instrument", _field(track, "instrument_name"))
    if instrument is None or str(instrument).strip() == "":
        program = _field(track, "program")
        return "未知" if program is None else f"MIDI 乐器编号 {int(program)}"
    if isinstance(instrument, int):
        return f"MIDI 乐器编号 {instrument}"
    return str(instrument)


def _note_count(track: Any) -> int:
    count = _field(track, "note_count", 0)
    return int(count)


def _same_file(source: Path, destination: Path) -> bool:
    if source.resolve() == destination.resolve():
        return True
    try:
        return source.samefile(destination)
    except FileNotFoundError:
        return False


def _parser() -> ChineseArgumentParser:
    parser = ChineseArgumentParser(
        prog="music-composer midi-minus-one",
        description="查看 MIDI 音轨，或移除指定声部并导出练习伴奏。",
    )
    commands = parser.add_subparsers(dest="command", required=True)

    list_tracks = commands.add_parser("list", help="列出 MIDI 音轨信息")
    list_tracks.add_argument("input", metavar="输入文件", type=Path, help="输入的标准 MIDI 文件")

    export = commands.add_parser("export", help="移除指定声部并导出 MIDI")
    export.add_argument("input", metavar="输入文件", type=Path, help="输入的标准 MIDI 文件")
    export.add_argument(
        "--exclude-track",
        metavar="轨道编号",
        type=int,
        action="append",
        required=True,
        help="要排除的原始 SMF 音轨编号，从 0 开始；可重复指定",
    )
    export.add_argument(
        "--out",
        metavar="输出文件",
        type=Path,
        required=True,
        help="另存 MIDI 文件的路径；不能覆盖输入文件",
    )
    return parser


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    parser = _parser()
    args = parser.parse_args(argv)

    from .core import export_minus_one, inspect_tracks

    try:
        tracks = list(inspect_tracks(args.input))
        if args.command == "list":
            print("原始 SMF 音轨编号\t名称\t乐器\t音符数")
            for track in tracks:
                print(
                    f"{_track_index(track)}\t{_track_name(track)}\t"
                    f"{_instrument(track)}\t{_note_count(track)}"
                )
            return

        if _same_file(args.input, args.out):
            raise ValueError("输出路径不能覆盖输入 MIDI 文件")

        excluded_indices = list(dict.fromkeys(args.exclude_track))
        tracks_by_index = {_track_index(track): track for track in tracks}
        unknown = [index for index in excluded_indices if index not in tracks_by_index]
        if unknown:
            values = "、".join(str(index) for index in unknown)
            raise ValueError(f"找不到原始 SMF 音轨编号：{values}")

        args.out.parent.mkdir(parents=True, exist_ok=True)
        excluded_tracks = export_minus_one(args.input, args.out, excluded_indices)
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))

    print(f"已导出伴奏 MIDI 到：{args.out}")
    print("实际排除声部：")
    for track in excluded_tracks:
        print(
            f"- 原始轨道 {_track_index(track)}："
            f"{_track_name(track)}（{_instrument(track)}）"
        )


if __name__ == "__main__":
    main()
