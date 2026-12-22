"""生成半音移调 CLI 的含鼓轨三轨原创示例。"""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf


TICKS_PER_QUARTER = 480
BARS = 4

# 四小节旋律，每拍一个音符，音域为 C4 到 A4。
MELODY = (
    60, 62, 64, 67,
    69, 67, 64, 62,
    60, 64, 67, 69,
    67, 64, 62, 60,
)

# 每小节一个长音和弦，音符分别位于 C3、A2、F2、G2 的三和弦内。
CHORDS = (
    (48, 52, 55),
    (45, 48, 52),
    (41, 45, 48),
    (43, 47, 50),
)


def _track_end() -> int:
    return BARS * 4 * TICKS_PER_QUARTER


def melody_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="晴天小路·旋律".encode("utf-8"), order=0),
        Event(0, "meta", meta_type=0x51, payload=(60_000_000 // 96).to_bytes(3, "big"), order=1),
        Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=2),
        Event(0, "midi", status=0xC0, data=bytes((73,)), order=3),
    ]
    order = 4
    for index, pitch in enumerate(MELODY):
        start = index * TICKS_PER_QUARTER
        events.extend(
            (
                Event(start, "midi", status=0x90, data=bytes((pitch, 88)), order=order),
                Event(start + TICKS_PER_QUARTER, "midi", status=0x80, data=bytes((pitch, 0)), order=order + 1),
            )
        )
        order += 2
    events.append(Event(_track_end(), "meta", meta_type=0x2F, order=order))
    return Track(events)


def accompaniment_track() -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload="晴天小路·和弦铺底".encode("utf-8"), order=0),
        Event(0, "midi", status=0xC1, data=bytes((0,)), order=1),
    ]
    order = 2
    for bar_index, chord in enumerate(CHORDS):
        start = bar_index * 4 * TICKS_PER_QUARTER
        end = start + 4 * TICKS_PER_QUARTER
        for pitch in chord:
            events.extend(
                (
                    Event(start, "midi", status=0x91, data=bytes((pitch, 54)), order=order),
                    Event(end, "midi", status=0x81, data=bytes((pitch, 0)), order=order + 1),
                )
            )
            order += 2
    events.append(Event(_track_end(), "meta", meta_type=0x2F, order=order))
    return Track(events)


def drum_track() -> Track:
    """创建通道 10（零基通道 9）的四小节基础鼓组轨。"""
    events = [
        Event(0, "meta", meta_type=0x03, payload="晴天小路·鼓组".encode("utf-8"), order=0),
    ]
    order = 1
    for beat_index in range(BARS * 4):
        start = beat_index * TICKS_PER_QUARTER
        end = start + 60
        # 每拍使用闭合踩镲，第一、三拍加底鼓，第二、四拍加军鼓。
        drum_notes = [(42, 58)]
        if beat_index % 4 in (0, 2):
            drum_notes.append((36, 84))
        else:
            drum_notes.append((38, 76))
        for pitch, velocity in drum_notes:
            events.extend(
                (
                    Event(start, "midi", status=0x99, data=bytes((pitch, velocity)), order=order),
                    Event(end, "midi", status=0x89, data=bytes((pitch, 0)), order=order + 1),
                )
            )
            order += 2
    events.append(Event(_track_end(), "meta", meta_type=0x2F, order=order))
    return Track(events)


def main() -> int:
    output = Path(__file__).with_name("transpose-demo.mid")
    midi = MidiFile(
        1,
        TICKS_PER_QUARTER,
        [melody_track(), accompaniment_track(), drum_track()],
    )
    output.write_bytes(write_smf(midi))
    print(f"已生成含鼓轨的三轨移调示例：{output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
