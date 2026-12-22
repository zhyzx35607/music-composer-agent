"""Generate the MIDI transpose CLI example."""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf  # noqa: E402


TICKS_PER_QUARTER = 480
BARS = 4
END_TICK = BARS * 4 * TICKS_PER_QUARTER
MELODY = (60, 64, 67, 69, 67, 64, 62, 60, 64, 67, 69, 72, 71, 69, 67, 60)
CHORDS = (
    (48, 52, 55),
    (45, 48, 52),
    (41, 45, 48),
    (43, 47, 50),
)


def _note_events(
    tick: int,
    duration: int,
    pitch: int,
    velocity: int,
    channel: int,
    order: int,
) -> tuple[Event, Event]:
    return (
        Event(tick, "midi", status=0x90 | channel, data=bytes((pitch, velocity)), order=order),
        Event(
            tick + duration,
            "midi",
            status=0x80 | channel,
            data=bytes((pitch, 0)),
            order=order + 1,
        ),
    )


def melody_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="雨后散步·旋律".encode("utf-8"), order=0),
        Event(0, "meta", meta_type=0x51, payload=(60_000_000 // 92).to_bytes(3, "big"), order=1),
        Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=2),
        Event(0, "midi", status=0xC0, data=bytes((73,)), order=3),
    ]
    order = 4
    for index, pitch in enumerate(MELODY):
        events.extend(_note_events(index * TICKS_PER_QUARTER, TICKS_PER_QUARTER, pitch, 88, 0, order))
        order += 2
    events.append(Event(END_TICK, "meta", meta_type=0x2F, order=order))
    return Track(events)


def accompaniment_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="雨后散步·和弦".encode("utf-8"), order=0),
        Event(0, "midi", status=0xC1, data=bytes((0,)), order=1),
    ]
    order = 2
    for bar_index, chord in enumerate(CHORDS):
        start = bar_index * 4 * TICKS_PER_QUARTER
        for pitch in chord:
            events.extend(_note_events(start, 4 * TICKS_PER_QUARTER, pitch, 54, 1, order))
            order += 2
    events.append(Event(END_TICK, "meta", meta_type=0x2F, order=order))
    return Track(events)


def drum_track() -> Track:
    events = [Event(0, "meta", meta_type=0x03, payload="雨后散步·鼓组".encode("utf-8"), order=0)]
    order = 1
    for beat_index in range(BARS * 4):
        start = beat_index * TICKS_PER_QUARTER
        beat_drums = [(42, 58), (36, 84) if beat_index % 4 in (0, 2) else (38, 76)]
        for pitch, velocity in beat_drums:
            events.extend(_note_events(start, 60, pitch, velocity, 9, order))
            order += 2
    events.append(Event(END_TICK, "meta", meta_type=0x2F, order=order))
    return Track(events)


def main() -> int:
    output = Path(__file__).with_name("transpose-demo.mid")
    midi = MidiFile(1, TICKS_PER_QUARTER, [melody_track(), accompaniment_track(), drum_track()])
    output.write_bytes(write_smf(midi))
    print(f"已生成 MIDI 移调示例：{output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
