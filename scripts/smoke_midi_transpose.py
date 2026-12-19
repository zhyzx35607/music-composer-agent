"""Exercise the workstation's selected-track MIDI transpose export in Chromium."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
FIXTURE = ROOT / "examples" / "range_transpose" / "after-rain.mid"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))

from midi_timeline import Event, MidiFile, Track, pair_notes, read_smf, write_smf


BROWSER_DRIVER = r"""
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : config.chromium
assert.ok(executablePath && existsSync(executablePath), 'No cached Chromium found; install Chromium with Playwright first')
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const evidence = {
  entry: 'real Chromium /#/workstation',
  console_errors: [], page_errors: [], server_errors: [],
  imports: [], controls: [], screenshots: [], downloads: [],
  overflow_alert_verified: false, disabled_export_attempted: false,
}

function clean(value) {
  return String(value)
    .replaceAll(config.frontend, '<frontend>')
    .replaceAll(config.fixture, '<fixture>')
    .replaceAll(config.boundaryFixture, '<boundary-fixture>')
    .replaceAll(config.artifacts, '<artifacts>')
    .replaceAll(config.url, '<workstation>')
}

page.on('console', message => {
  if (message.type() === 'error') evidence.console_errors.push(clean(message.text()))
})
page.on('pageerror', error => evidence.page_errors.push(clean(error.message)))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: clean(response.url()) })
})

async function importMidi(filePath) {
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(filePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: new RegExp(config.melodyName) }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
  const panel = page.locator('[data-testid="selected-track-midi-transpose"]')
  await expect(panel).toBeVisible()
  const originalTracks = page.locator('fieldset[aria-label="要保留的原始 MIDI 轨道"]')
  await expect(originalTracks).toBeVisible()
  const melodyTrack = originalTracks.getByRole('checkbox', { name: new RegExp(config.melodyName) })
  await expect(melodyTrack).toBeChecked()
  const initialSelection = await page.getByTestId('selected-track-midi-summary').innerText()
  const trackCheckboxes = await originalTracks.getByRole('checkbox').all()
  for (const checkbox of trackCheckboxes) {
    const label = await checkbox.getAttribute('aria-label') ?? ''
    if (!label.includes(config.melodyName) && await checkbox.isChecked()) await checkbox.uncheck()
  }
  await expect(melodyTrack).toBeChecked()
  const selectedOriginalTracks = []
  for (const checkbox of trackCheckboxes) {
    if (await checkbox.isChecked()) {
      const label = await checkbox.getAttribute('aria-label') ?? ''
      selectedOriginalTracks.push(label.split('：').at(-1))
    } else {
      await expect(checkbox).not.toBeChecked()
    }
  }
  assert.deepEqual(selectedOriginalTracks, [config.melodyName], 'Only the melody track should remain selected')
  evidence.imports.push({
    file: filePath.endsWith(config.boundaryFixture) ? 'boundary.mid' : 'after-rain.mid',
    selected_melody_track: config.melodyName,
    default_selection: initialSelection,
    selected_original_tracks: selectedOriginalTracks,
  })
  return panel
}

async function downloadMidi(offset, artifactName, panel) {
  const offsetInput = panel.getByTestId('selected-track-midi-transpose-semitones')
  await offsetInput.fill(String(offset))
  await expect(offsetInput).toHaveValue(String(offset))
  const pending = page.waitForEvent('download')
  await panel.locator('..').getByRole('button', { name: '下载所选声部 MIDI' }).click()
  const file = await pending
  assert.ok(file.suggestedFilename().toLowerCase().endsWith('.mid'), 'Export did not suggest a MIDI filename')
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push({ offset, filename: file.suggestedFilename(), artifact: artifactName })
}

