"""Export one practice track in the browser and verify the downloaded MIDI."""

from __future__ import annotations

import importlib
import json
import math
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
VITE_ENTRY = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
SELECTED_TRACK_NAME = "低音 · 脚步"

sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))
from midi_timeline import pair_notes, read_smf  # noqa: E402


def require_playwright() -> Any:
    try:
        return importlib.import_module("playwright.sync_api")
    except ImportError as error:
        raise RuntimeError(
            "Python Playwright is unavailable. Set it up manually with "
            "`python -m pip install playwright` and `python -m playwright install chromium`."
        ) from error


def start_frontend() -> tuple[subprocess.Popen[bytes], str]:
    node = shutil.which("node")
    if node is None:
        raise RuntimeError("Node.js is unavailable; install Node.js to run the frontend smoke.")
    if not VITE_ENTRY.is_file():
        raise RuntimeError(
            "Frontend dependencies are unavailable. From `frontend/`, run `npm ci`, "
            "then rerun this smoke script. It does not install dependencies or browsers."
        )

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    command = [node, str(VITE_ENTRY), "--host", "127.0.0.1", "--port", str(port), "--strictPort"]
    process = subprocess.Popen(
        command,
        cwd=FRONTEND,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=(os.name != "nt"),
    )
    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Vite exited before becoming ready; check the frontend dependency setup.")
        try:
            with urllib.request.urlopen(url, timeout=1):
                return process, url
        except (urllib.error.URLError, TimeoutError):
            time.sleep(0.2)

    stop_frontend(process)
    raise RuntimeError(f"Vite did not become ready at {url} within 30 seconds.")


def stop_frontend(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        process.terminate()
    else:
        import signal

        try:
            os.killpg(process.pid, signal.SIGTERM)
        except ProcessLookupError:
            return
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()


def track_name(track: Any) -> str:
    for event in track.events:
        if event.kind == "meta" and event.meta_type == 0x03:
            return event.payload.decode("utf-8", errors="replace")
    return ""


def expected_note_signature(track: dict[str, Any], division: int) -> list[tuple[int, int, int, int, int]]:
    def to_tick(beats: float) -> int:
        return math.floor(beats * division + 0.5)

    return sorted(
        (
            track["channel"],
            note["pitch"],
            note["velocity"],
            to_tick(note["start"]),
            max(1, to_tick(note["start"] + note["duration"]) - to_tick(note["start"])),
        )
        for note in track["notes"]
    )


def main() -> None:
    source = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    source_tracks = source["tracks"]
    selected_tracks = [track for track in source_tracks if track["name"] == SELECTED_TRACK_NAME]
    if len(selected_tracks) != 1 or not selected_tracks[0]["notes"]:
        raise RuntimeError(f"Fixture must contain one populated {SELECTED_TRACK_NAME!r} track.")
    selected_track = selected_tracks[0]
    selected_index = source_tracks.index(selected_track)

    playwright_api = require_playwright()
    server: subprocess.Popen[bytes] | None = None
    try:
        server, base_url = start_frontend()
        with tempfile.TemporaryDirectory(prefix="midi-track-export-") as directory:
            download_path = Path(directory) / "practice-track.mid"
            with playwright_api.sync_playwright() as playwright:
                try:
                    browser = playwright.chromium.launch(headless=True)
                except Exception as error:
                    raise RuntimeError(
                        "Chromium is unavailable. Set it up manually with "
                        "`python -m playwright install chromium`; this script will not install it."
                    ) from error

                try:
                    page = browser.new_page(accept_downloads=True)
                    page.goto(f"{base_url}/#/workstation", wait_until="domcontentloaded")
                    page.get_by_label("打开乐谱或版本记录").set_input_files(str(EXAMPLE))

                    panel = page.get_by_test_id("practice-excerpt-panel")
                    panel.wait_for(state="visible")
                    for index, track in enumerate(source_tracks):
                        checkbox = page.get_by_test_id(f"practice-track-{index}")
                        checkbox.wait_for(state="attached")
                        if index == selected_index:
                            checkbox.check()
                        else:
                            checkbox.uncheck()

                    page.get_by_test_id("practice-start-bar").fill("1")
                    page.get_by_test_id("practice-end-bar").fill(
                        str(math.ceil(source["total_beats"] / 4))
                    )
                    page.get_by_test_id("practice-repeat-count").fill("1")
                    page.get_by_test_id("practice-rest-bars").fill("0")
                    selected_count = sum(
                        page.get_by_test_id(f"practice-track-{index}").is_checked()
                        for index in range(len(source_tracks))
                    )
                    if selected_count != 1 or not page.get_by_test_id(
                        f"practice-track-{selected_index}"
                    ).is_checked():
                        raise AssertionError("Practice export must have exactly the fixture bass track selected.")

                    with page.expect_download() as download_info:
                        page.get_by_test_id("practice-export").click()
                    download_info.value.save_as(str(download_path))
                    browser.close()
                finally:
                    if not browser.is_closed():
                        browser.close()

            midi = read_smf(download_path.read_bytes())
            if midi.format != 1 or midi.division != source["ticks_per_beat"]:
                raise AssertionError(
                    f"Unexpected MIDI header: format={midi.format}, division={midi.division}."
                )
            paired_notes, findings = pair_notes(midi, same_pitch_overlap="error")
            if findings:
                raise AssertionError(f"Downloaded MIDI contains malformed note events: {findings}")

            note_track_indexes = {note.track for note in paired_notes}
            if len(note_track_indexes) != 1:
                raise AssertionError(
                    f"Expected notes in exactly one MIDI track, found {len(note_track_indexes)}."
                )
            note_track_index = next(iter(note_track_indexes))
            exported_name = track_name(midi.tracks[note_track_index])
            if exported_name != SELECTED_TRACK_NAME:
                raise AssertionError(
                    f"Expected exported track {SELECTED_TRACK_NAME!r}, got {exported_name!r}."
                )

            actual_signature = sorted(
                (note.channel, note.pitch, note.velocity, note.start, note.duration)
                for note in paired_notes
            )
            expected_signature = expected_note_signature(selected_track, midi.division)
            if actual_signature != expected_signature:
                raise AssertionError(
                    "Exported MIDI note signature differs from the selected fixture track: "
                    f"expected {expected_signature}, got {actual_signature}."
                )

            unexpected_names = {
                track_name(midi.tracks[index])
                for index in note_track_indexes
                if track_name(midi.tracks[index]) != SELECTED_TRACK_NAME
            }
            if unexpected_names:
                raise AssertionError(f"Unselected tracks leaked into the MIDI export: {unexpected_names}")

            print(
                f"Browser MIDI track-export smoke passed: {exported_name!r}, "
                f"{len(actual_signature)} notes match the fixture; no other tracks contain notes."
            )
            print("Temporary download was parsed and automatically removed after validation.")
    finally:
        if server is not None:
            stop_frontend(server)


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, RuntimeError) as error:
        print(f"Smoke failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
