"""Loop, quantize, and export short keyboard-captured drum patterns."""

from __future__ import annotations

from collections.abc import Sequence
from copy import deepcopy
from math import floor, isfinite
from typing import Any, Literal

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, Track, write_smf

Drum = Literal["kick", "snare", "hat"]
Quantization = Literal["off", "eighth", "sixteenth"]
DRUM_PITCHES: dict[str, int] = {"kick": 36, "snare": 38, "hat": 42}
NOTE_DURATION = 0.125
DEFAULT_PPQN = 480


def _number(value: Any, label: str, minimum: float = 0) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not isfinite(value) or value < minimum:
        raise ValueError(f"{label} must be a finite number at least {minimum}")
    return float(value)


def _loop_length(loop_beats: Any) -> float:
    value = _number(loop_beats, "loop_beats", 0.125)
    if value > 32:
        raise ValueError("loop_beats must not exceed 32")
    return value


def loop_hits(hits: Sequence[dict[str, Any]], loop_beats: float) -> list[dict[str, Any]]:
    """Validate captured hits and wrap their positions into the loop."""
    length = _loop_length(loop_beats)
    if not isinstance(hits, (list, tuple)):
        raise TypeError("hits must be a list or tuple")
    result = []
    for hit in hits:
        if not isinstance(hit, dict):
            raise TypeError("each hit must be an object")
        drum = hit.get("drum")
        if drum not in DRUM_PITCHES:
            raise ValueError("drum must be kick, snare, or hat")
        beat = _number(hit.get("beat"), "hit beat") % length
        velocity = hit.get("velocity", 100)
        if isinstance(velocity, bool) or not isinstance(velocity, int) or not 1 <= velocity <= 127:
            raise ValueError("hit velocity must be an integer from 1 to 127")
        result.append({"drum": drum, "beat": beat, "velocity": velocity})
    return sorted(result, key=lambda hit: (hit["beat"], hit["drum"]))


def quantize_hits(
    hits: Sequence[dict[str, Any]], loop_beats: float, quantization: Quantization = "off"
) -> list[dict[str, Any]]:
    """Snap hit onsets to eighth- or sixteenth-note subdivisions and wrap."""
    steps = {"off": 0.0, "eighth": 0.5, "sixteenth": 0.25}
    if quantization not in steps:
        raise ValueError("quantization must be off, eighth, or sixteenth")
    length = _loop_length(loop_beats)
    captured = loop_hits(hits, length)
    step = steps[quantization]
    if not step:
        return captured
    return loop_hits([
        {**hit, "beat": (floor(hit["beat"] / step + 0.5) * step) % length}
        for hit in captured
    ], length)


def preview_quantization(
    hits: Sequence[dict[str, Any]], loop_beats: float, quantization: Quantization
) -> dict[str, list[dict[str, Any]]]:
    """Return both timeline versions so the UI can show an A/B preview."""
    return {
        "original": loop_hits(hits, loop_beats),
        "quantized": quantize_hits(hits, loop_beats, quantization),
    }


def choose_timing(
    preview: dict[str, list[dict[str, Any]]], *, retain_original: bool
) -> list[dict[str, Any]]:
    """Apply the user's explicit choice from a quantization preview."""
    if not isinstance(retain_original, bool):
        raise TypeError("retain_original must be a boolean")
    key = "original" if retain_original else "quantized"
    if key not in preview:
        raise ValueError("preview must contain original and quantized timelines")
    return deepcopy(preview[key])


def _retain_original_choice(quantization: Quantization, retain_original: bool | None) -> bool:
    if retain_original is not None and not isinstance(retain_original, bool):
        raise TypeError("retain_original must be a boolean")
    if quantization != "off" and retain_original is None:
        raise ValueError("choose whether to retain original timing when quantization is enabled")
    return True if retain_original is None else retain_original


