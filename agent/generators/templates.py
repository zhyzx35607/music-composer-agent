"""Six deterministic arrangement templates with original seedable melodies."""
from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Any

from agent.music_theory.analysis import MAJOR, MINOR, NOTE_NAMES, bar_beats, parse_key


@dataclass(frozen=True)
class Style:
    title: str
    tempo: int
    signature: str
    programs: tuple[int, int, int]
    mood: str
    minor: bool
    progression: tuple[int, ...]
    rhythm: tuple[float, ...]


STYLES = {
    "classical": Style("Sonata in Miniature", 112, "3/4", (0, 0, 42), "graceful", False,
                       (0, 3, 4, 0, 5, 1, 4, 0), (0, .5, 1, 2)),
    "lofi": Style("Dust on the Window", 76, "4/4", (4, 4, 33), "mellow", True,
                  (0, 5, 2, 6), (0, .75, 1.5, 2.75)),
    "jazz": Style("Late Train Swing", 126, "4/4", (65, 0, 32), "playful", False,
                  (1, 4, 0, 0), (0, 2/3, 1, 1+2/3, 2, 2+2/3, 3)),
    "jpop": Style("Paper Lantern Parade", 150, "4/4", (0, 48, 33), "bright", False,
                  (5, 3, 0, 4), (0, .5, 1.5, 2, 2.5, 3.5)),
    "synthwave": Style("Afterimage Drive", 104, "4/4", (81, 89, 38), "nostalgic", True,
                       (0, 5, 2, 6), (0, 1, 1.5, 2.5, 3)),
    "cinematic": Style("Over the Glass Ridge", 84, "6/8", (40, 48, 42), "expansive", True,
                       (0, 5, 2, 6, 0, 3, 4, 0), (0, .5, 1.5)),
}


def _degree(scale: tuple[int, ...], degree: int) -> int:
    return scale[degree % 7] + 12 * (degree // 7)


def generate(style: str, *, seed: int = 0, key: str | None = None, bars: int = 8) -> dict[str, Any]:
    """Create a schema-compatible arrangement without API calls or a synth."""
    template = STYLES[style]
    if not isinstance(bars, int) or isinstance(bars, bool) or not 1 <= bars <= 32:
        raise ValueError("bars must be an integer from 1 to 32")
    key = key or ("A minor" if template.minor else "C major")
    tonic, mode = parse_key(key)
    if mode not in {"major", "minor"}:
        raise ValueError("the arrangement templates support major and minor keys")
    scale = MINOR if mode == "minor" else MAJOR
    beats = bar_beats(template.signature)
    total = bars * beats
    seconds = total * 60 / template.tempo
    rng = random.Random(seed)
    roles = [("Melody", "melody", "Lead"), ("Harmony", "harmony", "Chords"),
             ("Bass", "bass", "Bass")]
    tracks = [{"name": name, "role": role, "instrument": instrument, "channel": i,
               "program": template.programs[i], "is_drum": False, "notes": []}
              for i, (name, role, instrument) in enumerate(roles)]
    if style not in {"classical", "cinematic"}:
        tracks.append({"name": "Drums", "role": "drums", "instrument": "Drum kit", "channel": 9,
                       "program": 0, "is_drum": True, "notes": []})
    chords = []

    def add(track: int, pitch: int, start: float, duration: float, velocity: int) -> None:
        # Shared 480 PPQ ensures rhythm matches the serialized MIDI grid.
        start_tick, end_tick = round(start * 480), round((start + duration) * 480)
        tracks[track]["notes"].append({"pitch": pitch, "start": start_tick / 480,
                                      "duration": (end_tick - start_tick) / 480, "velocity": velocity})

    motif = tuple(rng.choice((-1, 0, 1, 2, 4)) for _ in range(len(template.rhythm)))
    for bar in range(bars):
        start = bar * beats
        degree = template.progression[bar % len(template.progression)]
        seventh = style in {"jazz", "lofi"}
        intervals = [_degree(scale, degree + d) for d in ((0, 2, 4, 6) if seventh else (0, 2, 4))]
        third, fifth = intervals[1] - intervals[0], intervals[2] - intervals[0]
        quality = "dim" if fifth == 6 else "m" if third == 3 else ""
        if seventh:
            quality = ("ø7" if fifth == 6 else "m7" if third == 3 else
                       "maj7" if intervals[3] - intervals[0] == 11 else "7")
        chords.append(NOTE_NAMES[(tonic + intervals[0]) % 12] + quality)
        for index, onset in enumerate(template.rhythm):
            next_onset = (*template.rhythm[1:], beats)[index]
            melodic_step = motif[index] if bar % 4 < 2 else motif[-1 - index]
            if index == 0:
                melodic_step = 0
            pitch = 60 + tonic + _degree(scale, (degree + melodic_step) % 7)
            gate = 1 if style in {"classical", "cinematic"} else .83
            add(0, pitch, start + onset, (next_onset - onset) * gate, 80 + rng.randrange(15))
        if style == "classical":
            alberti = [intervals[i] for i in (0, 2, 1, 2, 0, 2)]
            for index, offset in enumerate(alberti):
                add(1, 48 + tonic + offset, start + index / 2, .5, 65 + index % 2 * 5)
        elif style in {"lofi", "jazz", "jpop"}:
            stabs = {"lofi": (.25, 2.25), "jazz": (2/3, 2+2/3), "jpop": (0, 1.5, 2.5)}[style]
            for onset in stabs:
                for offset in intervals:
                    add(1, 48 + tonic + offset, start + onset, min(1.25, beats - onset), 63)
        else:
            for offset in intervals:
                add(1, 48 + tonic + offset, start, beats, 70)
        if style == "jazz":
            bass_steps = (0, 2, 4, 5)
        elif style == "synthwave":
            bass_steps = (0, 0, 7, 0, 0, 7, 0, 4)
        elif style == "cinematic":
            bass_steps = (0,)
        else:
            bass_steps = (0, 4)
        step_beats = beats / len(bass_steps)
        for index, step in enumerate(bass_steps):
            bass_base = 48 if style in {"cinematic", "classical"} else 36
            add(2, bass_base + tonic + _degree(scale, degree + step), start + index * step_beats,
                step_beats * (.86 if style != "cinematic" else 1), 72)
        if len(tracks) == 4:
            for index in range(8):
                onset = index / 2 if index % 2 == 0 or style != "jazz" else index // 2 + 2/3
                add(3, 51 if style == "jazz" else 42, start + onset, .125, 49 + index % 2 * 8)
            for beat in ((0, 1, 2, 3) if style == "synthwave" else (0, 2)):
                add(3, 36, start + beat, .18, 92 if style != "jazz" else 62)
            for beat in (1, 3):
                add(3, 38, start + beat, .16, 87 if style != "jazz" else 65)
    for track in tracks:
        track["notes"].sort(key=lambda n: (n["start"], n["pitch"]))
    return {"version": "1.0", "title": template.title, "description": "Original deterministic arrangement",
            "key": key, "style": style, "mood": [template.mood], "tempo_bpm": template.tempo,
            "time_signature": template.signature, "ticks_per_beat": 480, "total_beats": total,
            "duration_seconds": seconds, "chord_progression": chords, "tracks": tracks}
