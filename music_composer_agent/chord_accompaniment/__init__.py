"""按小节生成确定性的钢琴和弦伴奏，并加入原 MIDI 作品。"""

from .core import (
    Chord,
    Note,
    add_chord_track,
    compose_midi,
    default_progression,
    generate_notes,
    parse_chord,
    parse_progression,
)

__all__ = [
    "Chord",
    "Note",
    "add_chord_track",
    "compose_midi",
    "default_progression",
    "generate_notes",
    "parse_chord",
    "parse_progression",
]
