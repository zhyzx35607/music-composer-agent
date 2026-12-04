"""Small command-line bridge for tap-rhythm pattern JSON."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from .core import add_to_score, export_midi, preview_quantization


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _pattern(path: Path) -> tuple[dict[str, Any], float, list[dict[str, Any]], int, str, bool | None]:
    pattern = _read_json(path)
    if not isinstance(pattern, dict):
        raise TypeError("pattern JSON must be an object")
    loop_beats = pattern.get("loop_beats")
    hits = pattern.get("hits")
    if not isinstance(hits, list):
        raise TypeError("pattern must contain a hits list")
    return (
        pattern,
        loop_beats,
        hits,
        pattern.get("tempo_bpm", 120),
        pattern.get("quantization", "off"),
        pattern.get("retain_original"),
    )


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="music-composer tap-rhythm")
    commands = parser.add_subparsers(dest="action", required=True)
    preview = commands.add_parser("preview", help="show original and quantized hit times")
    preview.add_argument("pattern", type=Path)
    apply = commands.add_parser("apply", help="add hits to a composition score JSON")
    apply.add_argument("pattern", type=Path)
    apply.add_argument("score", type=Path)
    apply.add_argument("--out", type=Path, required=True)
    export = commands.add_parser("export", help="write a percussion MIDI file")
    export.add_argument("pattern", type=Path)
    export.add_argument("--out", type=Path, required=True)
    for command in (apply, export):
        command.add_argument("--timing", choices=("original", "quantized"),
                             help="choose which preview timeline to keep")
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
            parser.error("choose timing in the pattern JSON or with --timing original|quantized")
        retain_original = True if retain_original is None else retain_original
        if args.action == "apply":
            score = _read_json(args.score)
            result = add_to_score(score, hits, loop_beats, tempo_bpm=tempo_bpm,
                                  quantization=quantization,
                                  retain_original=retain_original)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
            print(f"Added {len(hits)} taps to {args.out}")
        else:
            data = export_midi(hits, tempo_bpm=tempo_bpm, loop_beats=loop_beats,
                               quantization=quantization, retain_original=retain_original)
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_bytes(data)
            print(f"Exported {len(hits)} taps to {args.out}")
    except (OSError, TypeError, ValueError) as exc:
        parser.error(str(exc))
