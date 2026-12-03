import subprocess
import sys

from music_composer_agent.backing_tracks import generate_arrangement, parse_progression
from music_composer_agent.melody_variations.core import read_midi


def test_chord_vocabulary_and_bar_counts():
    assert len(parse_progression("C Am | F G7 -")) == 5
    assert len(generate_arrangement("Bb Gm Eb F7").parts[0].notes) == 8
    assert generate_arrangement("C - Am", bpm=90).total_beats == 12


def test_named_tracks_channels_and_grooves():
    straight = generate_arrangement("C Am F G", "straight", 100)
    swing = generate_arrangement("C Am F G", "swing", 100)
    assert [part.name for part in straight.parts] == ["Bass", "Accompaniment", "Drums"]
    assert [part.channel for part in straight.parts] == [0, 1, 9]
    straight_drums = [note.start for note in straight.parts[2].notes if note.pitch == 42]
    swing_drums = [note.start for note in swing.parts[2].notes if note.pitch == 51]
    assert straight_drums[:4] == [0, 0.5, 1, 1.5]
    assert swing_drums[:4] == [0, 2 / 3, 1, 5 / 3]


def test_cli_output_reads_back_as_three_midi_tracks(tmp_path):
    output = tmp_path / "backing.mid"
    subprocess.run(
        [sys.executable, "-m", "music_composer_agent.backing_tracks", "--chords", "C Am F G",
         "--style", "swing", "--bpm", "100", "--out", str(output)],
        check=True,
        capture_output=True,
        text=True,
    )
    midi = read_midi(output)
    assert midi.format == 1
    assert midi.ticks_per_beat == 480
    assert [track.name for track in midi.tracks] == ["Bass", "Accompaniment", "Drums"]
    assert [track.notes[0].channel for track in midi.tracks] == [0, 1, 9]
    assert all(track.notes for track in midi.tracks)
