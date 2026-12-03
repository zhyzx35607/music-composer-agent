"""Add a pop, rock, or swing backing band to a melody MIDI file."""

from __future__ import annotations

import argparse
from pathlib import Path

from .core import export_arrangement


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)
    arrange = subparsers.add_parser("arrange", help="Arrange a monophonic melody in four-beat bars")
    arrange.add_argument("melody", type=Path, help="Input Standard MIDI melody")
    arrange.add_argument("--chords", required=True, help="One chord (or N.C.) per 4/4 bar")
    arrange.add_argument("--style", choices=("pop", "rock", "swing"), default="pop")
    arrange.add_argument("--bpm", type=int, help="Tempo in BPM; defaults to the MIDI tempo or 100")
    arrange.add_argument("--volume", type=float, default=0.8,
                         help="Backing volume from 0 (silent) to 1 (full), default 0.8")
    arrange.add_argument("--track", type=int, help="Zero-based melody MIDI track; defaults to first track with notes")
    arrange.add_argument("--out", type=Path, required=True, help="Output base path for .mid and .wav")
    args = parser.parse_args()
    try:
        arrangement, midi_path, wav_path = export_arrangement(
            args.melody, args.chords, args.out, args.style, args.bpm, args.volume, args.track,
        )
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Arranged {arrangement.bars} bars at {arrangement.bpm} BPM ({arrangement.style})")
    print(f"MIDI: {midi_path}")
    print(f"WAV:  {wav_path}")


if __name__ == "__main__":
    main()
