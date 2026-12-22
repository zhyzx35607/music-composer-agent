"""Create a small, synthetic three-track MIDI score for practice-loop demos."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf  # noqa: E402

DIVISION = 480
BAR_TICKS = DIVISION * 4


def _note(pitch: int, start: int, end: int, velocity: int = 88) -> list[Event]:
    return [
        Event(start, "midi", status=0x90, data=bytes((pitch, velocity))),
        Event(end, "midi", status=0x80, data=bytes((pitch, 0))),
    ]


def create_demo_score() -> MidiFile:
    """Return four bars of 4/4 melody and accompaniment at 480 PPQN."""
    melody_events = [
        Event(0, "meta", meta_type=0x03, payload=b"Practice Loop Melody"),
        Event(0, "midi", status=0xC0, data=b"\x00"),
    ]
    for pitch, start, end in (
        (60, 0, 480),
        (67, 1680, 2040),
        (62, 1920, 2160),
        (64, 2880, 3360),
        (65, 3840, 4320),
        (67, 5520, 6000),
        (69, 5760, 6240),
    ):
        melody_events.extend(_note(pitch, start, end))

    accompaniment_events = [
        Event(0, "meta", meta_type=0x03, payload=b"Accompaniment"),
    ]
    for bar in range(4):
        accompaniment_events.extend(_note(48 + (bar % 2) * 5, bar * BAR_TICKS, (bar + 1) * BAR_TICKS, 64))

    return MidiFile(
        1,
        DIVISION,
        [
            Track(
                [
                    Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big")),
                    Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8))),
                ]
            ),
            Track(melody_events),
            Track(accompaniment_events),
        ],
    )


def main() -> None:
    destination = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("practice-loop-source.mid")
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(write_smf(create_demo_score()))
    print(f"Wrote synthetic practice-loop score to {destination}")


if __name__ == "__main__":
    main()
