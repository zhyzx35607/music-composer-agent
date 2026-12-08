"""命令行鼓组伴奏生成器。"""

from __future__ import annotations

from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import create_project, export_midi, save_project


def main(argv: list[str] | None = None) -> int:
    parser = ChineseArgumentParser(
        prog="music-composer drum-accompaniment",
        description="为 4/4 拍 MIDI 旋律生成流行、摇滚或轻节奏鼓轨，并保存工程和导出 MIDI。",
    )
    parser.add_argument("input", type=Path, help="输入的 MIDI 旋律文件")
    parser.add_argument("--pattern", choices=("pop", "rock", "light"), default="pop", help="鼓型：pop（流行）、rock（摇滚）或 light（轻节奏）")
    parser.add_argument("--bpm", type=int, help="作品速度，范围 40–220 BPM；默认沿用 MIDI 速度")
    parser.add_argument("--intensity", type=float, default=100, help="鼓点力度，范围 1–127，默认 100")
    parser.add_argument("--volume", type=float, default=1, help="鼓组音量，范围 0–1（也接受 0–100），默认 1")
    parser.add_argument("--start-bar", type=int, default=1, help="起始小节（从 1 开始，包含该小节）")
    parser.add_argument("--end-bar", type=int, help="结束小节（包含该小节；默认到作品末尾）")
    parser.add_argument("--project-out", type=Path, required=True, help="保存工程 JSON 的路径")
    parser.add_argument("--midi-out", type=Path, required=True, help="导出多轨 MIDI 的路径")
    args = parser.parse_args(argv)

    config = {
        "pattern": args.pattern,
        "intensity": args.intensity,
        "volume": args.volume,
        "startBar": args.start_bar,
    }
    if args.bpm is not None:
        config["bpm"] = args.bpm
    if args.end_bar is not None:
        config["endBar"] = args.end_bar
    try:
        project = create_project(args.input.read_bytes(), config)
        save_project(project, args.project_out)
        args.midi_out.parent.mkdir(parents=True, exist_ok=True)
        args.midi_out.write_bytes(export_midi(project))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"已生成 {project['drumAccompaniment']['pattern']} 鼓型，保存工程：{args.project_out}，导出 MIDI：{args.midi_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
