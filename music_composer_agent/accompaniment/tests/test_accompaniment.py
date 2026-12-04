from music_backend.midi_timeline.midi_timeline import read_smf
from music_composer_agent.accompaniment import generate_accompaniment, parse_chord
from music_composer_agent.accompaniment.cli import main


def test_chord_spelling_and_seventh_qualities():
    assert parse_chord("C").intervals == (0, 4, 7)
    assert parse_chord("Am").intervals == (0, 3, 7)
    assert parse_chord("Bb7").root == 10
    assert parse_chord("Bb7").intervals == (0, 4, 7, 10)


def test_meter_and_bars_per_chord_expand_the_progression():
    accompaniment = generate_accompaniment("C | Am", "block", meter="3/4", bars_per_chord=2)
    assert accompaniment.total_beats == 12
    assert min(note.start for note in accompaniment.notes) == 0
    assert max(note.start for note in accompaniment.notes) < 12


def test_styles_generate_deterministic_notes_in_midi_range():
    for style in ("block", "broken", "bass"):
        first = generate_accompaniment("F#m7 | D | E7", style, meter="3/4", density=3, register=1)
        second = generate_accompaniment("F#m7 | D | E7", style, meter="3/4", density=3, register=1)
        assert first == second
        assert first.notes
        assert all(0 <= note.pitch <= 127 for note in first.notes)
        assert all(0 <= note.start < first.total_beats for note in first.notes)
        assert all(note.start + note.duration <= first.total_beats for note in first.notes)


def test_cli_writes_metered_midi_tracks(tmp_path):
    output = tmp_path / "accompaniment.mid"
    main(["--chords", "C Am", "--style", "broken", "--meter", "3/4",
          "--bars-per-chord", "2", "--out", str(output)])
    midi = read_smf(output.read_bytes())
    names = [
        next(event.payload.decode("utf-8") for event in track.events
             if event.kind == "meta" and event.meta_type == 0x03)
        for track in midi.tracks
    ]
    assert names == ["Accompaniment", "Broken Piano"]
    assert any(event.kind == "meta" and event.meta_type == 0x58
               and event.payload[:2] == bytes((3, 2)) for event in midi.tracks[0].events)
