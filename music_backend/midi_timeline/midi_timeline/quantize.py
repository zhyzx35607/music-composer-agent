"""Strength-controlled grid/swing quantization with duration and overlap rules."""

from __future__ import annotations

from collections import defaultdict
from copy import deepcopy
from dataclasses import replace
from fractions import Fraction

from .model import Event, MidiFile
from .notes import Finding, Note, pair_notes


class QuantizationError(ValueError):
    """Raised when the requested overlap or note-pairing policy cannot hold."""

    def __init__(self, findings: list[Finding]):
        self.findings = tuple(findings)
        super().__init__(findings[0].message if findings else "quantization constraints cannot be satisfied")


def _fraction(value: Fraction | float | str, name: str) -> Fraction:
    try:
        if isinstance(value, Fraction):
            result = value
        elif isinstance(value, float):
            result = Fraction(str(value))
        else:
            result = Fraction(value)
    except (ValueError, ZeroDivisionError, TypeError) as exc:
        raise ValueError(f"{name} must be a finite rational number") from exc
    return result


def _nearest_integer(value: Fraction) -> int:
    # All tick positions are nonnegative; ties resolve toward the later tick.
    return (2 * value.numerator + value.denominator) // (2 * value.denominator)


def _snap(tick: int, grid: Fraction, swing: Fraction, strength: Fraction) -> int:
    around = tick // grid
    candidates: list[Fraction] = []
    for index in range(max(0, around - 3), around + 5):
        point = grid * index
        if index & 1:
            point += grid * swing
        candidates.append(point)
    target = min(candidates, key=lambda point: (abs(point - tick), point))
    moved = Fraction(tick) + strength * (target - tick)
    return max(0, _nearest_integer(moved))


def _overlap_findings(notes: list[Note], positions: dict[tuple[int, int], list[int]]) -> list[Finding]:
    groups: dict[tuple[int, int, int], list[Note]] = defaultdict(list)
    for note in notes:
        start, end = positions[(note.track, note.start_index)]
        groups[(note.track, note.channel, note.pitch)].append(
            replace(note, start=start, end=end)
        )
    findings: list[Finding] = []
    for (track, channel, pitch), group in sorted(groups.items()):
        group.sort(key=lambda note: (note.start, note.end, note.start_order, note.start_index))
        furthest_end = -1
        for note in group:
            if note.start < furthest_end:
                findings.append(Finding(
                    "quantized_note_overlap",
                    f"quantized note overlaps another note on channel {channel}, pitch {pitch}",
                    track,
                    note.start,
                    channel,
                    pitch,
                ))
            furthest_end = max(furthest_end, note.end)
    return findings


def _constrain_overlaps(
    notes: list[Note],
    positions: dict[tuple[int, int], list[int]],
    min_duration: int,
    policy: str,
) -> list[Finding]:
    groups: dict[tuple[int, int, int], list[Note]] = defaultdict(list)
    for note in notes:
        groups[(note.track, note.channel, note.pitch)].append(note)
    findings: list[Finding] = []
    for (track, channel, pitch), group in sorted(groups.items()):
        group.sort(
            key=lambda note: (
                positions[(note.track, note.start_index)][0],
                positions[(note.track, note.start_index)][1],
                note.start_order,
                note.start_index,
            )
        )
        previous: Note | None = None
        for note in group:
            start, end = positions[(note.track, note.start_index)]
            if previous is not None:
                prev_start, prev_end = positions[(previous.track, previous.start_index)]
                if start < prev_end:
                    overlap_tick = start
                    if policy == "error":
                        findings.append(Finding(
                            "quantized_note_overlap",
                            f"quantization would overlap same-key notes on channel {channel}, pitch {pitch}",
                            track,
                            overlap_tick,
                            channel,
                            pitch,
                        ))
                    elif policy == "truncate":
                        if prev_start + min_duration <= start:
                            positions[(previous.track, previous.start_index)][1] = start
                            findings.append(Finding(
                                "overlap_truncated",
                                f"previous same-key note was shortened to avoid overlap on channel {channel}, pitch {pitch}",
                                track,
                                start,
                                channel,
                                pitch,
                            ))
                        else:
                            # A prior note cannot be shortened without violating
                            # its minimum, so move this note just past it.
                            duration = max(min_duration, end - start)
                            shifted_start = prev_end
                            positions[(note.track, note.start_index)] = [shifted_start, shifted_start + duration]
                            findings.append(Finding(
                                "overlap_shifted",
                                f"note was moved to preserve minimum duration on channel {channel}, pitch {pitch}",
                                track,
                                shifted_start,
                                channel,
                                pitch,
                            ))
            # Re-read in case this note was moved by the overlap resolver.
            start, end = positions[(note.track, note.start_index)]
            previous = note
    if policy == "error" and findings:
        raise QuantizationError(findings)
    return findings


