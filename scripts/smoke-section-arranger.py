"""Exercise the browser arranger, local playback, project reload, and MIDI timing."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
CACHE = ROOT / ".factory-cache" / "section-arranger"
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import read_smf  # noqa: E402


def run_browser_smoke(output: Path) -> None:
    temp = CACHE / "tmp"
    temp.mkdir(parents=True, exist_ok=True)
    browser_cache = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", CACHE / "playwright-browsers"))
    environment = dict(os.environ)
    environment.update({
        "TMPDIR": str(temp),
        "PLAYWRIGHT_BROWSERS_PATH": str(browser_cache),
        "SECTION_ARRANGER_MIDI_OUTPUT": str(output),
        "CI": "1",
        "npm_config_cache": str(CACHE / "npm-cache"),
    })
    playwright = FRONTEND / "node_modules" / ".bin" / "playwright"
    if not playwright.exists():
        subprocess.run(["npm", "ci", "--cache", str(CACHE / "npm-cache")], cwd=FRONTEND,
                       env=environment, check=True)
    subprocess.run([str(playwright), "install", "chromium", "--only-shell"],
                   cwd=FRONTEND, env=environment, check=True)
    subprocess.run(["npm", "run", "test:e2e", "--", "e2e/section-arranger.spec.mjs"],
                   cwd=FRONTEND, env=environment, check=True)


def track_name(track) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8")
    return ""


def note_ons(track) -> list[tuple[int, int]]:
    return [
        (event.tick, event.data[0])
        for event in track.events
        if event.kind == "midi" and event.status >> 4 == 0x09 and len(event.data) == 2 and event.data[1]
    ]


def main() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        with tempfile.TemporaryDirectory(prefix="section-arranger-smoke-", dir=ROOT) as temp_dir:
            output = Path(temp_dir) / "arranged-song.mid"
            run_browser_smoke(output)
            midi = read_smf(output.read_bytes())
            tracks = {track_name(track): track for track in midi.tracks}
            assert midi.format == 1 and midi.division == 480
            assert "Lead" in tracks, f"missing Lead track: {list(tracks)}"
            lead = note_ons(tracks["Lead"])
            # Verse, Chorus, Verse: the demo's lead starts at pitches 72, 77, 72.
            assert (0, 72) in lead, f"first verse should begin at tick 0: {lead[:8]}"
            assert (8 * midi.division, 77) in lead, "chorus should begin at arrangement bar 3"
            assert (16 * midi.division, 72) in lead, "linked verse repeat should begin at arrangement bar 5"
            end_tick = max(event.tick for track in midi.tracks for event in track.events)
            assert end_tick >= 24 * midi.division, f"three two-bar sections should last 24 beats, got {end_tick}"
            print("Browser Arrange playback, reorder, save/reopen, and MIDI export passed")
            print("Independent MIDI parser verified V-C-V note placement at beats 0, 8, and 16")
    finally:
        if CACHE.exists():
            shutil.rmtree(CACHE)


if __name__ == "__main__":
    main()
