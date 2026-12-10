from pathlib import Path

from music_composer_agent.chord_suggestions import (
    add_suggestion_track,
    suggest_for_midi,
)
from music_composer_agent.melody_variations.core import read_midi, write_midi


def _track_signature(track):
    return track.name, tuple(
        (note.pitch, note.start, note.end, note.velocity, note.channel) for note in track.notes
    )


def test_suggestions_write_a_new_track_for_the_selected_bars(tmp_path):
    example = Path(__file__).parents[3] / "examples" / "piano_roll" / "short-melody.mid"
    source = read_midi(example)
    original_tracks = tuple(_track_signature(track) for track in source.tracks)

    suggestions = suggest_for_midi(source, "C major", start_bar=2, end_bar=4)
    assert len(suggestions) >= 3
    assert len({suggestion.chords for suggestion in suggestions}) >= 3

    chosen = suggestions[1]
    composed = add_suggestion_track(source, chosen, start_bar=2)
    saved = write_midi(composed, tmp_path / "with-chords.mid")
    reopened = read_midi(saved)

    assert tuple(_track_signature(track) for track in reopened.tracks[:-1]) == original_tracks
    assert len(reopened.tracks) == len(source.tracks) + 1
    accompaniment = reopened.tracks[-1]
    assert accompaniment.name == f"和弦建议 · {chosen.name}"
    assert accompaniment.notes

    bar_ticks = 4 * reopened.ticks_per_beat
    assert {note.start for note in accompaniment.notes} == {
        bar_ticks * bar for bar in (1, 2, 3)
    }
    assert all(4 * reopened.ticks_per_beat <= note.start < note.end <= 16 * reopened.ticks_per_beat
               for note in accompaniment.notes)
