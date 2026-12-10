from __future__ import annotations

from pathlib import Path

import pytest

from music_composer_agent.chord_suggestions import (
    MelodyNote,
    add_suggestion_track,
    suggest_for_midi,
    suggest_progressions,
)
from music_composer_agent.melody_variations.core import read_midi, write_midi

EXAMPLE = Path(__file__).parents[3] / "examples" / "piano_roll" / "short-melody.mid"


def _notes(midi):
    return [[(note.pitch, note.start, note.end, note.channel) for note in track.notes]
            for track in midi.tracks]


def test_suggestions_fit_selected_melody_and_offer_single_bar_choices() -> None:
    notes = [MelodyNote(60, 0, 1), MelodyNote(64, 1, 1), MelodyNote(67, 2, 1), MelodyNote(69, 4, 1)]
    suggestions = suggest_progressions("C major", notes, start_bar=1, end_bar=1)
    assert len(suggestions) == 4
    assert len({suggestion.chords[0] for suggestion in suggestions}) == 4
    assert suggest_progressions("C major", notes, start_bar=2, end_bar=2)[0].chords == ("Am",)


def test_midi_suggestions_export_aligned_track_without_changing_source(tmp_path: Path) -> None:
    source = read_midi(EXAMPLE)
    before = _notes(source)
    suggestions = suggest_for_midi(source, "C major", start_bar=2, end_bar=3)
    result = add_suggestion_track(source, suggestions[0], start_bar=2, octave=3)
    assert _notes(source) == before

    output = write_midi(result, tmp_path / "with-chords.mid")
    exported = read_midi(output)
    assert _notes(exported)[:-1] == before
    accompaniment = exported.tracks[-1]
    assert accompaniment.name.startswith("和弦建议 · ")
    assert min(note.start for note in accompaniment.notes) == 4 * exported.ticks_per_beat


def test_invalid_key_or_measure_range_is_rejected() -> None:
    with pytest.raises(ValueError, match="调性"):
        suggest_progressions("H major", [], start_bar=1, end_bar=1)
    with pytest.raises(ValueError, match="范围"):
        suggest_progressions("C major", [], start_bar=2, end_bar=1)
    with pytest.raises(ValueError, match="拍号"):
        suggest_progressions("C major", [], start_bar=1, end_bar=1, meter="4/32")
