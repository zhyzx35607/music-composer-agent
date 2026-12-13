"""Verify real workstation exports for block, broken, and full MIDI."""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import pair_notes, read_smf  # noqa: E402

CHORD_TRACK_NAME = "钢琴和弦伴奏"
BLOCK_CHORDS = {
    "C": (60, 64, 67),
    "G": (67, 71, 74),
    "Am": (69, 72, 76),
    "F": (65, 69, 72),
}
BROKEN_CHORDS = {
    "C": (60, 64, 67),
    "G": (67, 71, 74),
    "Am": (69, 72, 76),
    "Dm": (62, 65, 69),
}
BROKEN_PATTERN = (0, 1, 2, 1, 2, 1, 0, 1)


def track_name(track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    return ""


def note_signature(midi, track) -> list[tuple[int, int, int, int, int]]:
    notes, findings = pair_notes(type(midi)(midi.format, midi.division, [track]))
    assert not findings, findings
    return sorted((note.start, note.pitch, note.velocity, note.duration, note.channel) for note in notes)


def expected_signature(track: dict, division: int) -> list[tuple[int, int, int, int, int]]:
    return sorted(
        (
            round(note["start"] * division),
            note["pitch"],
            note["velocity"],
            max(1, round(note["duration"] * division)),
            track["channel"],
        )
        for note in track["notes"]
    )


def accompaniment_channel(source: dict) -> int:
    occupied = {track["channel"] for track in source["tracks"]}
    return next(channel for channel in range(16) if channel != 9 and channel not in occupied)


def expected_accompaniment_signature(
    source: dict,
    style: str,
    chords: tuple[str, ...],
    division: int,
    edited_broken_note: bool = False,
) -> list[tuple[int, int, int, int, int]]:
    channel = accompaniment_channel(source)
    expected = []
    if style == "block":
        for bar, chord in enumerate(chords):
            for pitch in BLOCK_CHORDS[chord]:
                expected.append((
                    round(bar * 4 * division),
                    pitch,
                    78,
                    max(1, round(3.92 * division)),
                    channel,
                ))
        return sorted(expected)

    for bar, chord in enumerate(chords):
        tones = BROKEN_CHORDS[chord]
        for event, tone_index in enumerate(BROKEN_PATTERN):
            start = bar * 4 + event * 0.5
            if edited_broken_note and bar == 0 and event == 0:
                start = 0.25
            expected.append((
                round(start * division),
                tones[tone_index],
                80 if event % 4 == 0 else 67,
                max(1, round(0.41 * division)),
                channel,
            ))
    return sorted(expected)


def available_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def run_workstation_smoke(outputs: dict[str, Path], artifacts: Path, temporary: Path) -> Path:
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        raise RuntimeError("frontend dependencies are missing; install them before running this smoke test")

    runtime_tmp = temporary / "tmp"
    runtime_tmp.mkdir()
    environment = dict(os.environ)
    environment.update(
        {
            "CI": "1",
            "TMPDIR": str(runtime_tmp),
            "CHORD_BLOCK_MIDI_OUTPUT": str(outputs["block"]),
            "CHORD_BROKEN_MIDI_OUTPUT": str(outputs["broken"]),
            "CHORD_FULL_MIDI_OUTPUT": str(outputs["full"]),
            "PLAYWRIGHT_PORT": str(available_port()),
        }
    )
    log_path = temporary / "playwright.log"
    with log_path.open("w", encoding="utf-8") as log:
        result = subprocess.run(
            [
                str(playwright),
                "test",
                "e2e/accompaniment.spec.mjs",
                "--output",
                str(artifacts),
            ],
            cwd=FRONTEND,
            env=environment,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=False,
        )
    if result.returncode:
        raise RuntimeError(f"Playwright smoke failed with exit code {result.returncode}; see {log_path}")
    return log_path


def meta_events(midi, meta_type: int) -> list[tuple[int, bytes]]:
    return [
        (event.tick, event.payload)
        for track in midi.tracks
        for event in track.events
        if event.kind == "meta" and event.meta_type == meta_type
    ]


def verify_export(path: Path, source: dict, mode: str) -> dict:
    midi = read_smf(path.read_bytes())
    assert midi.format == 1, f"expected format-1 MIDI, got format {midi.format}"
    assert midi.division == source["ticks_per_beat"], (
        f"expected {source['ticks_per_beat']} ticks per beat, got {midi.division}"
    )

    tempo = round(60_000_000 / source["tempo_bpm"])
    assert meta_events(midi, 0x51) == [(0, tempo.to_bytes(3, "big"))], (
        f"expected one tempo event of {tempo} microseconds per quarter at tick 0"
    )
    numerator, denominator = (int(value) for value in source["time_signature"].split("/"))
    assert denominator > 0 and denominator & (denominator - 1) == 0, "time-signature denominator must be a power of two"
    expected_meter = bytes((numerator, denominator.bit_length() - 1, 24, 8))
    assert meta_events(midi, 0x58) == [(0, expected_meter)], (
        f"expected one {source['time_signature']} time-signature event at tick 0"
    )

    track_names = [track_name(track) for track in midi.tracks]
    assert len(track_names) == len(set(track_names)), f"duplicate MIDI track names: {track_names}"
    expected_names = {
        "block": [source["title"], CHORD_TRACK_NAME],
        "broken": [source["title"], CHORD_TRACK_NAME],
        "full": [source["title"], *(track["name"] for track in source["tracks"]), CHORD_TRACK_NAME],
    }[mode]
    assert track_names == expected_names, f"unexpected {mode} MIDI track composition: {track_names}"
    tracks = {track_name(track): track for track in midi.tracks}
    signatures = {name: note_signature(midi, track) for name, track in tracks.items()}
    note_track_names = [name for name in track_names if signatures[name]]
    expected_note_tracks = [track["name"] for track in source["tracks"]] + [CHORD_TRACK_NAME] if mode == "full" else [CHORD_TRACK_NAME]
    assert note_track_names == expected_note_tracks, (
        f"unexpected {mode} MIDI note-bearing tracks: {note_track_names}"
    )
    assert signatures[source["title"]] == [], "the metadata/title track must not contain notes"

    if mode == "full":
        for original in source["tracks"]:
            assert signatures[original["name"]] == expected_signature(original, midi.division), (
                f"original notes changed in {original['name']!r}"
            )
        style = "broken"
        chords = ("C", "G", "Am", "Dm")
        edited_broken_note = True
    elif mode == "block":
        style = "block"
        chords = ("C", "G", "Am", "F")
        edited_broken_note = False
    else:
        style = "broken"
        chords = ("C", "G", "Am", "Dm")
        edited_broken_note = True

    expected_accompaniment = expected_accompaniment_signature(
        source,
        style,
        chords,
        midi.division,
        edited_broken_note=edited_broken_note,
    )
    actual_accompaniment = signatures[CHORD_TRACK_NAME]
    assert actual_accompaniment == expected_accompaniment, (
        f"{mode} accompaniment notes differ from the generated/editable pattern; "
        f"expected {len(expected_accompaniment)}, got {len(actual_accompaniment)}"
    )
    assert all(0 <= note[0] < source["total_beats"] * midi.division for note in actual_accompaniment), (
        "accompaniment notes should remain inside the four-bar example"
    )
    return {
        "file": str(path),
        "mode": mode,
        "format": midi.format,
        "division": midi.division,
        "tempo_microseconds_per_quarter": tempo,
        "time_signature": source["time_signature"],
        "tracks": track_names,
        "note_counts": {name: len(notes) for name, notes in signatures.items()},
    }


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir())
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="accompaniment-solo-smoke-", dir=temp_root))
    outputs = {
        "block": temporary / "workstation-block-accompaniment.mid",
        "broken": temporary / "workstation-broken-accompaniment.mid",
        "full": temporary / "workstation-full-ensemble.mid",
    }
    artifacts = temporary / "playwright-artifacts"
    source = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    try:
        run_workstation_smoke(outputs, artifacts, temporary)
        summaries = []
        for mode, path in outputs.items():
            assert path.is_file(), f"the workstation did not save its {mode} MIDI download"
            summaries.append(verify_export(path, source, mode))
        summary_path = temporary / "summary.json"
        summary_path.write_text(json.dumps(summaries, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"Smoke artifacts retained at {temporary}", file=sys.stderr)
        raise

    print(f"Verified three real workstation MIDI downloads; summary: {summary_path}")


if __name__ == "__main__":
    main()
