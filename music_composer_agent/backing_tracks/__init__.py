"""Chord progression to deterministic three-part backing-track MIDI."""

from .core import (
    Arrangement,
    Chord,
    Note,
    Part,
    export_backing_track,
    generate_arrangement,
    parse_chord,
    parse_progression,
    write_midi,
)

__all__ = [
    "Arrangement",
    "Chord",
    "Note",
    "Part",
    "export_backing_track",
    "generate_arrangement",
    "parse_chord",
    "parse_progression",
    "write_midi",
]
