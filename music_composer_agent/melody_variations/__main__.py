"""根据旋律在本地生成三个 MIDI 变奏版本。"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from .._cli import ChineseArgumentParser
from .core import generate_variations, read_midi, write_midi


def main() -> None:
    parser = ChineseArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="输入的标准 MIDI 文件")
    parser.add_argument("--output", type=Path, required=True, help="原曲和变奏文件的输出目录")
    parser.add_argument("--track", type=int, default=None, help="旋律 MIDI 轨编号（从 0 开始）；默认选择首条含音符的轨道")
    args = parser.parse_args()

    try:
        midi = read_midi(args.input)
        track_index = midi.melody_track_index if args.track is None else args.track
        if track_index < 0 or track_index >= len(midi.tracks):
            parser.error(f"track must be between 0 and {len(midi.tracks) - 1}")
        if not midi.tracks[track_index].notes:
            parser.error(f"track {track_index} contains no complete notes")

        args.output.mkdir(parents=True, exist_ok=True)
        original_path = args.output / "original.mid"
        shutil.copyfile(args.input, original_path)
        variations = generate_variations(midi, track_index)
        manifest = {
            "source": args.input.name,
            "selected_track": track_index,
            "original": original_path.name,
            "variations": [],
        }
        for variation in variations:
            output_path = args.output / variation.filename
            write_midi(variation.midi, output_path, variation.track_index, variation.edits)
            manifest["variations"].append({
                "name": variation.name,
                "description": variation.description,
                "filename": output_path.name,
                "changes": variation.changes,
            })
        (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
