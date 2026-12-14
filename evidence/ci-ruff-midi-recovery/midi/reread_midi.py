from __future__ import annotations

import copy
import hashlib
import json
import math
from pathlib import Path

import mido


def main() -> None:
    artifact_directory = Path(__file__).resolve().parent
    repository = artifact_directory.parents[2]
    original = json.loads((repository / "examples/track_mix/after-rain.music.json").read_text())
    sanitized = json.loads((artifact_directory / "after-rain.sanitized.music.json").read_text())
    report = json.loads((artifact_directory / "verification.json").read_text())
    expected_sanitized = copy.deepcopy(original)
    expected_sanitized.update(
        title="MIDI recovery smoke",
        description="Sanitized local MIDI export smoke fixture.",
        style="smoke",
        mood=["neutral"],
    )
    for track_index, track in enumerate(expected_sanitized["tracks"], start=1):
        track["name"] = f"Track {track_index}"

    midi_path = artifact_directory / "after-rain.mid"
    midi = mido.MidiFile(midi_path)
    ppqn = original["ticks_per_beat"]
    expected_events = []
    for track_index, track in enumerate(original["tracks"], start=1):
        for note in track["notes"]:
            expected_events.extend(
                [
                    (track_index, round(note["start"] * ppqn), "note_on", track["channel"], note["pitch"], note["velocity"]),
                    (track_index, round((note["start"] + note["duration"]) * ppqn), "note_off", track["channel"], note["pitch"], 0),
                ]
            )

    note_events, programs, tempos, time_signatures, track_end_ticks = [], [], [], [], []
    for track_index, track in enumerate(midi.tracks):
        tick = 0
        for message in track:
            tick += message.time
            if message.type in {"note_on", "note_off"}:
                note_events.append((track_index, tick, message.type, message.channel, message.note, message.velocity))
            elif message.type == "program_change":
                programs.append((track_index, tick, message.channel, message.program))
            elif message.type == "set_tempo":
                tempos.append((track_index, tick, message.tempo))
            elif message.type == "time_signature":
                time_signatures.append((track_index, tick, message.numerator, message.denominator, message.clocks_per_click, message.notated_32nd_notes_per_beat))
        track_end_ticks.append(tick)

    expected_tempo = round(60_000_000 / original["tempo_bpm"])
    numerator, denominator = map(int, original["time_signature"].split("/"))
    total_ticks = round(original["total_beats"] * ppqn)
    digest = hashlib.sha256(midi_path.read_bytes()).hexdigest()
    checks = {
        "sanitization_changes_only_metadata": sanitized == expected_sanitized,
        "midi_sha256": digest == "12ad28207ef6d8963c5222ef10915231b3ba30981c2ce0a105288feab63a8079",
        "format_and_tracks": midi.type == 1 and len(midi.tracks) == len(original["tracks"]) + 1,
        "ppqn": midi.ticks_per_beat == ppqn == 480,
        "all_original_note_events": sorted(note_events) == sorted(expected_events),
        "programs_and_channels": programs == [(track_index, 0, track["channel"], track["program"]) for track_index, track in enumerate(original["tracks"], start=1)],
        "tempo": tempos == [(0, 0, expected_tempo)],
        "time_signature": time_signatures == [(0, 0, numerator, denominator, 24, 8)],
        "whole_work_length": track_end_ticks == [0] + [total_ticks] * len(original["tracks"]),
        "duration_seconds": math.isclose(midi.length, original["total_beats"] * expected_tempo / 1_000_000, abs_tol=1e-9)
        and math.isclose(midi.length, original["duration_seconds"], abs_tol=0.00005),
        "recorded_smoke_report": report["ok"] is True and all(report["checks"].values())
        and report["note_events"] == [list(event) for event in sorted(note_events)]
        and report["tempo_events"] == [list(event) for event in tempos]
        and report["time_signature_events"] == [list(event) for event in time_signatures]
        and report["program_changes"] == [list(event) for event in programs]
        and report["parsed"]["track_end_ticks"] == track_end_ticks,
    }
    result = {
        "ok": all(checks.values()),
        "checks": checks,
        "midi_sha256": digest,
        "midi_bytes": midi_path.stat().st_size,
        "note_on_count": sum(event[2] == "note_on" for event in note_events),
        "note_off_count": sum(event[2] == "note_off" for event in note_events),
        "tempo_us_per_quarter": expected_tempo,
        "time_signature": original["time_signature"],
        "track_end_ticks": track_end_ticks,
        "beats": max(track_end_ticks) / midi.ticks_per_beat,
        "bars": original["total_beats"] / (numerator * 4 / denominator),
        "duration_seconds": midi.length,
    }
    print(json.dumps(result, indent=2))
    if not result["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
