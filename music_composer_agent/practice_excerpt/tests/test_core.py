from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, read_smf
from music_composer_agent.practice_excerpt import export_practice_midi


def test_initial_track_state_precedes_tick_zero_note_after_serialization():
    source = MidiFile(
        1,
        480,
        [
            Track([
                Event(1440, "midi", status=0xC0, data=b"\x05", order=0),
                Event(1560, "meta", meta_type=0x03, payload=b"Melody", order=1),
                Event(1920, "midi", status=0x90, data=bytes((60, 90)), order=2),
                Event(2040, "midi", status=0x80, data=bytes((60, 0)), order=3),
            ]),
        ],
    )

    exported = read_smf(export_practice_midi(source, 2, 2, tracks=0, repeats=1))

    tick_zero_events = [event for event in exported.tracks[1].events if event.tick == 0]
    assert [(event.kind, event.meta_type, event.status) for event in tick_zero_events] == [
        ("midi", None, 0xC0),
        ("meta", 0x03, 0),
        ("midi", None, 0x90),
    ]
