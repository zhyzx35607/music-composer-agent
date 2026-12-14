#!/usr/bin/env bash
set -euo pipefail

repository="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "${TMPDIR:-/tmp}"
work_dir="$(mktemp -d "${TMPDIR:-/tmp}/ruff-midi-recovery.XXXXXX")"
work_dir="$(cd "$work_dir" && pwd)"
input_json="$work_dir/after-rain.sanitized.music.json"
output_midi="$work_dir/after-rain.mid"
report_json="$work_dir/verification.json"
trap 'status=$?; trap - EXIT; printf "work_dir=%s\ninput_json=%s\noutput_midi=%s\nreport_json=%s\nexit_code=%s\n" "$work_dir" "$input_json" "$output_midi" "$report_json" "$status"; exit "$status"' EXIT

export TMPDIR="$work_dir/tmp"
export PIP_CACHE_DIR="$work_dir/pip-cache"
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$TMPDIR" "$PIP_CACHE_DIR"
printf '{"ok": false, "status": "verification_not_run"}\n' > "$report_json"
printf 'Retained smoke artifacts: %s\n' "$work_dir"

"${PYTHON:-python3}" -m venv "$work_dir/venv"
python="$work_dir/venv/bin/python"
"$python" -m pip install -r "$repository/agent/requirements-dev.txt"
cd "$repository"
"$python" -m ruff check agent music_composer_agent

"$python" - examples/track_mix/after-rain.music.json "$input_json" <<'PY'
import json
import sys
from pathlib import Path

source = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
source["title"] = "MIDI recovery smoke"
source["description"] = "Sanitized local MIDI export smoke fixture."
source["style"] = "smoke"
source["mood"] = ["neutral"]
for track_index, track in enumerate(source["tracks"], start=1):
    track["name"] = f"Track {track_index}"
Path(sys.argv[2]).write_text(json.dumps(source, indent=2) + "\n", encoding="utf-8")
PY

"$python" -m agent.gpt_music_pipeline.music_json_to_midi "$input_json" "$output_midi"

"$python" - "$input_json" "$output_midi" "$report_json" <<'PY'
import json
import math
import sys
from pathlib import Path

import mido

source_path, midi_path, report_path = map(Path, sys.argv[1:])
source = json.loads(source_path.read_text(encoding="utf-8"))
midi = mido.MidiFile(midi_path)
ppqn = source["ticks_per_beat"]
total_ticks = round(source["total_beats"] * ppqn)
expected_tempo = round(60_000_000 / source["tempo_bpm"])
numerator, denominator = map(int, source["time_signature"].split("/"))
expected_events = []
expected_programs = []
for track_index, track in enumerate(source["tracks"], start=1):
    expected_programs.append((track_index, 0, track["channel"], track["program"]))
    for note in track["notes"]:
        start_tick = round(note["start"] * ppqn)
        end_tick = round((note["start"] + note["duration"]) * ppqn)
        expected_events.append(
            (track_index, start_tick, "note_on", track["channel"], note["pitch"], note["velocity"])
        )
        expected_events.append((track_index, end_tick, "note_off", track["channel"], note["pitch"], 0))

note_events = []
programs = []
tempos = []
time_signatures = []
track_end_ticks = []
for track_index, track in enumerate(midi.tracks):
    tick = 0
    for message in track:
        tick += message.time
        if message.type in {"note_on", "note_off"}:
            note_events.append(
                (track_index, tick, message.type, message.channel, message.note, message.velocity)
            )
        elif message.type == "program_change":
            programs.append((track_index, tick, message.channel, message.program))
        elif message.type == "set_tempo":
            tempos.append((track_index, tick, message.tempo))
        elif message.type == "time_signature":
            time_signatures.append(
                (
                    track_index,
                    tick,
                    message.numerator,
                    message.denominator,
                    message.clocks_per_click,
                    message.notated_32nd_notes_per_beat,
                )
            )
    track_end_ticks.append(tick)

last_tick = max(track_end_ticks, default=0)
seconds = midi.length
checks = {
    "format_1": midi.type == 1,
    "all_tracks": len(midi.tracks) == len(source["tracks"]) + 1,
    "all_note_events": sorted(note_events) == sorted(expected_events),
    "programs_and_channels": programs == expected_programs,
    "tempo": tempos == [(0, 0, expected_tempo)],
    "time_signature": time_signatures == [(0, 0, numerator, denominator, 24, 8)],
    "ppqn": midi.ticks_per_beat == ppqn == 480,
    "sixteen_beats": source["total_beats"] == 16 and last_tick == total_ticks == 7680,
    "track_lengths": track_end_ticks == [0] + [total_ticks] * len(source["tracks"]),
    "duration_seconds": math.isclose(seconds, 16 * expected_tempo / 1_000_000, abs_tol=1e-9)
    and math.isclose(seconds, source["duration_seconds"], abs_tol=0.00005),
}
parsed = {
    "format": midi.type,
    "tracks": len(midi.tracks),
    "note_on_count": sum(event[2] == "note_on" for event in note_events),
    "note_off_count": sum(event[2] == "note_off" for event in note_events),
    "ppqn": midi.ticks_per_beat,
    "tempo_us_per_quarter": [event[2] for event in tempos],
    "time_signatures": [f"{event[2]}/{event[3]}" for event in time_signatures],
    "track_end_ticks": track_end_ticks,
    "last_tick": last_tick,
    "total_beats": last_tick / midi.ticks_per_beat,
    "duration_seconds": seconds,
}
report = {
    "ok": all(checks.values()),
    "input_json": str(source_path),
    "output_midi": str(midi_path),
    "checks": checks,
    "parsed": parsed,
    "note_event_columns": ["track", "tick", "type", "channel", "pitch", "velocity"],
    "note_events": sorted(note_events),
    "tempo_events": tempos,
    "time_signature_events": time_signatures,
    "program_changes": programs,
}
report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"ok": report["ok"], "checks": checks, "parsed": parsed}, indent=2))
if not report["ok"]:
    raise SystemExit("MIDI verification failed; see retained verification.json")
PY
