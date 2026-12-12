from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf
from music_composer_agent.midi_import import import_midi_track, inspect_midi


def _example() -> bytes:
    return write_smf(MidiFile(1, 480, [
        Track([
            Event(0, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big"), order=0),
            Event(0, "meta", meta_type=0x2F, order=1),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Melody", order=0),
            Event(0, "midi", status=0x90, data=bytes((60, 90)), order=1),
            Event(240, "midi", status=0x80, data=bytes((60, 0)), order=2),
            Event(480, "midi", status=0x90, data=bytes((64, 80)), order=3),
            Event(960, "midi", status=0x80, data=bytes((64, 0)), order=4),
            Event(960, "meta", meta_type=0x2F, order=5),
        ]),
        Track([
            Event(0, "meta", meta_type=0x03, payload=b"Bass", order=0),
            Event(0, "midi", status=0x91, data=bytes((40, 70)), order=1),
            Event(480, "midi", status=0x81, data=bytes((40, 0)), order=2),
            Event(480, "meta", meta_type=0x2F, order=3),
        ]),
    ]))


def test_inspect_lists_named_tracks_pitch_ranges_and_tempo() -> None:
    result = inspect_midi(_example())

    assert result["tempo_bpm"] == 100
    assert [(track["name"], track["note_count"], track["pitch_range"])
            for track in result["tracks"]] == [("Melody", 2, "C4–E4"), ("Bass", 1, "E2–E2")]


def test_import_selected_track_produces_editable_score_and_original_midi_chunks() -> None:
    score = import_midi_track(_example(), track_index=1)

    assert score["tempo_bpm"] == 100
    assert score["total_beats"] == 12
    assert score["tracks"][0]["name"] == "Melody"
    assert score["tracks"][0]["notes"] == [
        {"pitch": 60, "start": 0, "duration": 0.5, "velocity": 90},
        {"pitch": 64, "start": 1, "duration": 1, "velocity": 80},
    ]
    assert len(score["midi_source"]["track_chunks"]) == 3
    assert score["midi_source"]["score_track_sources"] == [1]
