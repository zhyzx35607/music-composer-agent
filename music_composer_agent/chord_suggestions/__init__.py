"""按调性与旋律小节生成和弦建议，并写入独立 MIDI 伴奏轨。"""

from .core import (
    ChordSuggestion,
    MelodyNote,
    add_suggestion_track,
    suggest_for_midi,
    suggest_progressions,
)

__all__ = [
    "ChordSuggestion",
    "MelodyNote",
    "add_suggestion_track",
    "suggest_for_midi",
    "suggest_progressions",
]
