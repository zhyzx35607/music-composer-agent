"""Create three local MIDI variations from a melody."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

from .core import generate_variations, read_midi, write_midi


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Input Standard MIDI file")
    parser.add_argument("--output", type=Path, required=True, help="Folder for original and variations")
    parser.add_argument("--track", type=int, default=None, help="Zero-based MIDI track containing the melody (defaults to first track with notes)")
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
