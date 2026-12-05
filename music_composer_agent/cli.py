"""Command-line entry point for local composition tools."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path


def section_label(value: str) -> tuple[int, str]:
    """Parse a one-based measure and its rehearsal label."""
    measure, separator, label = value.partition("=")
    if not separator or not measure.isdigit() or int(measure) < 1 or not label.strip():
        raise argparse.ArgumentTypeError("use MEASURE=LABEL, for example 1=Verse")
    return int(measure), label.strip()


def main(argv: list[str] | None = None) -> None:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "tap-rhythm":
        from .tap_rhythm.cli import main as tap_rhythm_main

        tap_rhythm_main(argv[1:])
        return
    if argv and argv[0] == "accompaniment":
        from .accompaniment.cli import main as accompaniment_main

        accompaniment_main(argv[1:])
        return
    if argv and argv[0] == "chord-sheets":
        from .chord_sheets.cli import main as chord_sheets_main

        chord_sheets_main(argv[1:])
        return
    parser = argparse.ArgumentParser(prog="music-composer")
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser(
        "export-leadsheet", help="Convert a MIDI melody to MusicXML or printable SVG"
    )
    export.add_argument(
        "input", type=Path, help="Input format 0 or 1 Standard MIDI file"
    )
    export.add_argument("--format", choices=("musicxml", "svg"), default="musicxml")
    export.add_argument(
        "--out", type=Path, help="Output path, defaults to TITLE-lead-sheet.FORMAT"
    )
    export.add_argument("--track", type=int, help="Zero-based MIDI melody track")
    export.add_argument(
        "--key", help="Key signature, for example 'Bb major' or 'D minor'"
    )
    export.add_argument("--title", help="Composition title, defaults to MIDI metadata")
    export.add_argument("--composer", default="", help="Composer credit")
    export.add_argument("--quantize", type=int, choices=(4, 8, 16, 32), default=16)
    export.add_argument(
        "--section",
        action="append",
        type=section_label,
        default=[],
        metavar="MEASURE=LABEL",
    )
    commands.add_parser("tap-rhythm", help="record, quantize, and export drum loops")
    commands.add_parser("accompaniment", help="generate and export chord accompaniment")
    commands.add_parser("chord-sheets", help="create or export lyric and chord sheets")
    args = parser.parse_args(argv)
    try:
        from .lead_sheet_export import read_lead_sheet, to_musicxml, to_svg

        sheet = read_lead_sheet(
            args.input,
            track=args.track,
            key=args.key,
            title=args.title,
            composer=args.composer,
            quantize=args.quantize,
            sections=dict(args.section),
        )
        stem = re.sub(r"[^\w-]+", "-", sheet.title, flags=re.UNICODE).strip("-")[:80]
        destination = args.out or Path(
            f"{stem or 'composition'}-lead-sheet.{args.format}"
        )
        content = to_musicxml(sheet) if args.format == "musicxml" else to_svg(sheet)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(content, encoding="utf-8")
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Exported {len(sheet.measures)} measures to {destination}")


if __name__ == "__main__":
    main()
