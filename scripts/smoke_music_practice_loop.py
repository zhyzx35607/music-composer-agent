"""Smoke-test the practice-excerpt CLI against a synthetic score."""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXAMPLE_DIR = ROOT / "examples" / "practice_loop"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(EXAMPLE_DIR))

from create_demo import create_demo_score  # noqa: E402
from music_backend.midi_timeline.midi_timeline import pair_notes, read_smf, write_smf  # noqa: E402

DIVISION = 480
PHRASE_TICKS = DIVISION * 4 * 2
REST_TICKS = DIVISION * 4
REPEATS = 3


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="music-practice-loop-") as directory:
        temporary = Path(directory)
        source_path = temporary / "source.mid"
        output_path = temporary / "practice.mid"
        source_bytes = write_smf(create_demo_score())
        source_path.write_bytes(source_bytes)

        command = [
            sys.executable,
            "-m",
            "music_composer_agent",
            "practice-excerpt",
            str(source_path),
            "--start-bar",
            "2",
            "--end-bar",
            "3",
            "--track",
            "1",
            "--repeat",
            str(REPEATS),
            "--rest-bars",
            "1",
            "--output",
            str(output_path),
        ]
        completed = subprocess.run(
            command,
            cwd=ROOT,
            capture_output=True,
            check=False,
            text=True,
        )
        if completed.returncode:
            raise RuntimeError(
                "practice-excerpt CLI failed\n"
                f"command: {' '.join(command)}\n"
                f"stdout:\n{completed.stdout}\n"
                f"stderr:\n{completed.stderr}"
            )
        if not output_path.is_file():
            raise AssertionError("practice-excerpt CLI did not create its output MIDI")
        if source_path.read_bytes() != source_bytes:
            raise AssertionError("practice-excerpt CLI changed the source MIDI")

        exported = read_smf(output_path.read_bytes())
        if exported.format != 1 or exported.division != DIVISION:
            raise AssertionError("exported MIDI has unexpected format or PPQN")
        if len(exported.tracks) != 2:
            raise AssertionError("export should contain a conductor and selected melody track")

        notes, findings = pair_notes(exported)
        if findings:
            raise AssertionError(f"exported MIDI has unpaired notes: {findings}")
        if any(note.track != 1 for note in notes):
            raise AssertionError("exported notes escaped the selected melody track")

        phrase_notes = [
            (0, 120, 67),
            (0, 240, 62),
            (960, 1440, 64),
            (1920, 2400, 65),
            (3600, PHRASE_TICKS, 67),
        ]
        expected_notes = sorted(
            (
                repeat_index * (PHRASE_TICKS + REST_TICKS) + start,
                repeat_index * (PHRASE_TICKS + REST_TICKS) + end,
                pitch,
            )
            for repeat_index in range(REPEATS)
            for start, end, pitch in phrase_notes
        )
        actual_notes = sorted((note.start, note.end, note.pitch) for note in notes)
        if actual_notes != expected_notes:
            raise AssertionError(
                "exported notes do not match inclusive bars 2–3 repeated with rests\n"
                f"expected: {expected_notes}\nactual: {actual_notes}"
            )

        print(
            "PASS: practice-excerpt CLI exported readable bars 2–3, "
            f"{REPEATS} repeats, {len(notes)} correctly clipped melody notes."
        )


if __name__ == "__main__":
    main()
