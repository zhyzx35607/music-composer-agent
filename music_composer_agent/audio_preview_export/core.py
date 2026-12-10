"""Render the workstation's note tracks to a dependency-free PCM WAV file."""

from __future__ import annotations

import io
import math
import re
import sys
import wave
from array import array
from collections.abc import Mapping
from pathlib import Path
from typing import Any

SAMPLE_RATE = 22_050
TAIL_SECONDS = 0.35
MAX_BEATS = 672
_ACCOMPANIMENT = re.compile(
    r"伴奏|和弦|节奏|鼓|backing|accompaniment|harmony|drum|percussion",
    re.IGNORECASE,
)
_BACKING_BASS = re.compile(
    r"伴奏低音|低音伴奏|backing[\s_-]*bass|bass[\s_-]*backing|低音[\s·_-]*脚步",
    re.IGNORECASE,
)


def _number(value: Any, label: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"{label}必须是有效数字")
    number = float(value)
    if not math.isfinite(number) or not minimum <= number <= maximum:
        raise ValueError(f"{label}必须在 {minimum:g} 到 {maximum:g} 之间")
    return number


def _voice(track: Mapping[str, Any]) -> str:
    if track.get("is_drum") is True:
        return "drums"
    program = track.get("program", 0)
    role = str(track.get("role", "")).lower()
    if 32 <= program <= 39:
        return "bass"
    if 40 <= program <= 51 or role == "strings":
        return "strings"
    if 4 <= program <= 7:
        return "electric"
    return "piano"


def _is_accompaniment(track: Mapping[str, Any]) -> bool:
    name = str(track.get("name", ""))
    role = str(track.get("role", ""))
    generated_by = str(track.get("generated_by", ""))
    return (
        track.get("is_drum") is True
        or bool(_ACCOMPANIMENT.search(name))
        or bool(_ACCOMPANIMENT.search(role))
        or bool(_ACCOMPANIMENT.search(generated_by))
        or bool(_BACKING_BASS.search(name))
    )


def _composition(score: Mapping[str, Any]) -> tuple[float, list[tuple[Mapping[str, Any], list[tuple[int, float, float, int]]]], float]:
    tempo = _number(score.get("tempo_bpm"), "作品速度", 40, 240)
    tracks = score.get("tracks")
    if not isinstance(tracks, list) or not tracks:
        raise ValueError("作品必须包含至少一条音轨")

    normalized_tracks: list[tuple[Mapping[str, Any], list[tuple[int, float, float, int]]]] = []
    latest_note = 0.0
    for track_index, track in enumerate(tracks):
        if not isinstance(track, dict):
            raise TypeError(f"第 {track_index + 1} 条音轨必须是对象")
        notes = track.get("notes")
        if not isinstance(notes, list):
            raise TypeError(f"第 {track_index + 1} 条音轨的音符列表格式无效")
        normalized_notes: list[tuple[int, float, float, int]] = []
        for note_index, note in enumerate(notes):
            label = f"第 {track_index + 1} 条音轨的第 {note_index + 1} 个音符"
            if not isinstance(note, dict):
                raise TypeError(f"{label}必须是对象")
            pitch_value = _number(note.get("pitch"), f"{label}音高", 0, 127)
            if not pitch_value.is_integer():
                raise ValueError(f"{label}音高必须是整数")
            start = _number(note.get("start"), f"{label}起始拍", 0, MAX_BEATS)
            duration = _number(note.get("duration"), f"{label}时值", 0.000001, MAX_BEATS)
            velocity_value = _number(note.get("velocity"), f"{label}力度", 1, 127)
            if not velocity_value.is_integer():
                raise ValueError(f"{label}力度必须是整数")
            end = start + duration
            if end > MAX_BEATS:
                raise ValueError(f"{label}超出最长作品范围")
            normalized_notes.append((int(pitch_value), start, duration, int(velocity_value)))
            latest_note = max(latest_note, end)
        normalized_tracks.append((track, normalized_notes))

    declared_end = score.get("total_beats", 0)
    if declared_end is None:
        declared_end = 0
    total_beats = _number(declared_end, "作品总拍数", 0, MAX_BEATS)
    content_end = max(total_beats, latest_note)
    if content_end <= 0:
        raise ValueError("作品没有可导出的音符")
    return tempo, normalized_tracks, content_end


