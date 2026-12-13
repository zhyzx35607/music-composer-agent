"""生成包含原创旋律与钢琴和弦伴奏的移调示例 MIDI。"""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf


TICKS_PER_QUARTER = 480
BARS = (
    ((0, 480, 60), (480, 480, 64), (960, 480, 67), (1440, 480, 69)),
    ((0, 480, 67), (480, 480, 64), (960, 480, 62), (1440, 480, 60)),
    ((0, 480, 64), (480, 480, 67), (960, 480, 69), (1440, 480, 72)),
    ((0, 480, 71), (480, 480, 69), (960, 480, 67), (1440, 480, 60)),
)
CHORDS = (
    (48, 52, 55),
    (45, 48, 52),
    (41, 45, 48),
    (43, 47, 50),
)


def melody_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="雨后散步·旋律".encode("utf-8"), order=0),
        Event(0, "meta", meta_type=0x51, payload=(60_000_000 // 96).to_bytes(3, "big"), order=1),
        Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=2),
        Event(0, "midi", status=0xC0, data=bytes((0,)), order=3),
    ]
    order = 4
    for bar_index, bar in enumerate(BARS):
        for start, duration, pitch in bar:
            tick = bar_index * 4 * TICKS_PER_QUARTER + start
            events.extend((
                Event(tick, "midi", status=0x90, data=bytes((pitch, 88)), order=order),
                Event(tick + duration, "midi", status=0x80, data=bytes((pitch, 0)), order=order + 1),
            ))
            order += 2
    events.append(Event(len(BARS) * 4 * TICKS_PER_QUARTER, "meta", meta_type=0x2F, order=order))
    return Track(events)


def accompaniment_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="雨后散步·钢琴和弦伴奏".encode("utf-8"), order=0),
        Event(0, "midi", status=0xC0, data=bytes((0,)), order=1),
    ]
    order = 2
    for bar_index, chord in enumerate(CHORDS):
        bar_start = bar_index * 4 * TICKS_PER_QUARTER
        for pitch in chord:
            events.extend((
                Event(bar_start, "midi", status=0x90, data=bytes((pitch, 54)), order=order),
                Event(bar_start + 4 * TICKS_PER_QUARTER, "midi", status=0x80, data=bytes((pitch, 0)), order=order + 1),
            ))
            order += 2
    events.append(Event(len(BARS) * 4 * TICKS_PER_QUARTER, "meta", meta_type=0x2F, order=order))
    return Track(events)


def main() -> int:
    output = Path(__file__).with_name("雨后散步.mid")
    output.write_bytes(write_smf(MidiFile(1, TICKS_PER_QUARTER, [melody_track(), accompaniment_track()])))
    print(f"已生成四小节旋律与钢琴伴奏示例：{output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