def quantize_midi(
    midi: MidiFile,
    grid_ticks: Fraction | float | str,
    strength: Fraction | float | str = Fraction(1),
    swing: Fraction | float | str = Fraction(0),
    min_duration: int = 1,
    same_pitch_overlap: str = "allow",
    pairing_policy: str = "fifo",
) -> tuple[MidiFile, list[Finding]]:
    """Quantize paired notes while preserving all non-note event contents.

    ``grid_ticks`` is the spacing between grid points. Odd-indexed points move
    later by ``swing * grid_ticks``; swing is constrained to ``[0, 1/2)`` so
    the grid stays ordered. Strength interpolates from the original tick
    (zero) to its nearest straight or swung point (one). Output note endpoints
    are integer MIDI ticks, with half ticks rounded upward.

    ``same_pitch_overlap`` governs transformed same-track/channel/pitch note
    intervals: ``allow`` retains overlaps and reports them, ``truncate``
    shortens or moves notes as needed to satisfy non-overlap and minimum
    duration, and ``error`` raises :class:`QuantizationError`. Pairing
    ambiguity is separately controlled by ``pairing_policy``.
    """
    grid = _fraction(grid_ticks, "grid_ticks")
    strength_value = _fraction(strength, "strength")
    swing_value = _fraction(swing, "swing")
    if grid < 1:
        raise ValueError("grid_ticks must be at least one tick")
    if not 0 <= strength_value <= 1:
        raise ValueError("strength must be between 0 and 1 inclusive")
    if not 0 <= swing_value < Fraction(1, 2):
        raise ValueError("swing must be between 0 and 1/2 (exclusive) inclusive")
    if not isinstance(min_duration, int) or min_duration < 1:
        raise ValueError("min_duration must be a positive integer number of ticks")
    if same_pitch_overlap not in {"allow", "truncate", "error"}:
        raise ValueError("same_pitch_overlap must be 'allow', 'truncate', or 'error'")
    if pairing_policy not in {"fifo", "lifo", "error"}:
        raise ValueError("pairing_policy must be 'fifo', 'lifo', or 'error'")

    notes, findings = pair_notes(midi, same_pitch_overlap=pairing_policy)
    positions: dict[tuple[int, int], list[int]] = {}
    for note in notes:
        start = _snap(note.start, grid, swing_value, strength_value)
        end = _snap(note.end, grid, swing_value, strength_value)
        if end - start < min_duration:
            end = start + min_duration
        positions[(note.track, note.start_index)] = [start, end]

    if same_pitch_overlap == "truncate":
        findings.extend(_constrain_overlaps(notes, positions, min_duration, "truncate"))
    elif same_pitch_overlap == "error":
        overlaps = _overlap_findings(notes, positions)
        if overlaps:
            raise QuantizationError(overlaps)
    else:
        findings.extend(_overlap_findings(notes, positions))

    transformed = deepcopy(midi)
    by_track: dict[int, dict[int, int]] = defaultdict(dict)
    for note in notes:
        start, end = positions[(note.track, note.start_index)]
        by_track[note.track][note.start_index] = start
        by_track[note.track][note.end_index] = end

    for track_index, track in enumerate(transformed.tracks):
        updated: list[tuple[int, Event]] = []
        tick_changes = by_track.get(track_index, {})
        for event_index, event in enumerate(track.events):
            tick = tick_changes.get(event_index, event.tick)
            updated.append((event_index, replace(event, tick=tick)))
        updated.sort(key=lambda item: (item[1].tick, getattr(item[1], "order", item[0]), item[0]))
        track.events = [replace(event, order=order) for order, (_old_index, event) in enumerate(updated)]

    return transformed, findings
