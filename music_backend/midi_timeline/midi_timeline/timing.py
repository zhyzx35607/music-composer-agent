"""Exact piecewise tempo conversion for PPQN Standard MIDI Files."""

from __future__ import annotations

from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass
from fractions import Fraction

DEFAULT_TEMPO_US = 500_000


def _as_fraction(value: Fraction | float | str) -> Fraction:
    if isinstance(value, Fraction):
        return value
    if isinstance(value, float):
        return Fraction(str(value))
    return Fraction(value)


def _round_fraction(value: Fraction, mode: str) -> int | Fraction:
    if mode == "exact":
        return value
    if mode == "floor":
        return value.numerator // value.denominator
    if mode == "ceil":
        return -((-value.numerator) // value.denominator)
    if mode == "nearest":
        # Half ticks round away from zero. Time and tick values are nonnegative.
        return (2 * value.numerator + value.denominator) // (2 * value.denominator)
    raise ValueError("rounding must be 'nearest', 'floor', 'ceil', or 'exact'")


@dataclass(frozen=True)
class TempoSegment:
    tick: int
    time: Fraction
    microseconds_per_quarter: int


class TempoMap:
    """A canonical tempo map whose time values are exact rational seconds.

    Tempo events on the same tick are ordered by track index and then event
    order. The last event in that ordering is effective at the shared tick.
    The MIDI default of 500,000 microseconds per quarter note applies before
    the first tempo event.
    """

    def __init__(self, ppqn: int, changes: Iterable[tuple[int, int]] = ()) -> None:
        if not isinstance(ppqn, int) or ppqn <= 0 or ppqn > 0x7FFF:
            raise ValueError("division must be positive PPQN; SMPTE timing is unsupported")
        self.ppqn = ppqn

        by_tick: dict[int, int] = {}
        for tick, tempo in changes:
            if not isinstance(tick, int) or tick < 0:
                raise ValueError("tempo event ticks must be nonnegative integers")
            if not isinstance(tempo, int) or tempo <= 0 or tempo > 0xFFFFFF:
                raise ValueError("tempo must be a positive 24-bit microseconds-per-quarter value")
            by_tick[tick] = tempo

        normalized = sorted(by_tick.items())
        # Keep a segment at zero even when the first change occurs later.
        if not normalized or normalized[0][0] != 0:
            normalized.insert(0, (0, DEFAULT_TEMPO_US))
        elif normalized[0][0] == 0:
            # A tempo change at tick zero supersedes the default.
            pass

        segments: list[TempoSegment] = []
        current_time = Fraction(0)
        previous_tick = 0
        previous_tempo = DEFAULT_TEMPO_US
        for tick, tempo in normalized:
            if tick:
                current_time += Fraction((tick - previous_tick) * previous_tempo,
                                         self.ppqn * 1_000_000)
            segments.append(TempoSegment(tick, current_time, tempo))
            previous_tick = tick
            previous_tempo = tempo
        self.segments = tuple(segments)
        self._ticks = tuple(segment.tick for segment in self.segments)
        self._times = tuple(segment.time for segment in self.segments)

    @classmethod
    def from_midi(cls, midi: object) -> TempoMap:
        division = getattr(midi, "division", None)
        if not isinstance(division, int) or division <= 0 or division & 0x8000:
            raise ValueError("SMPTE or invalid MIDI timing division is unsupported")
        changes: list[tuple[int, int, int, int, int]] = []
        for track_index, track in enumerate(getattr(midi, "tracks", ())):
            for event_index, event in enumerate(track.events):
                if getattr(event, "kind", None) != "meta" or getattr(event, "meta_type", None) != 0x51:
                    continue
                payload = bytes(getattr(event, "payload", b""))
                if len(payload) != 3:
                    raise ValueError("tempo meta event must contain exactly three payload bytes")
                tempo = int.from_bytes(payload, "big")
                if tempo == 0:
                    raise ValueError("tempo meta event cannot specify zero microseconds per quarter")
                tick = getattr(event, "tick", None)
                order = getattr(event, "order", event_index)
                if not isinstance(tick, int) or tick < 0:
                    raise ValueError("tempo event ticks must be nonnegative integers")
                changes.append((tick, track_index, int(order), event_index, tempo))
        changes.sort(key=lambda item: item[:4])
        # Assigning into the constructor in sorted order makes the last event
        # for a tick win deterministically across tracks and event order.
        return cls(division, ((tick, tempo) for tick, _track, _order, _index, tempo in changes))

    def tick_to_time(self, tick: int) -> Fraction:
        """Return the exact elapsed time in seconds at an absolute tick."""
        if not isinstance(tick, int) or tick < 0:
            raise ValueError("tick must be a nonnegative integer")
        index = bisect_right(self._ticks, tick) - 1
        segment = self.segments[index]
        return segment.time + Fraction((tick - segment.tick) * segment.microseconds_per_quarter,
                                       self.ppqn * 1_000_000)

    def time_to_tick(
        self,
        time: Fraction | float | str,
        rounding: str = "nearest",
    ) -> int | Fraction:
        """Convert seconds to ticks, with an exact rational mode available.

        ``rounding='exact'`` returns the rational tick coordinate. Other modes
        return an integer, with nearest ties rounded upward.
        """
        seconds = _as_fraction(time)
        if seconds < 0:
            raise ValueError("time must be nonnegative")
        index = bisect_right(self._times, seconds) - 1
        segment = self.segments[index]
        exact_tick = Fraction(segment.tick) + (
            (seconds - segment.time) * self.ppqn * 1_000_000
            / segment.microseconds_per_quarter
        )
        return _round_fraction(exact_tick, rounding)

    def tick_to_microseconds(self, tick: int) -> Fraction:
        """Return exact elapsed microseconds, useful when avoiding float APIs."""
        return self.tick_to_time(tick) * 1_000_000
