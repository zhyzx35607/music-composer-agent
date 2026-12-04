"""Generate a playable piano or bass accompaniment MIDI file."""

from __future__ import annotations

import argparse
import math
from pathlib import Path

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf

from .core import TICKS_PER_BEAT, generate_accompaniment


def write_midi(accompaniment, path: str | Path) -> Path:
    """Export a standalone accompaniment as format-1 Standard MIDI."""
    destination = Path(path)
    destination.parent.mkdir(parents=True, exist_ok=True)
    numerator, denominator = map(int, accompaniment.meter.split("/"))
    tempo = round(60_000_000 / accompaniment.bpm)
    metadata = Track([
        Event(0, "meta", meta_type=0x03, payload=b"Accompaniment", order=0),
        Event(0, "meta", meta_type=0x51, payload=tempo.to_bytes(3, "big"), order=1),
        Event(0, "meta", meta_type=0x58,
              payload=bytes((numerator, int(math.log2(denominator)), 24, 8)), order=2),
    ])
    events = [
        Event(0, "meta", meta_type=0x03, payload=accompaniment.name.encode("utf-8"), order=0),
        Event(0, "midi", status=0xC0, data=bytes((accompaniment.program,)), order=1),
    ]
    for index, note in enumerate(accompaniment.notes):
        start = round(note.start * TICKS_PER_BEAT)
        end = max(start + 1, round((note.start + note.duration) * TICKS_PER_BEAT))
        events.append(Event(start, "midi", status=0x90, data=bytes((note.pitch, note.velocity)), order=10 + index * 2))
        events.append(Event(end, "midi", status=0x80, data=bytes((note.pitch, 0)), order=9 + index * 2))
    part = Track(events)
    destination.write_bytes(write_smf(MidiFile(1, TICKS_PER_BEAT, [metadata, part])))
    return destination


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--chords", required=True, help="Chord symbols separated by spaces or bars")
    parser.add_argument("--style", choices=("block", "broken", "bass"), default="block")
    parser.add_argument("--bpm", type=int, default=100)
    parser.add_argument("--meter", default="4/4", help="Time signature, for example 4/4 or 3/4")
    parser.add_argument("--bars-per-chord", type=int, default=1)
    parser.add_argument("--register", type=int, default=0, help="Octave shift from -2 to +2")
    parser.add_argument("--density", type=int, default=2, help="Attacks per beat/bar from 1 to 4")
    parser.add_argument("--out", type=Path, required=True, help="Output Standard MIDI file")
    args = parser.parse_args(argv)
    try:
        part = generate_accompaniment(
            args.chords, args.style, bpm=args.bpm, meter=args.meter,
            bars_per_chord=args.bars_per_chord, register=args.register, density=args.density,
        )
        output = write_midi(part, args.out)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(f"Wrote {len(part.notes)} notes across {part.total_beats:g} beats to {output}")


if __name__ == "__main__":
    main()
