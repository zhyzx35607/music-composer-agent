"""Deterministic theory analysis. Time is measured in quarter-note beats."""
from __future__ import annotations

import copy
import math
import re
from collections import Counter
from itertools import combinations
from typing import Any

NATURALS = dict(zip("CDEFGAB", (0, 2, 4, 5, 7, 9, 11), strict=True))
NOTE_NAMES = ("C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
ACCIDENTALS = {"": 0, "#": 1, "b": -1, "-": -1, "♯": 1, "♭": -1}
MAJOR = (0, 2, 4, 5, 7, 9, 11)
MINOR = (0, 2, 3, 5, 7, 8, 10)
MODES = {
    "ionian": MAJOR, "major": MAJOR, "aeolian": MINOR, "minor": MINOR,
    "dorian": (0, 2, 3, 5, 7, 9, 10), "phrygian": (0, 1, 3, 5, 7, 8, 10),
    "lydian": (0, 2, 4, 6, 7, 9, 11), "mixolydian": (0, 2, 4, 5, 7, 9, 10),
    "locrian": (0, 1, 3, 5, 6, 8, 10), "pentatonic": (0, 2, 4, 7, 9),
    "major pentatonic": (0, 2, 4, 7, 9), "minor pentatonic": (0, 3, 5, 7, 10),
}
NUMERALS = ("I", "II", "III", "IV", "V", "VI", "VII")
CHROMATIC_STEPS = ("I", "bII", "II", "bIII", "III", "IV", "#IV", "V", "bVI", "VI", "bVII", "VII")
# Heuristic comfortable MIDI ranges for the commonly generated instruments.
PROGRAM_RANGES = {0: (21, 108), 4: (21, 108), 32: (28, 72), 33: (28, 72), 38: (24, 76),
                  40: (55, 103), 41: (48, 91), 42: (36, 84), 48: (36, 96), 62: (36, 96)}


def parse_key(key: str, mode: str | None = None) -> tuple[int, str]:
    match = re.fullmatch(r"\s*([A-Ga-g])([#b♯♭-]?)(?:\s+([a-zA-Z -]+?))?\s*", key)
    if not match:
        raise ValueError(f"unsupported key: {key}")
    name, accidental, qualifier = match.groups()
    selected = (mode or qualifier or ("minor" if name.islower() else "major")).lower().replace("-", " ")
    if selected not in MODES:
        raise ValueError(f"unsupported mode: {selected}")
    tonic = (NATURALS[name.upper()] + ACCIDENTALS[accidental]) % 12
    if mode is None and qualifier is None and name.islower():
        selected = "minor"
    return tonic, selected


def key_pitch_classes(key: str, mode: str | None = None) -> set[int]:
    """Return pitch classes for a named key or mode."""
    tonic, mode = parse_key(key, mode)
    return {(tonic + step) % 12 for step in MODES[mode]}


def bar_beats(signature: str) -> float:
    """Return the length of a bar in quarter-note beats."""
    match = re.fullmatch(r"([1-9][0-9]*)/(1|2|4|8|16|32)", signature)
    if not match or int(match[1]) > 255:
        raise ValueError(f"invalid time signature: {signature}")
    return int(match[1]) * 4 / int(match[2])


def repair_bar_drift(data: dict[str, Any], tolerance: float = 1 / 480) -> dict[str, Any]:
    """Copy and snap near-boundary onsets/endings, preserving short events."""
    if not math.isfinite(tolerance) or not 0 <= tolerance <= 0.05:
        raise ValueError("tolerance must be between 0 and 0.05 beats")
    out = copy.deepcopy(data)
    length = bar_beats(out["time_signature"])

    def snap(value: float) -> float:
        bar_boundary = round(value / length) * length
        tick_boundary = round(value * 480) / 480
        if abs(bar_boundary - value) <= tolerance:
            return bar_boundary
        if abs(tick_boundary - value) <= tolerance:
            return tick_boundary
        beat_boundary = round(value)
        if abs(beat_boundary - value) <= tolerance:
            return float(beat_boundary)
        return value

    out["total_beats"] = snap(out["total_beats"])
    if out["total_beats"] != data["total_beats"]:
        out["duration_seconds"] = out["total_beats"] * 60 / out["tempo_bpm"]
    for track in out["tracks"]:
        for event in [*track["notes"], *track.get("rests", [])]:
            original_start = event["start"]
            original_end = original_start + event["duration"]
            start, end = snap(original_start), snap(original_end)
            if abs(original_start - round(original_start * 480) / 480) <= tolerance:
                start = round(original_start * 480) / 480
            if abs(original_end - round(original_end * 480) / 480) <= tolerance:
                end = round(original_end * 480) / 480
            if end > start and (start != original_start or end != original_end):
                event["start"], event["duration"] = start, round(end - start, 10)
    return out


def _union_length(intervals: list[tuple[float, float]]) -> float:
    end = total = 0.0
    for left, right in sorted(intervals):
        total += max(0.0, right - max(end, left))
        end = max(end, right)
    return total


def _rhythm(data: dict[str, Any], length: float) -> tuple[list[dict], list[dict]]:
    bars, issues = [], []
    total = data["total_beats"]
    ticks = data.get("ticks_per_beat", 480)
    for ti, track in enumerate(data["tracks"]):
        explicit = "rests" in track
        notes, rests = track["notes"], track.get("rests", [])
        for event in [*notes, *rests]:
            if event["start"] < 0 or event["duration"] <= 0 or event["start"] + event["duration"] > total + 1e-7:
                issues.append({"track": ti, "bar": max(1, int(event["start"] // length) + 1), "code": "event_outside_score"})
            if any(abs(value * ticks - round(value * ticks)) > 1e-5 for value in
                   (event["start"], event["duration"])):
                issues.append({"track": ti, "bar": max(1, int(event["start"] // length) + 1), "code": "off_tick_grid"})
        for bi in range(math.ceil(total / length - 1e-9)):
            lo, hi = bi * length, min((bi + 1) * length, total)
            def clipped(events: list[dict], lower: float = lo, upper: float = hi) -> list[tuple[float, float]]:
                return [(max(lower, n["start"]), min(upper, n["start"] + n["duration"])) for n in events
                        if n["start"] < upper and n["start"] + n["duration"] > lower]
            sounded, silent = clipped(notes), clipped(rests)
            sounded_beats, explicit_beats = _union_length(sounded), _union_length(silent)
            covered = _union_length(sounded + silent)
            bars.append({"track": ti, "bar": bi + 1, "expected_beats": length,
                         "sounded_beats": round(sounded_beats, 8),
                         "rest_beats": round(explicit_beats if explicit else hi - lo - sounded_beats, 8)})
            for bad, code in (
                (abs(hi - lo - length) > 1e-7, "incomplete_bar"),
                (explicit and covered < hi - lo - 1e-7, "unaccounted_rest"),
                (sounded_beats + explicit_beats > covered + 1e-7, "rest_overlaps_note"),
                (sum(b - a for a, b in silent) > explicit_beats + 1e-7, "overlapping_rests"),
            ):
                if bad:
                    issues.append({"track": ti, "bar": bi + 1, "code": code})
    return bars, issues


def _chord_label(symbol: str, tonic: int, mode: str) -> str:
    if re.fullmatch(r"[b#]?[ivIV]+(?:[°ø+])?(?:7|maj7)?", symbol):
        return symbol
    match = re.match(r"^([A-G])([#b♯♭-]?)(.*)$", symbol.strip())
    if not match:
        return "?"
    root, accidental, suffix = match.groups()
    interval = (NATURALS[root] + ACCIDENTALS[accidental] - tonic) % 12
    scale = MODES[mode]
    label = NUMERALS[scale.index(interval)] if len(scale) == 7 and interval in scale else CHROMATIC_STEPS[interval]
    if (suffix.startswith("m") and not suffix.startswith("maj")) or suffix.startswith(("dim", "°", "ø")):
        label = label.lower()
    if suffix.startswith(("dim", "°")):
        label += "°"
    elif suffix.startswith("ø"):
        label += "ø"
    return label + ("maj7" if "maj7" in suffix else "7" if "7" in suffix else "")


def _infer_chords(data: dict[str, Any], length: float) -> list[str]:
    """Infer triads/sevenths from observed pitches, favoring the bass root."""
    pitched = [t for t in data["tracks"] if not t.get("is_drum")]
    notes = [n for t in pitched for n in t["notes"]]
    shapes = (("", {0, 4, 7}), ("m", {0, 3, 7}), ("dim", {0, 3, 6}),
              ("7", {0, 4, 7, 10}), ("maj7", {0, 4, 7, 11}), ("m7", {0, 3, 7, 10}))
    result = []
    for bi in range(math.ceil(data["total_beats"] / length)):
        active = [n["pitch"] for n in notes if n["start"] < (bi + 1) * length
                  and n["start"] + n["duration"] > bi * length]
        histogram = Counter(p % 12 for p in active)
        if len(histogram) < 3:
            result.append("?")
            continue
        candidates = []
        for root in sorted(histogram):
            for suffix, shape in shapes:
                target = {(root + s) % 12 for s in shape}
                if target <= histogram.keys():
                    candidates.append((len(shape), root == min(active) % 12,
                                       sum(histogram[p] for p in target), NOTE_NAMES[root] + suffix))
        result.append(max(candidates)[-1] if candidates else "?")
    return result


def _voice_warnings(pitched: list[tuple[int, dict]]) -> list[dict]:
    warnings = []
    rank = {"melody": 0, "lead": 0, "harmony": 1, "chords": 1, "accompaniment": 1, "bass": 2}
    for (i, upper), (j, lower) in combinations(pitched, 2):
        a, b = [sorted(t["notes"], key=lambda n: n["start"]) for t in (upper, lower)]
        if not a or not b:
            continue
        if (rank.get(upper.get("role"), 1), a[0]["pitch"]) > (rank.get(lower.get("role"), 1), b[0]["pitch"]):
            i, j, a, b = j, i, b, a
        by_start_a, by_start_b = {}, {}
        for note in a:
            by_start_a[note["start"]] = note["pitch"]
        for note in b:
            by_start_b[note["start"]] = note["pitch"]
        # Sweep distinct event boundaries and retain the highest active note of each voice.
        timeline: dict[float, list[tuple[int, int, int]]] = {}
        for voice, notes in enumerate((a, b)):
            for note in notes:
                timeline.setdefault(note["start"], []).append((voice, note["pitch"], 1))
                timeline.setdefault(note["start"] + note["duration"], []).append((voice, note["pitch"], -1))
        active = [Counter(), Counter()]
        was_crossed = False
        for time, events in sorted(timeline.items()):
            for voice, pitch, change in events:
                active[voice][pitch] += change
                if active[voice][pitch] == 0:
                    del active[voice][pitch]
            crossed = bool(active[0] and active[1] and max(active[0]) < max(active[1]))
            if crossed and not was_crossed:
                warnings.append({"code": "voice_crossing", "tracks": [i, j], "beat": time})
            was_crossed = crossed
        aligned = []
        for left in a:
            right = min(b, key=lambda n: abs(n["start"] - left["start"]))
            if abs(right["start"] - left["start"]) <= 1e-6:
                aligned.append((left["start"], left["pitch"], right["pitch"]))
        previous = None
        for time, p, q in aligned:
            if p < q:
                p, q = q, p
            interval = abs(p - q) % 12
            if previous:
                pp, qq = previous
                old_interval = abs(pp - qq) % 12
                same_perfect_interval = interval in (0, 7) and old_interval == interval
                if same_perfect_interval:
                    warnings.append({"code": "parallel_octaves" if interval == 0 else "parallel_fifths",
                                     "tracks": [i, j], "beat": time})
            previous = p, q
    return warnings


def analyze_music(data: dict[str, Any]) -> dict[str, Any]:
    """Score tonality, rhythm, harmonic diversity and balance; return supporting evidence."""
    tonic, mode = parse_key(data["key"], data.get("scale_mode"))
    allowed = {(tonic + step) % 12 for step in MODES[mode]}
    length = bar_beats(data["time_signature"])
    pitched = [(i, t) for i, t in enumerate(data["tracks"]) if not t.get("is_drum")]
    per_track, total, in_key = [], 0, 0
    voice_issues = _voice_warnings(pitched)
    activity = []
    for index, track in pitched:
        notes = track["notes"]
        matched = sum(n["pitch"] % 12 in allowed for n in notes)
        total += len(notes)
        in_key += matched
        activity.append(_union_length([(n["start"], n["start"] + n["duration"]) for n in notes]))
        per_track.append({"track": index, "name": track["name"], "notes": len(notes), "in_key_notes": matched,
                          "in_key_ratio": round(matched / len(notes), 4) if notes else None})
        lo, hi = PROGRAM_RANGES.get(track.get("program"), (24, 100))
        outside = [n["pitch"] for n in notes if not lo <= n["pitch"] <= hi]
        if outside:
            voice_issues.append({"code": "extreme_range", "tracks": [index], "allowed": [lo, hi],
                                 "pitches": sorted(set(outside))})
    bars, bar_errors = _rhythm(data, length)
    inferred = _infer_chords(data, length)
    chords = [_chord_label(str(c), tonic, mode) for c in data.get("chord_progression", []) if c]
    inferred = [_chord_label(c, tonic, mode) for c in inferred]
    if not chords:
        chords = inferred
    normalized = [re.sub(r"(maj)?7$", "", c) for c in chords]
    patterns = {"tonic-subdominant-dominant-tonic": ("I", "IV", "V", "I"),
                "pop-loop": ("vi", "IV", "I", "V"), "jazz-cadence": ("ii", "V", "I"),
                "minor-cadence": ("i", "iv", "V", "i")}
    progressions = [{"name": name, "start_chord": index + 1, "labels": list(pattern)}
                    for name, pattern in patterns.items() for index in range(len(chords) - len(pattern) + 1)
                    if tuple(normalized[index:index + len(pattern)]) == pattern]
    balance = (sum(activity) / (len(activity) * max(activity))) if activity and max(activity) else 1
    range_penalty = sum(w["code"] == "extreme_range" for w in voice_issues) / max(1, len(pitched))
    ratio = in_key / total if total else 1
    warnings = sorted({w["code"] for w in [*bar_errors, *voice_issues]})
    if ratio < 0.8:
        warnings.append("low_in_key_ratio")
    invalid_bars = {(e["track"], e["bar"]) for e in bar_errors}
    return {"key": data["key"], "scale_mode": mode, "in_key_ratio": round(ratio, 4),
            "rhythm_regularity": round(max(0, 1 - len(invalid_bars) / max(1, len(bars))), 4),
            "harmonic_variety": min(1, len(set(chords) - {"?"}) / 4),
            "voice_balance": round(balance * (1 - range_penalty / 2), 4), "bar_beats": length,
            "tracks": per_track, "bars": bars, "bar_errors": bar_errors, "voice_issues": voice_issues,
            "roman_numerals": chords, "inferred_roman_numerals": inferred,
            "progression_patterns": progressions, "warnings": warnings}
