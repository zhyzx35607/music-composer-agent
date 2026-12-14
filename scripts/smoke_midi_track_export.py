"""Export every MIDI track in the browser and verify the full score stays unchanged."""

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
import traceback
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, TextIO

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
VITE_ENTRY = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"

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


def start_frontend(log_file: TextIO) -> tuple[subprocess.Popen[bytes], str]:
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
        stdout=log_file,
        stderr=subprocess.STDOUT,
        start_new_session=(os.name != "nt"),
    )
    url = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Vite exited before becoming ready; check the temporary Vite log.")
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
        if os.name == "nt":
            process.kill()
        else:
            import signal

            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        process.wait(timeout=5)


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


def validate_midi(
    data: bytes,
    expected_tracks: list[dict[str, Any]],
    division: int,
    description: str,
) -> None:
    midi = read_smf(data)
    if midi.format not in (0, 1) or midi.division != division:
        raise AssertionError(
            f"{description} has an unexpected MIDI header: "
            f"format={midi.format}, division={midi.division}."
        )
    paired_notes, findings = pair_notes(midi, same_pitch_overlap="error")
    if findings:
        raise AssertionError(f"{description} contains malformed note events: {findings}")

    expected_by_name: dict[str, list[tuple[int, int, int, int, int]]] = {}
    for track in expected_tracks:
        name = track["name"]
        if name in expected_by_name:
            raise AssertionError(f"Fixture track names must be unique; found {name!r} more than once.")
        if not track["notes"]:
            raise AssertionError(f"Fixture track {name!r} must contain notes.")
        expected_by_name[name] = expected_note_signature(track, division)

    actual_by_name: dict[str, list[tuple[int, int, int, int, int]]] = {}
    for note in paired_notes:
        name = track_name(midi.tracks[note.track])
        if name not in expected_by_name:
            raise AssertionError(f"{description} contains unexpected note track {name!r}.")
        actual_by_name.setdefault(name, []).append(
            (note.channel, note.pitch, note.velocity, note.start, note.duration)
        )

    if set(actual_by_name) != set(expected_by_name):
        missing = sorted(set(expected_by_name) - set(actual_by_name))
        raise AssertionError(f"{description} is missing expected note tracks: {missing}.")
    for name, expected in expected_by_name.items():
        actual = sorted(actual_by_name[name])
        if actual != expected:
            raise AssertionError(
                f"{description} note signature for {name!r} differs from the fixture: "
                f"expected {expected}, got {actual}."
            )


def download(page: Any, locator: Any, path: Path) -> bytes:
    with page.expect_download() as download_info:
        locator.click()
    download_info.value.save_as(str(path))
    return path.read_bytes()


def run_browser_check(base_url: str, source: dict[str, Any], artifacts: Path) -> None:
    playwright_api = require_playwright()
    browser_log = (artifacts / "browser.log").open("w", encoding="utf-8")
    browser = None
    playwright = None
    page = None
    try:
        try:
            playwright = playwright_api.sync_playwright().start()
            browser = playwright.chromium.launch(headless=True)
        except Exception as error:
            raise RuntimeError(
                "Chromium is unavailable. Set it up manually with "
                "`python -m playwright install chromium`; this script will not install it."
            ) from error

        page = browser.new_page(accept_downloads=True)
        page.on("console", lambda message: browser_log.write(f"console {message.type}: {message.text}\n"))
        page.on("pageerror", lambda error: browser_log.write(f"pageerror: {error}\n"))
        page.on("requestfailed", lambda request: browser_log.write(
            f"requestfailed: {request.method} {request.url}: {request.failure}\n"
        ))
        page.goto(f"{base_url}/#/workstation", wait_until="domcontentloaded")
        page.get_by_label("打开乐谱或版本记录").set_input_files(str(EXAMPLE))

        tracks = source["tracks"]
        full_before_path = artifacts / "full-before.mid"
        full_after_path = artifacts / "full-after.mid"
        full_export = page.get_by_role("button", name="导出 MIDI", exact=True)
        full_before = download(page, full_export, full_before_path)
        validate_midi(full_before, tracks, source["ticks_per_beat"], "Full MIDI before per-track export")

        track_selector = page.get_by_test_id("midi-export-track")
        track_selector.wait_for(state="visible")
        track_export = page.get_by_test_id("midi-track-export")
        track_export.wait_for(state="visible")
        for index, track in enumerate(tracks):
            track_selector.select_option(value=str(index))
            track_path = artifacts / f"track-{index}.mid"
            track_bytes = download(page, track_export, track_path)
            validate_midi(track_bytes, [track], source["ticks_per_beat"], f"Track MIDI {track['name']!r}")

        full_after = download(page, full_export, full_after_path)
        if full_after != full_before:
            raise AssertionError("Full MIDI download changed after per-track exports.")
        validate_midi(full_after, tracks, source["ticks_per_beat"], "Full MIDI after per-track export")
        print(
            f"Browser per-track MIDI smoke passed: {len(tracks)} track downloads match the fixture; "
            "full MIDI bytes are unchanged."
        )
    except Exception:
        browser_log.flush()
        if page is not None:
            try:
                page.screenshot(path=str(artifacts / "failure.png"), full_page=True)
            except Exception as screenshot_error:
                browser_log.write(f"screenshot failed: {screenshot_error}\n")
        raise
    finally:
        browser_log.close()
        if browser is not None:
            browser.close()
        if playwright is not None:
            playwright.stop()


def main() -> None:
    source = json.loads(EXAMPLE.read_text(encoding="utf-8"))
    tracks = source["tracks"]
    if not tracks or any(not track.get("notes") for track in tracks):
        raise RuntimeError("Fixture must contain populated tracks for every per-track MIDI export.")

    artifacts = Path(tempfile.mkdtemp(prefix="midi-track-export-", dir=tempfile.gettempdir()))
    server: subprocess.Popen[bytes] | None = None
    success = False
    try:
        with (artifacts / "vite.log").open("w", encoding="utf-8") as vite_log:
            server, base_url = start_frontend(vite_log)
            run_browser_check(base_url, source, artifacts)
        success = True
    except Exception:
        (artifacts / "smoke.log").write_text(traceback.format_exc(), encoding="utf-8")
        raise
    finally:
        if server is not None:
            stop_frontend(server)
        if success:
            shutil.rmtree(artifacts)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"Smoke failed: {error}", file=sys.stderr)
        print("Temporary browser artifacts were retained under $TMPDIR.", file=sys.stderr)
        raise SystemExit(1) from error
