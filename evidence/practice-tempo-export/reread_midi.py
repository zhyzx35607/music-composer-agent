from __future__ import annotations

import hashlib
import json
from pathlib import Path

import mido


def _read_export(
    artifact_directory: Path,
    score: dict,
    filename: str,
    ratio: float,
) -> dict:
    midi_path = artifact_directory / filename
    midi = mido.MidiFile(midi_path, charset="utf-8")

    actual_notes = []
    actual_programs = []
    actual_tempos = []
    actual_track_names = []
    actual_time_signatures = []
    for track_index, track in enumerate(midi.tracks):
        absolute_tick = 0
        for message in track:
            absolute_tick += message.time
            if message.type == "track_name":
                actual_track_names.append((track_index, message.name))
            elif message.type == "set_tempo":
                actual_tempos.append((track_index, absolute_tick, message.tempo))
            elif message.type == "time_signature":
                actual_time_signatures.append(
                    (track_index, absolute_tick, message.numerator, message.denominator)
                )
            elif message.type == "program_change":
                actual_programs.append(
                    (track_index, absolute_tick, message.channel, message.program)
                )
            elif message.type in {"note_on", "note_off"}:
                note_type = message.type
                if note_type == "note_on" and message.velocity == 0:
                    note_type = "note_off"
                velocity = message.velocity if note_type == "note_on" else 0
                actual_notes.append(
                    (
                        track_index,
                        absolute_tick,
                        note_type,
                        message.channel,
                        message.note,
                        velocity,
                    )
                )

    expected_notes = []
    for track_index, track in enumerate(score["tracks"], start=1):
        for note in track["notes"]:
            start_tick = round(note["start"] * midi.ticks_per_beat)
            end_tick = round((note["start"] + note["duration"]) * midi.ticks_per_beat)
            expected_notes.extend(
                [
                    (
                        track_index,
                        start_tick,
                        "note_on",
                        track["channel"],
                        note["pitch"],
                        note["velocity"],
                    ),
                    (track_index, end_tick, "note_off", track["channel"], note["pitch"], 0),
                ]
            )
    expected_tempos = [
        (0, event["tick"], round(event["microseconds_per_beat"] / ratio))
        for event in score["tempo_events"]
    ]
    expected_programs = [
        (track_index, 0, track["channel"], track["program"])
        for track_index, track in enumerate(score["tracks"], start=1)
    ]
    expected_track_names = [(0, score["title"])] + [
        (track_index, track["name"])
        for track_index, track in enumerate(score["tracks"], start=1)
    ]
    expected_time_signature = [(0, 0, 4, 4)]

    checks = {
        "format_division_and_track_count": (
            midi.type == 1
            and midi.ticks_per_beat == score["ticks_per_beat"]
            and len(midi.tracks) == len(score["tracks"]) + 1
        ),
        "note_positions_pitches_velocities_and_channels": sorted(actual_notes)
        == sorted(expected_notes),
        "tempo_ticks_and_scaled_values": actual_tempos == expected_tempos,
        "track_names_and_structure": actual_track_names == expected_track_names,
        "programs_and_channels": actual_programs == expected_programs,
        "time_signature": actual_time_signatures == expected_time_signature,
    }
    return {
        "ok": all(checks.values()),
        "artifact": filename,
        "artifact_sha256": hashlib.sha256(midi_path.read_bytes()).hexdigest(),
        "artifact_bytes": midi_path.stat().st_size,
        "tempo_ratio": ratio,
        "checks": checks,
        "note_events": [list(event) for event in sorted(actual_notes)],
        "tempo_events": [list(event) for event in actual_tempos],
        "track_names": [list(event) for event in actual_track_names],
        "program_changes": [list(event) for event in actual_programs],
        "time_signatures": [list(event) for event in actual_time_signatures],
    }


def main() -> None:
    artifact_directory = Path(__file__).resolve().parent
    score = json.loads(
        (artifact_directory / "practice-tempo.music.json").read_text(encoding="utf-8")
    )
    exports = [
        _read_export(
            artifact_directory,
            score,
            "practice-tempo-original-rate.mid",
            1.0,
        ),
        _read_export(
            artifact_directory,
            score,
            "practice-tempo-75-percent.mid",
            0.75,
        ),
    ]
    comparison = {
        "note_events_unchanged_between_exports": (
            exports[0]["note_events"] == exports[1]["note_events"]
        ),
        "track_names_unchanged_between_exports": (
            exports[0]["track_names"] == exports[1]["track_names"]
        ),
        "programs_and_channels_unchanged_between_exports": (
            exports[0]["program_changes"] == exports[1]["program_changes"]
        ),
        "time_signature_unchanged_between_exports": (
            exports[0]["time_signatures"] == exports[1]["time_signatures"]
        ),
    }
    report = {
        "ok": all(export["ok"] for export in exports) and all(comparison.values()),
        "reader": "mido",
        "source": "practice-tempo.music.json",
        "exports": exports,
        "comparisons": comparison,
    }
    report_path = artifact_directory / "independent-reread.json"
    report_path.write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if not report["ok"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
