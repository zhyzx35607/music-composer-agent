from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
)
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


def test_meter_change_clips_notes_and_repeats_preserve_track_metadata():
    source = MidiFile(
        1,
        480,
        [
            Track([
                Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8))),
                Event(2160, "meta", meta_type=0x58, payload=bytes((3, 2, 24, 8))),
            ]),
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"Lead"),
                Event(0, "midi", status=0xC0, data=b"\x05"),
                Event(2040, "midi", status=0x90, data=bytes((60, 90))),
                Event(2280, "midi", status=0x80, data=bytes((60, 0))),
            ]),
        ],
    )

    exported = read_smf(export_practice_midi(source, 2, 2, tracks=1, repeats=2))

    notes, findings = pair_notes(exported)
    assert not findings
    assert [(note.start, note.end, note.pitch) for note in notes] == [
        (120, 240, 60),
        (360, 480, 60),
    ]
    selected_track = exported.tracks[1]
    assert [
        (event.tick, event.payload)
        for event in selected_track.events
        if event.kind == "meta" and event.meta_type == 0x03
    ] == [(0, b"Lead")]
    assert [
        (event.tick, event.data)
        for event in selected_track.events
        if event.kind == "midi" and event.status & 0xF0 == 0xC0
    ] == [(0, b"\x05"), (240, b"\x05")]


def test_paired_note_before_excerpt_is_not_reintroduced_as_unmatched_note_on():
    source = MidiFile(
        0,
        480,
        [
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"Lead"),
                Event(0, "midi", status=0x90, data=bytes((48, 90))),
                Event(480, "midi", status=0x80, data=bytes((48, 0))),
                Event(1920, "midi", status=0x90, data=bytes((60, 90))),
                Event(2160, "midi", status=0x80, data=bytes((60, 0))),
            ])
        ],
    )

    exported = read_smf(export_practice_midi(source, 2, 2, tracks=0, repeats=1))

    notes, findings = pair_notes(exported)
    assert not findings
    assert [(note.start, note.end, note.pitch) for note in notes] == [(0, 240, 60)]