try {
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })

  let panel = await importMidi(config.fixture)
  await page.screenshot({ path: join(config.artifacts, 'import.png'), fullPage: true })
  evidence.screenshots.push('import.png')
  await downloadMidi(2, 'plus-two.mid', panel)
  evidence.controls.push({ action: 'set_transpose', value: 2, selected_melody_track: config.melodyName })
  await page.screenshot({ path: join(config.artifacts, 'plus-two.png'), fullPage: true })
  evidence.screenshots.push('plus-two.png')

  await downloadMidi(-3, 'minus-three.mid', panel)
  evidence.controls.push({ action: 'set_transpose', value: -3, selected_melody_track: config.melodyName })
  await page.screenshot({ path: join(config.artifacts, 'minus-three.png'), fullPage: true })
  evidence.screenshots.push('minus-three.png')

  await page.reload({ waitUntil: 'networkidle' })
  panel = await importMidi(config.boundaryFixture)
  const offsetInput = panel.getByTestId('selected-track-midi-transpose-semitones')
  await offsetInput.fill('1')
  const overflowAlert = panel.locator('[data-testid="selected-track-midi-transpose-error"]')
  await expect(overflowAlert).toContainText('超出 MIDI 音高范围（0–127）')
  await expect(overflowAlert).toContainText('请调整移调半音')
  const downloadButton = page.getByTestId('selected-track-midi-download')
  await expect(downloadButton).toBeDisabled()
  evidence.overflow_alert_verified = true
  await page.screenshot({ path: join(config.artifacts, 'boundary-overflow.png'), fullPage: true })
  evidence.screenshots.push('boundary-overflow.png')

  const unexpectedDownload = page.waitForEvent('download', { timeout: 750 })
    .then(() => true, () => false)
  await downloadButton.evaluate(element => element.click())
  evidence.disabled_export_attempted = true
  assert.equal(await unexpectedDownload, false, 'An overflowing pitch unexpectedly downloaded a MIDI file')

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  evidence.result = 'passed'
} catch (error) {
  evidence.result = 'failed'
  evidence.error = clean(error.stack ?? String(error))
  await page.screenshot({ path: join(config.artifacts, 'failure.png'), fullPage: true }).catch(() => {})
  await writeFile(join(config.artifacts, 'failure.html'), await page.content()).catch(() => {})
  throw error
} finally {
  try {
    await writeFile(join(config.artifacts, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  } finally {
    try {
      await context.tracing.stop({ path: join(config.artifacts, 'trace.zip') })
    } finally {
      await browser.close()
    }
  }
}
"""


def track_name(track: Track) -> str:
    return next(
        (
            event.payload.decode("utf-8", errors="replace")
            for event in track.events
            if event.kind == "meta" and event.meta_type == 0x03
        ),
        "",
    )


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    assert not findings, f"MIDI note pairing failed: {findings}"
    return [
        sorted(
            (note.channel, note.pitch, note.velocity, note.start, note.end)
            for note in notes
            if note.track == index
        )
        for index in range(len(midi.tracks))
    ]


def track_metadata(midi: MidiFile) -> list[dict[str, object]]:
    result = []
    for track in midi.tracks:
        channels = sorted(
            {event.status & 0x0F for event in track.events if event.kind == "midi"}
        )
        programs = sorted(
            (event.tick, event.status & 0x0F, event.data[0])
            for event in track.events
            if event.kind == "midi" and event.status & 0xF0 == 0xC0
        )
        result.append({"name": track_name(track), "channels": channels, "programs": programs})
    return result


def meta_events(midi: MidiFile, meta_type: int) -> list[tuple[int, int, bytes]]:
    return sorted(
        (track_index, event.tick, event.payload)
        for track_index, track in enumerate(midi.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == meta_type
    )


def verify_export(
    source: MidiFile,
    exported_path: Path,
    selected_tracks: set[int],
    offset: int,
) -> dict[str, object]:
    exported = read_smf(exported_path.read_bytes())
    assert (exported.format, exported.division, len(exported.tracks)) == (
        source.format,
        source.division,
        len(source.tracks),
    ), f"{exported_path.name}: MIDI format, division, or track count changed"
    assert track_metadata(exported) == track_metadata(source), (
        f"{exported_path.name}: track names, MIDI channels, or programs changed"
    )
    assert meta_events(exported, 0x51) == meta_events(source, 0x51), (
        f"{exported_path.name}: tempo metadata changed"
    )
    assert meta_events(exported, 0x58) == meta_events(source, 0x58), (
        f"{exported_path.name}: time-signature metadata changed"
    )

    source_notes = notes_by_track(source)
    actual_notes = notes_by_track(exported)
    assert len(actual_notes) == len(source_notes)
    for track_index, (original, actual) in enumerate(zip(source_notes, actual_notes, strict=True)):
        expected = sorted(
            (channel, pitch + (offset if track_index in selected_tracks and channel != 9 else 0), velocity, start, end)
            for channel, pitch, velocity, start, end in original
        )
        assert actual == expected, (
            f"{exported_path.name}: note pitch, channel, velocity, start, or end changed on "
            f"{track_name(source.tracks[track_index])!r}"
        )
        assert all(0 <= note[1] <= 127 for note in actual), (
            f"{exported_path.name}: an exported pitch is outside MIDI range"
        )
        if track_index not in selected_tracks:
            assert exported.tracks[track_index].events == source.tracks[track_index].events, (
                f"{exported_path.name}: unselected track {track_name(source.tracks[track_index])!r} changed"
            )

    for track_index in selected_tracks:
        assert any(source_notes[track_index]), (
            f"{exported_path.name}: selected track {track_name(source.tracks[track_index])!r} has no notes"
        )

    return {
        "file": exported_path.name,
        "offset": offset,
        "selected_tracks": [track_name(source.tracks[index]) for index in sorted(selected_tracks)],
        "notes_per_track": [len(track_notes) for track_notes in actual_notes],
        "format": exported.format,
        "division": exported.division,
        "track_names_channels_programs_verified": True,
        "note_pitch_channel_velocity_start_end_verified": True,
        "unselected_track_events_verified_unchanged": True,
        "tempo_and_time_signature_verified": True,
    }


def make_boundary_fixture(source: MidiFile, selected_track: int, destination: Path) -> int:
    notes, findings = pair_notes(source)
    assert not findings, f"MIDI note pairing failed: {findings}"
    selected_note = next((note for note in notes if note.track == selected_track), None)
    assert selected_note is not None, "Selected melody track contains no notes"
    changed_indexes = {selected_note.start_index, selected_note.end_index}
    assert len(changed_indexes) == 2, "Could not identify both events for the boundary note"

    tracks = []
    for track_index, track in enumerate(source.tracks):
        events = []
        for event_index, event in enumerate(track.events):
            if track_index == selected_track and event_index in changed_indexes:
                assert event.kind == "midi" and len(event.data) == 2
                event = replace(event, data=bytes((127, event.data[1])))
            events.append(event)
        tracks.append(Track(events))

    boundary = MidiFile(source.format, source.division, tracks)
    destination.write_bytes(write_smf(boundary))
    parsed = read_smf(destination.read_bytes())
    boundary_notes = notes_by_track(parsed)
    assert any(note[1] == 127 for note in boundary_notes[selected_track]), (
        "Boundary MIDI does not contain a selected note at pitch 127"
    )
    return selected_note.pitch


def prepare_dependencies(
    temp_dir: Path,
    environment: dict[str, str],
    temp_root: Path,
) -> Path:
    dependencies = FRONTEND / "node_modules"
    if (
        (dependencies / "@playwright" / "test" / "package.json").is_file()
        and (dependencies / "vite" / "bin" / "vite.js").is_file()
    ):
        return dependencies

    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "midi-transpose-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temp_dir / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(
                ["npm", "ci", "--no-audit", "--no-fund"],
                cwd=dependency_root,
                env=environment,
                stdout=log,
                stderr=subprocess.STDOUT,
                check=True,
                timeout=600,
            )
    return installed


def stage_frontend(temp_dir: Path, dependencies: Path) -> Path:
    staged_frontend = temp_dir / "frontend"
    shutil.copytree(
        FRONTEND,
        staged_frontend,
        ignore=shutil.ignore_patterns("node_modules", "dist"),
    )
    (staged_frontend / "node_modules").symlink_to(dependencies, target_is_directory=True)
    return staged_frontend


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(
        environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright"))
    )
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(
        sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True)
    )
    return str(candidates[0]) if candidates else shutil.which("chromium")


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_server(url: str, process: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Vite exited before startup; see vite.log.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    raise RuntimeError("Vite did not become ready within 60 seconds; see vite.log.")


def stop_process(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run_browser(
    temp_dir: Path,
    artifacts: Path,
    frontend: Path,
    dependencies: Path,
    environment: dict[str, str],
    fixture: Path,
    boundary_fixture: Path,
    melody_name: str,
) -> None:
    driver = temp_dir / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    url = f"http://127.0.0.1:{free_port()}"
    port = url.rsplit(":", 1)[1]
    config = temp_dir / "browser-config.json"
    config.write_text(
        json.dumps(
            {
                "frontend": str(frontend),
                "artifacts": str(artifacts),
                "fixture": str(fixture),
                "boundaryFixture": str(boundary_fixture),
                "melodyName": melody_name,
                "url": url,
                "chromium": cached_chromium(environment),
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    logs = (artifacts / "vite.log", artifacts / "browser.log")
    vite_entry = dependencies / "vite" / "bin" / "vite.js"
    browser_environment = {
        **environment,
        "NODE_PATH": str(dependencies),
        # Chromium appends a profile and SingletonSocket path to TMPDIR. Keep
        # this base short because Unix sockets have a strict path-length limit.
        "TMPDIR": "/tmp",
        "TMP": "/tmp",
        "TEMP": "/tmp",
    }
    with logs[0].open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(vite_entry), "--host", "127.0.0.1", "--port", port, "--strictPort"],
            cwd=frontend,
            env=browser_environment,
            stdout=vite_log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            wait_for_server(url, server)
            with logs[1].open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)],
                    cwd=temp_dir,
                    env=browser_environment,
                    stdout=browser_log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
                try:
                    returncode = browser.wait(timeout=240)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)

    replacements = sorted(
        (
            (str(path), replacement)
            for path, replacement in (
                (artifacts, "<artifacts>"),
                (FRONTEND, "<frontend>"),
                (frontend, "<frontend>"),
                (fixture, "<fixture>"),
                (boundary_fixture, "<boundary-fixture>"),
                (ROOT, "<repo>"),
                (url, "<workstation>"),
            )
        ),
        key=lambda item: len(item[0]),
        reverse=True,
    )
    for log_path in logs:
        if log_path.exists():
            content = log_path.read_text(encoding="utf-8", errors="replace")
            for original_path, replacement in replacements:
                content = content.replace(original_path, replacement)
            log_path.write_text(content, encoding="utf-8")


def artifact_directory(requested: Path | None, temp_root: Path) -> Path:
    if requested:
        result = requested.expanduser().resolve()
    else:
        result = Path(tempfile.mkdtemp(prefix="midi-transpose-evidence-", dir=temp_root))
        return result
    result.mkdir(parents=True, exist_ok=False)
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--artifacts-dir",
        type=Path,
        help="write durable screenshots, logs, traces, MIDI exports, and verification results here",
    )
    arguments = parser.parse_args()

    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    artifacts = artifact_directory(arguments.artifacts_dir, temp_root)
    original_bytes = FIXTURE.read_bytes()
    original_hash = hashlib.sha256(original_bytes).hexdigest()
    source = read_smf(original_bytes)
    source_names = [track_name(track) for track in source.tracks]
    source_notes = notes_by_track(source)
    melody_index = next(
        (
            index
            for index, (name, notes) in enumerate(zip(source_names, source_notes, strict=True))
            if notes and "旋律" in name
        ),
        None,
    )
    assert melody_index is not None, "Fixture must contain a named melody track"
    assert all(source_names), "The MIDI fixture must have named tracks"
    drum_tracks = {
        index
        for index, (name, notes) in enumerate(zip(source_names, source_notes, strict=True))
        if any(channel == 9 for channel, *_ in notes)
        or "鼓" in name
        or "drum" in name.lower()
    }
    assert drum_tracks and melody_index not in drum_tracks, (
        "Fixture must contain a separate melody and drum track"
    )
    assert any(source_notes[index] for index in range(len(source.tracks)) if index != melody_index), (
        "Fixture must contain notes on another track"
    )
    selected_track_indexes = {melody_index}

    temp_dir = Path(tempfile.mkdtemp(prefix="midi-transpose-smoke-", dir=temp_root))
    environment = {
        **os.environ,
        "CI": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
    }
    boundary_fixture = temp_dir / "boundary.mid"
    try:
        original_boundary_pitch = make_boundary_fixture(source, melody_index, boundary_fixture)
        dependencies = prepare_dependencies(temp_dir, environment, temp_root)
        staged_frontend = stage_frontend(temp_dir, dependencies)
        run_browser(
            temp_dir,
            artifacts,
            staged_frontend,
            dependencies,
            environment,
            FIXTURE,
            boundary_fixture,
            source_names[melody_index],
        )
        checks = [
            verify_export(source, artifacts / "plus-two.mid", selected_track_indexes, 2),
            verify_export(source, artifacts / "minus-three.mid", selected_track_indexes, -3),
        ]
        assert hashlib.sha256(FIXTURE.read_bytes()).hexdigest() == original_hash, (
            "The source MIDI fixture was modified"
        )
        browser_evidence = json.loads(
            (artifacts / "browser-evidence.json").read_text(encoding="utf-8")
        )
        assert browser_evidence.get("result") == "passed", (
            "Browser evidence does not report a passing run"
        )
        assert browser_evidence.get("overflow_alert_verified") is True
        assert browser_evidence.get("disabled_export_attempted") is True
        summary = {
            "result": "passed",
            "entry": "real Chromium /#/workstation",
            "fixture": "examples/range_transpose/after-rain.mid",
            "source_sha256": original_hash,
            "source_unchanged": True,
            "track_names": source_names,
            "selected_melody_track": source_names[melody_index],
            "selected_tracks": [source_names[index] for index in sorted(selected_track_indexes)],
            "unselected_tracks_unchanged": [
                source_names[index] for index in range(len(source.tracks)) if index not in selected_track_indexes
            ],
            "drum_tracks_unchanged": [source_names[index] for index in sorted(drum_tracks)],
            "boundary_fixture_selected_pitch": 127,
            "boundary_original_pitch": original_boundary_pitch,
            "browser": browser_evidence,
            "independent_midi_checks": checks,
        }
        (artifacts / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    except Exception as error:
        (artifacts / "failure.txt").write_text(
            f"{type(error).__name__}: {error}\n", encoding="utf-8"
        )
        print(f"MIDI transpose smoke failed; logs, screenshots, and trace are retained at {artifacts}", file=sys.stderr)
        raise
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)

    print(
        "MIDI transpose smoke passed: selected melody exports at +2 and -3 were independently "
        "verified, unselected and drum tracks were preserved, and the boundary overflow blocked export."
    )
    print(f"Evidence: {artifacts}")


if __name__ == "__main__":
    main()
