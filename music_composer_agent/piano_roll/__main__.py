"""导入或导出可保存的钢琴卷帘工程。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import export_midi, import_midi, load_project, save_project


def main() -> int:
    parser = ChineseArgumentParser(description="导入和导出钢琴卷帘 MIDI 工程")
    commands = parser.add_subparsers(dest="command", required=True)

    import_command = commands.add_parser("import", help="将选定的 MIDI 轨保存为工程")
    import_command.add_argument("midi", type=Path)
    import_command.add_argument("--track", type=int, required=True, help="旋律轨编号（从 0 开始）")
    import_command.add_argument("--out", type=Path, required=True, help="工程 JSON 文件路径")

    export_command = commands.add_parser("export", help="将工程中的音符导出为 MIDI 文件")
    export_command.add_argument("project", type=Path)
    export_command.add_argument("--out", type=Path, required=True, help="输出 MIDI 文件路径")

    args = parser.parse_args()
    if args.command == "import":
        project = import_midi(args.midi.read_bytes(), args.track)
        save_project(project, args.out)
        print(f"Saved {len(project['notes'])} notes from track {args.track} to {args.out}")
    else:
        args.out.write_bytes(export_midi(load_project(args.project)))
        print(f"Exported {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
