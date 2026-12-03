"""Four-beat pop, rock, and swing backing bands for melody MIDI files."""

from .core import (
    Arrangement,
    Chord,
    Note,
    Part,
    export_arrangement,
    generate_arrangement,
    parse_chord,
    parse_progression,
    write_arrangement_midi,
    write_arrangement_wav,
)

__all__ = [
    "Arrangement",
    "Chord",
    "Note",
    "Part",
    "export_arrangement",
    "generate_arrangement",
    "parse_chord",
    "parse_progression",
    "write_arrangement_midi",
    "write_arrangement_wav",
]