def _envelope(time: float, held: float, end: float, attack: float, hold: float) -> float:
    if time < attack:
        return 0.0001 + (1 - 0.0001) * time / attack
    if time < held:
        progress = (time - attack) / max(0.0001, held - attack)
        return math.exp(math.log(max(0.0001, hold)) * max(0, progress))
    release_progress = max(0, min(1, (time - held) / max(0.0001, end - held)))
    return max(0.0001, hold) * math.exp(
        math.log(0.0001 / max(0.0001, hold)) * release_progress
    )


def _pitched_sample(voice: str, frequency: float, time: float) -> float:
    def sine(hz: float) -> float:
        return math.sin(2 * math.pi * hz * time)

    def triangle(hz: float) -> float:
        return 2 * abs(2 * ((hz * time) % 1) - 1) - 1

    def saw(hz: float) -> float:
        return 2 * ((hz * time) % 1) - 1

    if voice == "piano":
        return triangle(frequency) * 0.76 + sine(frequency * 2) * 0.24 + sine(frequency * 3) * 0.1
    if voice == "electric":
        return sine(frequency) * 0.87 + sine(frequency * 2) * 0.19 + triangle(frequency * 4) * 0.07
    if voice == "strings":
        return (
            saw(frequency * 2 ** (-9 / 1200)) * 0.36
            + saw(frequency * 2 ** (9 / 1200)) * 0.36
            + triangle(frequency) * 0.27
        )
    bass_filter = 0.65 + 0.35 * math.exp(-time * 5)
    return (saw(frequency) * 0.58 + sine(frequency * 0.5) * 0.42) * bass_filter


def _drum_sample(pitch: int, sample_rate: int) -> list[float]:
    if pitch in (35, 36):
        tail = 0.23
    elif pitch == 37:
        tail = 0.08
    elif pitch == 46:
        tail = 0.28
    elif pitch == 49:
        tail = 0.32
    elif pitch in (42, 44, 51):
        tail = 0.055
    else:
        tail = 0.16
    length = math.ceil(tail * sample_rate)
    fall = tail * 0.4
    kick = pitch in (35, 36)
    hat = pitch in (42, 44, 46, 49, 51)
    high_pass = 1 - math.exp(-2 * math.pi * 6000 / sample_rate)
    lower_cutoff = 1 - math.exp(-2 * math.pi * 600 / sample_rate)
    upper_cutoff = 1 - math.exp(-2 * math.pi * 4000 / sample_rate)
    state = 0x12345678
    low = 0.0
    lower_band = 0.0
    upper_band = 0.0
    sample: list[float] = []

    for offset in range(length):
        time = offset / sample_rate
        if time < 0.002:
            envelope = 0.0001 + (1 - 0.0001) * time / 0.002
        elif time < fall:
            envelope = math.exp(math.log(0.42) * (time - 0.002) / (fall - 0.002))
        else:
            envelope = 0.42 * math.exp(math.log(0.0001 / 0.42) * (time - fall) / (tail - fall))

        if kick:
            phase = 2 * math.pi * (42 * time + 103 * (1 - math.exp(-24 * time)) / 24)
            sample.append(math.sin(phase) * envelope)
            continue
        if pitch == 37:
            sample.append(
                (math.sin(2 * math.pi * 1700 * time) * 0.7
                 + math.sin(2 * math.pi * 900 * time) * 0.3)
                * envelope * math.exp(-time * 40)
            )
            continue

        state = (state * 1664525 + 1013904223) & 0xFFFFFFFF
        noise = state / 2147483648 - 1
        if hat:
            low += high_pass * (noise - low)
            waveform = noise - low
        else:
            lower_band += upper_cutoff * (noise - lower_band)
            upper_band += lower_cutoff * (noise - upper_band)
            waveform = (lower_band - upper_band) * 0.8 + math.sin(2 * math.pi * 180 * time) * math.exp(-time * 30) * 0.2
        sample.append(waveform * envelope)
    return sample


