"""按小节截取 MIDI 乐句，并编排成独立的循环练习文件。"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, replace
from fractions import Fraction
from pathlib import Path

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)

_GLOBAL_META_TYPES = frozenset((0x51, 0x58, 0x59))


@dataclass(frozen=True)
class PracticeLength:
    """练习编排的长度，拍号变化时小节数仍按输入小节数计算。"""

    bars: int
    ticks: int


def _integer(value: int, label: str, minimum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ValueError(f"{label}必须是大于或等于 {minimum} 的整数")
    return value


def _midi(source: MidiFile | bytes | bytearray | str | Path) -> MidiFile:
    if isinstance(source, MidiFile):
        return source
    if isinstance(source, (str, Path)):
        return read_smf(Path(source).read_bytes())
    if isinstance(source, (bytes, bytearray, memoryview)):
        return read_smf(bytes(source))
    raise TypeError("MIDI 输入必须是 MIDI 文件路径、字节数据或 MidiFile")


def _ordered_events(midi: MidiFile) -> list[tuple[int, int, int, Event]]:
    ordered = []
    for track_index, track in enumerate(midi.tracks):
        for event_index, event in enumerate(track.events):
            ordered.append((event.tick, track_index, event.order, event_index, event))
    ordered.sort(key=lambda item: item[:4])
    return [(tick, track_index, order, event) for tick, track_index, order, _index, event in ordered]


def _meter_changes(midi: MidiFile) -> list[tuple[int, int, int]]:
    changes = [
        (tick, track_index, order, event_index, event)
        for track_index, track in enumerate(midi.tracks)
        for event_index, event in enumerate(track.events)
        if event.kind == "meta" and event.meta_type == 0x58
        for tick, order in ((event.tick, event.order),)
    ]
    changes.sort(key=lambda item: item[:4])
    effective: list[tuple[int, int, int]] = []
    for _tick, track_index, _order, _event_index, event in changes:
        if len(event.payload) < 2 or event.payload[0] == 0:
            raise ValueError("MIDI 拍号事件格式无效")
        effective.append((event.tick, event.payload[0], event.payload[1]))

    # At one tick, the last time-signature event in MIDI track order wins.
    by_tick: dict[int, tuple[int, int]] = {}
    for tick, numerator, denominator_exponent in effective:
        by_tick[tick] = numerator, denominator_exponent
    return [(tick, *meter) for tick, meter in sorted(by_tick.items())]


def _bar_boundaries(midi: MidiFile, count: int) -> list[Fraction]:
    changes = _meter_changes(midi)
    result = [Fraction(0)]
    change_index = 0
    numerator, denominator_exponent = 4, 2

    for _ in range(count):
        start = result[-1]
        while change_index < len(changes) and changes[change_index][0] <= start:
            _tick, numerator, denominator_exponent = changes[change_index]
            change_index += 1

        nominal_end = start + Fraction(
            midi.division * 4 * numerator,
            1 << denominator_exponent,
        )
        end = nominal_end
        if change_index < len(changes):
            change_tick = Fraction(changes[change_index][0])
            if start < change_tick < nominal_end:
                end = change_tick
        if end <= start:
            raise ValueError("MIDI 拍号导致的小节长度无效")
        result.append(end)

    return result


def _round_tick(tick: Fraction) -> int:
    return (2 * tick.numerator + tick.denominator) // (2 * tick.denominator)


def _track_indices(midi: MidiFile, tracks: int | Iterable[int]) -> tuple[int, ...]:
    values = (tracks,) if isinstance(tracks, int) and not isinstance(tracks, bool) else tuple(tracks)
    if not values:
        raise ValueError("至少选择一个 MIDI 轨道")
    checked = tuple(_integer(index, "轨道编号", 0) for index in values)
    if len(set(checked)) != len(checked):
        raise ValueError("轨道编号不能重复")
    if any(index >= len(midi.tracks) for index in checked):
        raise ValueError(f"轨道编号必须在 0 到 {len(midi.tracks) - 1} 之间")
    return tuple(sorted(checked))


def _global_events(midi: MidiFile) -> list[Event]:
    return [
        event
        for _tick, _track_index, _order, event in _ordered_events(midi)
        if event.kind == "meta" and event.meta_type in _GLOBAL_META_TYPES
    ]


def _global_context(events: list[Event], start: int) -> list[Event]:
    context: dict[int, Event] = {}
    for event in events:
        if event.tick <= start:
            context[event.meta_type] = event
    if 0x51 not in context:
        context[0x51] = Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big"))
    if 0x58 not in context:
        context[0x58] = Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)))
    return list(context.values())


def _is_note_event(event: Event) -> bool:
    if event.kind != "midi" or event.status & 0xF0 not in (0x80, 0x90):
        return False
    return len(event.data) >= 2


def _initial_channel_state(track: Track, start: int) -> list[Event]:
    states: dict[tuple[int, int, int], Event] = {}
    ordered = sorted(
        enumerate(track.events),
        key=lambda item: (item[1].tick, item[1].order, item[0]),
    )
    for _index, event in ordered:
        if event.tick >= start or event.kind != "midi":
            continue
        message = event.status & 0xF0
        channel = event.status & 0x0F
        if message == 0xB0 and len(event.data) == 2:
            controller = event.data[0]
            if controller == 121:
                states = {
                    key: value
                    for key, value in states.items()
                    if not (key[0] == 0xB0 and key[1] == channel)
                }
                states[(0xB0, channel, controller)] = event
            elif controller not in (120, 123):
                states[(0xB0, channel, controller)] = event
        elif message in (0xC0, 0xD0, 0xE0):
            states[(message, channel, 0)] = event
    return sorted(states.values(), key=lambda event: (event.tick, event.order))


def _initial_track_meta(track: Track, start: int) -> list[Event]:
    names: dict[int, Event] = {}
    for _index, event in sorted(
        enumerate(track.events),
        key=lambda item: (item[1].tick, item[1].order, item[0]),
    ):
        if (
            event.tick <= start
            and event.kind == "meta"
            and event.meta_type in (0x03, 0x04)
        ):
            names[event.meta_type] = event
    return list(names.values())


def _make_track_events(
    source_track: Track,
    source_midi: MidiFile,
    source_track_index: int,
    start: int,
    end: int,
    repeats: int,
    step_length: int,
) -> Track:
    notes, _findings = pair_notes(source_midi)
    track_notes = [note for note in notes if note.track == source_track_index]

    note_events: dict[int, list[tuple[int, Event]]] = {}
    used_note_indices: set[int] = set()
    for note in track_notes:
        zero_length = note.start == note.end
        if zero_length:
            if not start <= note.start < end:
                continue
            clipped_start = clipped_end = note.start
        else:
            if note.start >= end or note.end <= start:
                continue
            clipped_start = max(note.start, start)
            clipped_end = min(note.end, end)
        source_on = source_track.events[note.start_index]
        source_off = source_track.events[note.end_index]
        on = replace(source_on, tick=clipped_start - start)
        off = replace(source_off, tick=clipped_end - start)
        note_events.setdefault(note.start_index, []).append((0, on))
        note_events.setdefault(note.end_index, []).append((1, off))
        used_note_indices.update((note.start_index, note.end_index))

    for index, event in enumerate(source_track.events):
        if not _is_note_event(event) or index in used_note_indices:
            continue
        if event.status & 0xF0 == 0x90 and event.data[1] > 0:
            channel, pitch = event.status & 0x0F, event.data[0]
            if event.tick < end:
                note_events.setdefault(index, []).append(
                    (0, replace(event, tick=max(start, event.tick) - start))
                )
                note_events.setdefault(index, []).append(
                    (1, Event(end - start, "midi", status=0x80 | channel,
                              data=bytes((pitch, 0))))
                )
        elif start <= event.tick < end:
            note_events.setdefault(index, []).append((0, replace(event, tick=event.tick - start)))

    state = _initial_channel_state(source_track, start)
    track_meta = _initial_track_meta(source_track, start)
    # Store iteration and source order separately so note-offs at one phrase's
    # endpoint are written before the next phrase's tick-zero note-ons.
    scheduled: list[tuple[int, int, int, int, Event]] = []
    for repeat_index in range(repeats):
        offset = repeat_index * step_length
        for event in state:
            scheduled.append((offset, repeat_index, event.tick, event.order, replace(event, tick=offset)))
        if repeat_index == 0:
            for event in track_meta:
                scheduled.append((offset, repeat_index, event.tick, event.order, replace(event, tick=offset)))

        for index, event in enumerate(source_track.events):
            if event.kind == "meta" and event.meta_type == 0x2F:
                continue
            if event.kind == "meta" and event.meta_type in _GLOBAL_META_TYPES | {0x03, 0x04}:
                continue
            if _is_note_event(event):
                for note_order, clipped in note_events.get(index, ()):
                    scheduled.append((
                        offset,
                        repeat_index,
                        clipped.tick,
                        event.order * 2 + note_order,
                        replace(clipped, tick=offset + clipped.tick),
                    ))
                continue
            if start <= event.tick < end:
                clipped = replace(event, tick=offset + event.tick - start)
                scheduled.append((offset, repeat_index, event.tick - start, event.order, clipped))
    scheduled.sort(key=lambda item: (item[0] + item[2], item[1], item[3]))
    output = [replace(item[4], order=index) for index, item in enumerate(scheduled)]
    return Track(output)


def practice_length(
    start_bar: int,
    end_bar: int,
    repeats: int = 4,
    rest_bars: int = 0,
) -> PracticeLength:
    """按小节数计算循环练习的预计总长度。"""
    first = _integer(start_bar, "起始小节", 1)
    last = _integer(end_bar, "结束小节", 1)
    repeat_count = _integer(repeats, "重复次数", 1)
    rests = _integer(rest_bars, "间隔小节数", 0)
    if last < first:
        raise ValueError("结束小节不能早于起始小节")
    phrase_bars = last - first + 1
    return PracticeLength(
        bars=phrase_bars * repeat_count + rests * (repeat_count - 1),
        ticks=0,
    )


def build_practice_excerpt(
    source: MidiFile | bytes | bytearray | memoryview | str | Path,
    start_bar: int,
    end_bar: int,
    tracks: int | Iterable[int],
    repeats: int = 4,
    rest_bars: int = 0,
) -> MidiFile:
    """构造按小节截取并重复编排后的独立 MIDI 文档。"""
    midi = _midi(source)
    if not midi.tracks:
        raise ValueError("MIDI 文件没有轨道")
    first = _integer(start_bar, "起始小节", 1)
    last = _integer(end_bar, "结束小节", 1)
    repeat_count = _integer(repeats, "重复次数", 1)
    rests = _integer(rest_bars, "间隔小节数", 0)
    if last < first:
        raise ValueError("结束小节不能早于起始小节")
    selected_tracks = _track_indices(midi, tracks)

    boundaries = _bar_boundaries(midi, last)
    start_exact = boundaries[first - 1]
    end_exact = boundaries[last]
    start = _round_tick(start_exact)
    end = _round_tick(end_exact)
    if end <= start:
        raise ValueError("当前 MIDI 拍号无法用 PPQN 刻度表示所选小节")
    phrase_length = end - start

    meters = _meter_changes(midi)
    active_numerator, active_denominator_exponent = 4, 2
    for tick, numerator, denominator_exponent in meters:
        if tick > end:
            break
        active_numerator, active_denominator_exponent = numerator, denominator_exponent
    rest_ticks = _round_tick(
        Fraction(
            midi.division * 4 * active_numerator * rests,
            1 << active_denominator_exponent,
        )
    )
    step_length = phrase_length + rest_ticks
    total_ticks = phrase_length + step_length * (repeat_count - 1)

    global_events = _global_events(midi)
    global_track_events: list[Event] = []
    start_context = _global_context(global_events, start)
    for repeat_index in range(repeat_count):
        offset = repeat_index * step_length
        for event in start_context:
            global_track_events.append(replace(event, tick=offset))
        for event in global_events:
            if start < event.tick < end:
                global_track_events.append(replace(event, tick=offset + event.tick - start))
    global_track_events.sort(key=lambda event: (event.tick, event.order))
    conductor = Track([
        replace(event, order=index) for index, event in enumerate(global_track_events)
    ])

    output_tracks = [conductor]
    for track_index in selected_tracks:
        output_tracks.append(
            _make_track_events(
                midi.tracks[track_index], midi, track_index, start, end,
                repeat_count, step_length,
            )
        )

    # A meta event at the final endpoint is useful to DAWs when calculating the
    # total duration, while the MIDI writer supplies EOT as well.
    for track in output_tracks:
        track.events = [event for event in track.events if not (event.kind == "meta" and event.meta_type == 0x2F)]
        track.events.append(Event(total_ticks, "meta", meta_type=0x06,
                                  payload="练习片段结束".encode(), order=len(track.events)))
    return MidiFile(1, midi.division, output_tracks)


def export_practice_midi(
    source: MidiFile | bytes | bytearray | memoryview | str | Path,
    start_bar: int,
    end_bar: int,
    tracks: int | Iterable[int],
    repeats: int = 4,
    rest_bars: int = 0,
) -> bytes:
    """返回可直接另存或交给现有播放器导入的练习 MIDI 字节。"""
    return write_smf(build_practice_excerpt(source, start_bar, end_bar, tracks, repeats, rest_bars))


__all__ = [
    "PracticeLength",
    "build_practice_excerpt",
    "export_practice_midi",
    "practice_length",
]
