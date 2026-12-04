from __future__ import annotations

from music_backend.midi_timeline.midi_timeline import read_smf
from music_composer_agent.tap_rhythm import (
    add_to_score,
    choose_timing,
    export_midi,
    loop_hits,
    preview_quantization,
)


def test_loop_wrap_and_quantization_keep_an_explicit_original_choice() -> None:
    hits = [
        {"drum": "kick", "beat": 4.5, "velocity": 100},
        {"drum": "snare", "beat": 1.13, "velocity": 90},
    ]
    assert [(hit["drum"], hit["beat"]) for hit in loop_hits(hits, 4)] == [
        ("kick", 0.5), ("snare", 1.13),
    ]

    preview = preview_quantization(hits, 4, "sixteenth")
    assert [hit["beat"] for hit in preview["quantized"]] == [0.5, 1.25]
    assert choose_timing(preview, retain_original=True) == preview["original"]
    assert choose_timing(preview, retain_original=False) == preview["quantized"]


def test_score_merge_and_midi_export_use_standard_percussion_channel_and_pitches() -> None:
    score = {"tempo_bpm": 120, "total_beats": 8, "tracks": [
        {"name": "Lead", "channel": 0, "is_drum": False,
         "notes": [{"pitch": 60, "start": 0, "duration": 8, "velocity": 90}]},
    ]}
    hits = [
        {"drum": "kick", "beat": 0, "velocity": 110},
        {"drum": "snare", "beat": 1, "velocity": 100},
        {"drum": "hat", "beat": 0.5, "velocity": 72},
    ]
    composed = add_to_score(score, hits, 4, tempo_bpm=100)
    drum_track = composed["tracks"][1]
    assert drum_track["channel"] == 9 and drum_track["is_drum"] is True
    assert [note["pitch"] for note in drum_track["notes"]] == [36, 42, 38]
    assert [note["start"] for note in drum_track["notes"]] == [8, 8.5, 9]
    assert composed["tempo_bpm"] == 100
    assert composed["total_beats"] == 12 and composed["duration_seconds"] == 7.2
    assert len(score["tracks"]) == 1

    midi = read_smf(export_midi(hits, loop_beats=4))
    notes_on = [event for event in midi.tracks[1].events if event.kind == "midi" and event.status & 0xF0 == 0x90]
    assert [(event.status & 0x0F, event.data[0], event.tick) for event in notes_on] == [
        (9, 36, 0), (9, 42, 240), (9, 38, 480),
    ]

    boundary = read_smf(export_midi([{"drum": "hat", "beat": 3.99}], loop_beats=4))
    assert max(event.tick for event in boundary.tracks[1].events) == 4 * 480