def _add_note(
    output: array,
    pitch: int,
    start: float,
    duration: float,
    velocity: int,
    voice: str,
    seconds_per_beat: float,
    start_seconds: float,
    sample_rate: int,
) -> None:
    start_frame = round((start * seconds_per_beat - start_seconds) * sample_rate)
    if start_frame >= len(output):
        return
    amplitude = (velocity / 127) ** 1.45 * 0.18
    if voice == "drums":
        sample = _drum_sample(pitch, sample_rate)
        length = min(len(sample), len(output) - max(0, start_frame))
        for offset in range(length):
            output[max(0, start_frame) + offset] += amplitude * sample[offset]
        return

    frequency = 440 * 2 ** ((pitch - 69) / 12)
    held = max(0.02, duration * seconds_per_beat)
    release = 0.23 if voice == "strings" else 0.11
    end = held + release
    attack = min(0.095, held * 0.5) if voice == "strings" else 0.006
    hold = 0.76 if voice == "strings" else 0.67 if voice == "bass" else 0.28
    length = min(len(output) - max(0, start_frame), math.ceil(end * sample_rate))
    for offset in range(length):
        time = offset / sample_rate
        envelope = _envelope(time, held, end, attack, hold)
        output[max(0, start_frame) + offset] += amplitude * envelope * _pitched_sample(voice, frequency, time)


def render_wav(
    score: Mapping[str, Any],
    *,
    include_accompaniment: bool = True,
    start_seconds: float | None = None,
    end_seconds: float | None = None,
) -> bytes:
    """Render the score's built-in synthesis voices into mono 16-bit PCM WAV bytes.

    ``start_seconds`` and ``end_seconds`` select a half-open playback-time range.
    The output includes a 350 ms release tail, matching the workstation's WAV renderer.
    """
    if not isinstance(score, Mapping):
        raise TypeError("作品数据必须是 JSON 对象")
    if not isinstance(include_accompaniment, bool):
        raise TypeError("是否包含伴奏必须是布尔值")
    tempo, tracks, content_end = _composition(score)
    seconds_per_beat = 60 / tempo
    content_duration = content_end * seconds_per_beat
    start = 0.0 if start_seconds is None else _number(start_seconds, "导出起始秒数", 0, content_duration)
    end = content_duration if end_seconds is None else _number(end_seconds, "导出结束秒数", 0, content_duration)
    if end <= start:
        raise ValueError("导出结束时间必须晚于起始时间")

    frame_count = max(1, math.ceil((end - start + TAIL_SECONDS) * SAMPLE_RATE))
    samples = array("f", [0.0]) * frame_count
    for track, notes in tracks:
        if not include_accompaniment and _is_accompaniment(track):
            continue
        voice = _voice(track)
        for pitch, note_start, duration, velocity in notes:
            note_end = note_start + duration
            if note_end <= start / seconds_per_beat or note_start >= end / seconds_per_beat:
                continue
            clipped_start = max(note_start, start / seconds_per_beat)
            clipped_end = min(note_end, end / seconds_per_beat)
            _add_note(
                samples,
                pitch,
                clipped_start,
                clipped_end - clipped_start,
                velocity,
                voice,
                seconds_per_beat,
                start,
                SAMPLE_RATE,
            )

    peak = max((abs(sample) for sample in samples), default=0.0)
    master_gain = 0.96 / peak if peak > 0.96 else 1.0
    pcm = array("h", (
        round(max(-1, min(1, sample * master_gain)) * 32767)
        for sample in samples
    ))
    if pcm.itemsize != 2:
        raise RuntimeError("当前 Python 环境不支持 16 位有符号 PCM")
    if sys.byteorder != "little":
        pcm.byteswap()
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return output.getvalue()


def write_wav(
    score: Mapping[str, Any],
    destination: str | Path,
    *,
    include_accompaniment: bool = True,
    start_seconds: float | None = None,
    end_seconds: float | None = None,
) -> Path:
    """Render and write a PCM WAV file, creating its parent directory if needed."""
    path = Path(destination)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(render_wav(
        score,
        include_accompaniment=include_accompaniment,
        start_seconds=start_seconds,
        end_seconds=end_seconds,
    ))
    return path
