"""Export deterministic original arrangements and their theory reports."""
import argparse
import json
from pathlib import Path

from agent.generators import STYLES, generate
from agent.gpt_music_pipeline.music_json_to_midi import write_midi_from_music_json
from agent.music_theory import analyze_music


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("style", choices=STYLES)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--key")
    parser.add_argument("--bars", type=int, default=8)
    parser.add_argument("--output", type=Path, required=True, help="Output path without a file extension")
    args = parser.parse_args()
    try:
        score = generate(args.style, seed=args.seed, key=args.key, bars=args.bars)
    except ValueError as exc:
        parser.error(str(exc))
    write_midi_from_music_json(score, args.output.with_suffix(".mid"))
    for suffix, data in ((".json", score), (".theory.json", analyze_music(score))):
        args.output.with_suffix(suffix).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
