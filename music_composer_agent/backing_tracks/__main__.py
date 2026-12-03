"""Generate a bass, chord accompaniment and drum MIDI backing track."""

from __future__ import annotations

import argparse
from pathlib import Path

from .core import export_backing_track


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chords", required=True, help="One chord symbol or rest per 4/4 bar")
    parser.add_argument("--style", choices=("straight", "swing"), default="straight")
    parser.add_argument("--bpm", type=int, default=100)
    parser.add_argument("--out", type=Path, required=True, help="Output Standard MIDI file")
    args = parser.parse_args()
    try:
        arrangement = export_backing_track(args.chords, args.out, args.style, args.bpm)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Wrote {len(arrangement.parts)} MIDI tracks ({arrangement.bars} bars, {args.bpm} BPM, {args.style}) to {args.out}")


if __name__ == "__main__":
    main()