def add_to_score(
    score: dict[str, Any],
    hits: Sequence[dict[str, Any]],
    loop_beats: float,
    *,
    tempo_bpm: int | None = None,
    quantization: Quantization = "off",
    retain_original: bool | None = None,
) -> dict[str, Any]:
    """Return a composition score with the captured pattern on its drum track."""
    if not isinstance(score, dict) or not isinstance(score.get("tracks"), list):
        raise TypeError("score must contain a tracks list")
    if tempo_bpm is not None and (
        isinstance(tempo_bpm, bool) or not isinstance(tempo_bpm, int) or not 40 <= tempo_bpm <= 220
    ):
        raise ValueError("tempo_bpm must be an integer from 40 to 220")
    length = _loop_length(loop_beats)
    preview = preview_quantization(hits, length, quantization)
    selected = choose_timing(
        preview, retain_original=_retain_original_choice(quantization, retain_original)
    )
    origin = max(
        [float(score.get("total_beats", 0))]
        + [float(note["start"]) + float(note["duration"])
           for track in score["tracks"] for note in track.get("notes", [])]
    )
    notes = [
        {"pitch": DRUM_PITCHES[hit["drum"]], "start": origin + hit["beat"],
         "duration": min(NOTE_DURATION, length - hit["beat"]), "velocity": hit["velocity"]}
        for hit in selected
    ]
    result = deepcopy(score)
    drum_track = next(
        (track for track in result["tracks"] if track.get("is_drum") or track.get("channel") == 9),
        None,
    )
    if drum_track is None:
        drum_track = {
            "name": "Tap rhythm", "role": "drums", "instrument": "standard_drum_kit",
            "channel": 9, "program": 0, "is_drum": True, "notes": [],
        }
        result["tracks"].append(drum_track)
    drum_track["channel"] = 9
    drum_track["is_drum"] = True
    drum_track["notes"] = sorted([*drum_track.get("notes", []), *notes], key=lambda note: note["start"])
    result["total_beats"] = origin + length
    if tempo_bpm is not None:
        result["tempo_bpm"] = tempo_bpm
    composition_tempo = result.get("tempo_bpm")
    if isinstance(composition_tempo, (int, float)) and composition_tempo > 0:
        result["duration_seconds"] = result["total_beats"] * 60 / composition_tempo
    return result


def export_midi(
    hits: Sequence[dict[str, Any]],
    *,
    tempo_bpm: int = 120,
    loop_beats: float = 4,
    quantization: Quantization = "off",
    retain_original: bool | None = None,
    ppqn: int = DEFAULT_PPQN,
) -> bytes:
    """Export a standalone format-1 MIDI file with drums on channel 10."""
    if isinstance(tempo_bpm, bool) or not isinstance(tempo_bpm, int) or not 40 <= tempo_bpm <= 220:
        raise ValueError("tempo_bpm must be an integer from 40 to 220")
    if isinstance(ppqn, bool) or not isinstance(ppqn, int) or not 1 <= ppqn <= 0x7FFF:
        raise ValueError("ppqn must be an integer from 1 to 32767")
    length = _loop_length(loop_beats)
    preview = preview_quantization(hits, length, quantization)
    selected = choose_timing(
        preview, retain_original=_retain_original_choice(quantization, retain_original)
    )
    tempo = round(60_000_000 / tempo_bpm).to_bytes(3, "big")
    meta = Track([
        Event(0, "meta", meta_type=0x03, payload=b"Tap rhythm", order=0),
        Event(0, "meta", meta_type=0x51, payload=tempo, order=1),
        Event(round(length * ppqn), "meta", meta_type=0x2F, order=2),
    ])
    events = [Event(0, "meta", meta_type=0x03, payload=b"Drums", order=0)]
    for index, hit in enumerate(selected):
        start = round(hit["beat"] * ppqn)
        end = min(round(length * ppqn), start + max(1, round(NOTE_DURATION * ppqn)))
        pitch = DRUM_PITCHES[hit["drum"]]
        events.append(Event(start, "midi", status=0x99, data=bytes((pitch, hit["velocity"])), order=2 * index + 1))
        events.append(Event(end, "midi", status=0x89, data=bytes((pitch, 0)), order=2 * index + 2))
    events.append(Event(round(length * ppqn), "meta", meta_type=0x2F, order=len(events) + 1))
    return write_smf(MidiFile(1, ppqn, [meta, Track(events)]))
