"""Run the MIDI transpose CLI and verify pitch and structure preservation."""

from __future__ import annotations

import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "examples" / "midi_transpose" / "transpose-demo.mid"
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import Event, MidiFile, read_smf  # noqa: E402


def _signature(event: Event, semitones: int, transpose: bool) -> tuple[object, ...]:
    data = event.data
    if (
        transpose
        and event.kind == "midi"
        and event.status & 0xF0 in (0x80, 0x90)
        and event.status & 0x0F != 9
    ):
        data = bytes((data[0] + semitones,)) + data[1:]
    return event.tick, event.kind, event.status, data, event.meta_type, event.payload


def _verify(source: MidiFile, output: MidiFile, semitones: int) -> int:
    if (output.format, output.division, len(output.tracks)) != (
        source.format,
        source.division,
        len(source.tracks),
    ):
        raise AssertionError("MIDI format, resolution, or track count changed")

    shifted_notes = 0
    for source_track, output_track in zip(source.tracks, output.tracks, strict=True):
        expected_events = [
            _signature(event, semitones, transpose=True)
            for event in source_track.events
        ]
        actual_events = [
            _signature(event, semitones, transpose=False)
            for event in output_track.events
        ]
        if actual_events != expected_events:
            raise AssertionError("MIDI event timing, order, or contents changed unexpectedly")
        shifted_notes += sum(
            event.kind == "midi"
            and event.status & 0xF0 in (0x80, 0x90)
            and event.status & 0x0F != 9
            for event in source_track.events
        )

    if not shifted_notes:
        raise AssertionError("Input MIDI has no pitched note events to transpose")
    return shifted_notes


def main() -> int:
    source_bytes = SOURCE.read_bytes()
    source = read_smf(source_bytes)
    semitones = 2

    with tempfile.TemporaryDirectory(prefix="music-midi-transpose-smoke-") as temporary:
        output_path = Path(temporary) / "transpose-demo-plus-2.mid"
        command = [
            sys.executable,
            "-m",
            "music_composer_agent",
            "range-transpose",
            str(SOURCE),
            "--semitones",
            str(semitones),
            "--out",
            str(output_path),
        ]
        print(f"执行正式 CLI：{shlex.join(command)}", flush=True)
        subprocess.run(
            command,
            cwd=ROOT,
            check=True,
        )
        if SOURCE.read_bytes() != source_bytes:
            raise AssertionError("Transpose CLI modified its input MIDI")
        output = read_smf(output_path.read_bytes())
        note_events = _verify(source, output, semitones)

    print(
        f"MIDI 移调烟测通过：已移调 {note_events} 个有音高音符事件；"
        f"保留 {len(output.tracks)} 条轨道及全部事件时序。"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
