"""Convert ChordPro rehearsal sheets or create a lyric-free chord draft."""

from __future__ import annotations

import argparse
import re
from pathlib import Path

from .core import draft_from_chords, parse_chordpro, to_chordpro, to_pdf


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    convert = commands.add_parser("convert", help="Convert a ChordPro file to PDF or ChordPro")
    convert.add_argument("input", type=Path)
    convert.add_argument("--format", choices=("pdf", "chordpro"), default="pdf")
    convert.add_argument("--out", type=Path)
    draft = commands.add_parser("draft", help="Create a lyric-free draft from chord symbols")
    draft.add_argument("--title", required=True)
    draft.add_argument("--key", default="C")
    draft.add_argument("--tempo", type=int, default=100)
    draft.add_argument("--chords", required=True, help='Chord symbols in order, for example "C Am F G"')
    draft.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "draft":
            symbols = re.split(r"\s+|\|", args.chords.strip())
            content = to_chordpro(draft_from_chords(args.title, args.key, args.tempo, symbols))
            output = args.out
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(content, encoding="utf-8")
        else:
            sheet = parse_chordpro(args.input.read_text(encoding="utf-8"))
            output = args.out or args.input.with_suffix("." + args.format)
            output.parent.mkdir(parents=True, exist_ok=True)
            if args.format == "pdf":
                output.write_bytes(to_pdf(sheet))
            else:
                output.write_text(to_chordpro(sheet), encoding="utf-8")
    except OSError as exc:
        parser.error(str(exc))
    print(f"Wrote {output}")
