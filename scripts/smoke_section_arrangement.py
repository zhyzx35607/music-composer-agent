"""Run the section-arranger browser workflow and independently verify its MIDI."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import pair_notes, read_smf  # noqa: E402

DIVISION = 480
EXPECTED_TRACKS = [("Lead", 0), ("Keys", 1), ("Bass", 2), ("Kit", 9)]
EXPECTED_TRACK_NAMES = ["Afterglow", *(name for name, _channel in EXPECTED_TRACKS)]
ARRANGEMENT = [
    (0, 0, None),
    (8, 8, 81),
    (16, 16, None),
    (8, 24, 84),
]


def artifact_directory() -> Path:
    temporary_root = Path(os.environ.get("TMPDIR", tempfile.gettempdir())).expanduser()
    temporary_root.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix="section-arrangement-smoke-", dir=temporary_root))


def check_prerequisites(environment: dict[str, str]) -> str:
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    package = FRONTEND / "node_modules" / "@playwright" / "test"
    if not package.is_dir() or not playwright.exists():
        raise RuntimeError(
            "Frontend dependencies are missing. Install them separately with "
            "`npm ci --prefix frontend`; this smoke runner never installs dependencies."
        )

    node = shutil.which("node")
    npm = shutil.which("npm")
    if node is None or npm is None:
        raise RuntimeError("Both node and npm must be available on PATH.")

    check_browser = (
        "const { existsSync } = require('node:fs'); "
        "const { chromium } = require('@playwright/test'); "
        "const executable = chromium.executablePath(); "
        "if (!existsSync(executable)) { "
        "console.error(`Cached Chromium executable not found: ${executable}`); "
        "process.exit(1); } "
        "console.log(executable);"
    )
    result = subprocess.run(
        [node, "-e", check_browser],
        cwd=FRONTEND,
        env=environment,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode:
        browser_cache = environment.get(
            "PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")
        )
        detail = result.stderr.strip() or result.stdout.strip()
        raise RuntimeError(
            "A cached Playwright Chromium is required; this smoke runner never installs browsers. "
            f"Checked PLAYWRIGHT_BROWSERS_PATH={browser_cache!r}. {detail}"
        )
    return result.stdout.strip().splitlines()[-1]


def run_browser_smoke(artifacts: Path, environment: dict[str, str]) -> None:
    environment.update({
        "CI": "1",
        "TMPDIR": str(artifacts / "tmp"),
        "SECTION_ARRANGER_ARTIFACT_DIR": str(artifacts),
        "SECTION_ARRANGER_SCREENSHOT_OUTPUT": str(artifacts / "section-arranger.png"),
        "SECTION_ARRANGER_MIDI_OUTPUT": str(artifacts / "section-arranger.mid"),
    })
    Path(environment["TMPDIR"]).mkdir(parents=True, exist_ok=True)
    output_dir = artifacts / "playwright-output"
    log_path = artifacts / "playwright.log"
    command = [
        "npm", "run", "test:e2e", "--",
        "--workers=1", "--output", str(output_dir),
        "e2e/section-arranger.spec.mjs",
    ]
    with log_path.open("w", encoding="utf-8") as log:
        result = subprocess.run(command, cwd=FRONTEND, env=environment, stdout=log, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError(f"Playwright exited with status {result.returncode}; see {log_path}")


def track_name(track: object) -> str:
    return next(
        (
            event.payload.decode("utf-8")
            for event in track.events
            if event.kind == "meta" and event.meta_type == 0x03
        ),
        "",
    )


def demo_tracks() -> list[dict[str, object]]:
    chords = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 69]]
    phrases = [[72, 76, 79, 74], [72, 76, 81, 79], [77, 76, 72, 69], [74, 71, 69, 67]]
    tracks: list[dict[str, object]] = [
        {"name": name, "channel": channel, "notes": []}
        for name, channel in EXPECTED_TRACKS
    ]

    def add(track_index: int, pitch: int, start: float, duration: float, velocity: int) -> None:
        tracks[track_index]["notes"].append({
            "pitch": pitch,
            "start": start,
            "duration": duration,
            "velocity": velocity,
        })

    for bar in range(8):
        start = bar * 4
        chord = chords[bar % 4]
        for index, pitch in enumerate(phrases[bar % 4]):
            adjusted_pitch = pitch + (5 if bar == 7 and index == 3 else 0)
            add(0, adjusted_pitch, start + [0, 1, 2.5, 3.25][index],
                [0.75, 1.25, 0.5, 0.75][index], 92 if index == 0 else 78)
        for index, pitch in enumerate(chord):
            add(1, pitch, start + index * 0.125, 3.5 - index * 0.125, 60)
        add(2, chord[0] - 24, start, 1.75, 88)
        add(2, chord[2] - 24, start + 2, 1.75, 74)
        for index in range(8):
            add(3, 42, start + index * 0.5, 0.125, 47 if index % 2 else 65)
        add(3, 36, start, 0.25, 107)
        add(3, 36, start + 2.5, 0.25, 87)
        add(3, 38, start + 1, 0.25, 101)
        add(3, 38, start + 3, 0.25, 98)
    return tracks


def expected_arranged_notes() -> list[list[tuple[int, int, int, int, int]]]:
    expected: list[list[tuple[int, int, int, int, int]]] = [[] for _ in EXPECTED_TRACKS]
    source_tracks = demo_tracks()
    for source_start, arrangement_start, edited_first_lead_pitch in ARRANGEMENT:
        source_end = source_start + 8
        for track_index, track in enumerate(source_tracks):
            for note_index, note in enumerate(track["notes"]):
                note_start = note["start"]
                note_end = note_start + note["duration"]
                clipped_start = max(note_start, source_start)
                clipped_end = min(note_end, source_end)
                if clipped_end <= clipped_start:
                    continue
                pitch = note["pitch"]
                if (track_index == 0 and edited_first_lead_pitch is not None and
                        note_index == source_start // 4 * 4):
                    pitch = edited_first_lead_pitch
                arranged_start = arrangement_start + clipped_start - source_start
                arranged_end = arrangement_start + clipped_end - source_start
                expected[track_index].append((
                    track["channel"], pitch, note["velocity"],
                    round(arranged_start * DIVISION), round(arranged_end * DIVISION),
                ))
    return [sorted(notes) for notes in expected]


def verify_midi(midi_path: Path) -> dict[str, object]:
    midi = read_smf(midi_path.read_bytes())
    assert midi.format == 1, f"expected SMF format 1, got {midi.format}"
    assert midi.division == DIVISION, f"expected {DIVISION} ticks per beat, got {midi.division}"
    assert [track_name(track) for track in midi.tracks] == EXPECTED_TRACK_NAMES

    end_of_track_ticks = []
    for index, track in enumerate(midi.tracks):
        endings = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(endings) == 1, f"track {index} should have exactly one end-of-track event"
        end_of_track_ticks.append(endings[0].tick)
    expected_end_tick = 32 * DIVISION
    assert end_of_track_ticks == [expected_end_tick] * len(midi.tracks), (
        f"expected every track to end at tick {expected_end_tick}, got {end_of_track_ticks}"
    )

    paired_notes, findings = pair_notes(midi)
    assert findings == [], f"MIDI note pairing reported findings: {findings}"
    actual: list[list[tuple[int, int, int, int, int]]] = [[] for _ in EXPECTED_TRACKS]
    for note in paired_notes:
        assert 1 <= note.track <= len(EXPECTED_TRACKS), f"unexpected note on MIDI track {note.track}"
        actual[note.track - 1].append((note.channel, note.pitch, note.velocity, note.start, note.end))
    actual = [sorted(notes) for notes in actual]
    expected = expected_arranged_notes()
    assert actual == expected, "MIDI notes differ from the arranged/cropped demo fixture"
    return {
        "format": midi.format,
        "division": midi.division,
        "trackNames": [track_name(track) for track in midi.tracks],
        "noteCountsByTrack": {
            name: len(notes) for (name, _channel), notes in zip(EXPECTED_TRACKS, actual, strict=True)
        },
        "endOfTrackTicks": end_of_track_ticks,
        "expectedEndOfTrackTick": expected_end_tick,
        "pairedNotes": sum(map(len, actual)),
        "pairingFindings": [],
        "editedChorusLeadPitches": [81, 84],
    }


def write_summary(path: Path, summary: dict[str, object]) -> None:
    path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    artifacts = artifact_directory()
    summary_path = artifacts / "verification-summary.json"
    summary: dict[str, object] = {
        "status": "running",
        "artifacts": str(artifacts),
        "playwrightLog": str(artifacts / "playwright.log"),
        "playwrightOutput": str(artifacts / "playwright-output"),
        "screenshot": str(artifacts / "section-arranger.png"),
        "evidence": str(artifacts / "section-arranger-evidence.json"),
        "midi": str(artifacts / "section-arranger.mid"),
    }
    write_summary(summary_path, summary)
    try:
        environment = dict(os.environ)
        browser = check_prerequisites(environment)
        summary["chromiumExecutable"] = browser
        write_summary(summary_path, summary)
        run_browser_smoke(artifacts, environment)
        summary["midiVerification"] = verify_midi(artifacts / "section-arranger.mid")
        summary["status"] = "passed"
        write_summary(summary_path, summary)
        print("Section arrangement browser smoke and independent MIDI verification passed.")
        print(f"Retained artifacts: {artifacts}")
        return 0
    except Exception as error:
        summary["status"] = "failed"
        summary["failure"] = str(error)
        write_summary(summary_path, summary)
        print(f"Section arrangement smoke failed: {error}", file=sys.stderr)
        print(f"Retained artifacts: {artifacts}", file=sys.stderr)
        raise


if __name__ == "__main__":
    raise SystemExit(main())
