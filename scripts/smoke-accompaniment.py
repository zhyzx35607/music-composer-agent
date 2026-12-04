"""Run the browser accompaniment flow and independently parse its MIDI export."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
CACHE = ROOT / ".factory-cache"
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import read_smf  # noqa: E402
from music_composer_agent.accompaniment import generate_accompaniment, parse_chord  # noqa: E402


def midi_track_name(track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    return ""


def note_ons(track):
    return [
        (event.tick, event.data[0], event.data[1])
        for event in track.events
        if event.kind == "midi" and event.status >> 4 == 0x09 and len(event.data) == 2 and event.data[1]
    ]


def run_browser_smoke(output: Path) -> None:
    CACHE.mkdir(exist_ok=True)
    temp = CACHE / "tmp"
    temp.mkdir(exist_ok=True)
    environment = dict(os.environ)
    environment.update({
        "TMPDIR": str(temp),
        "PLAYWRIGHT_BROWSERS_PATH": str(CACHE / "playwright-browsers"),
        "ACCOMPANIMENT_MIDI_OUTPUT": str(output),
        "CI": "1",
        "npm_config_cache": str(CACHE / "npm-cache"),
    })
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        subprocess.run(["npm", "ci", "--cache", str(CACHE / "npm-cache")], cwd=FRONTEND,
                       env=environment, check=True)
    subprocess.run(
        [str(playwright), "install", "chromium", "--only-shell"],
        cwd=FRONTEND, env=environment, check=True,
    )
    subprocess.run(
        ["npm", "run", "test:e2e", "--", "e2e/accompaniment.spec.mjs"],
        cwd=FRONTEND, env=environment, check=True,
    )


def main() -> None:
    assert parse_chord("Bb7").intervals == (0, 4, 7, 10)
    for style in ("block", "broken", "bass"):
        part = generate_accompaniment("Bb | Gm | Eb | F7", style, meter="3/4", bars_per_chord=2)
        assert part.total_beats == 24
        assert part.notes and all(0 <= note.pitch <= 127 for note in part.notes)
        assert all(note.start + note.duration <= part.total_beats for note in part.notes)

    with tempfile.TemporaryDirectory(prefix="accompaniment-smoke-", dir=ROOT) as temp_dir:
        output = Path(temp_dir) / "accompaniment.mid"
        run_browser_smoke(output)
        midi = read_smf(output.read_bytes())

    assert midi.format == 1 and midi.division == 480
    tracks = {midi_track_name(track): track for track in midi.tracks}
    for name in ("Lead", "Keys", "Bass", "Kit", "Block Chords", "Accompaniment Bass"):
        assert name in tracks, f"missing MIDI track {name!r}"
        assert note_ons(tracks[name]), f"MIDI track {name!r} has no notes"
    for name in ("Block Chords", "Accompaniment Bass"):
        events = note_ons(tracks[name])
        assert all(0 <= pitch <= 127 for _, pitch, _ in events)
        assert max(tick for tick, _, _ in events) < 32 * midi.division
    assert any(event.kind == "meta" and event.meta_type == 0x58 and event.payload[:2] == bytes((4, 2))
               for event in midi.tracks[0].events), "expected the exported 4/4 meter"
    print(f"Browser playback, piano-roll edit, save/reopen, and {len(midi.tracks)}-track MIDI export passed")
    print("Independent MIDI parser: music_backend.midi_timeline.read_smf")

    if CACHE.exists():
        shutil.rmtree(CACHE)


if __name__ == "__main__":
    main()
