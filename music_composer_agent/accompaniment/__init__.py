"""Chord progression accompaniment generation."""

from .core import (
    Accompaniment,
    Chord,
    Note,
    Style,
    generate_accompaniment,
    parse_chord,
    parse_progression,
)

__all__ = [
    "Accompaniment",
    "Chord",
    "Note",
    "Style",
    "generate_accompaniment",
    "parse_chord",
    "parse_progression",
]
