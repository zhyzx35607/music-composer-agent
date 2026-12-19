"""Build the frontend in isolation and exercise the MIDI practice export in Chromium.

The smoke test deliberately installs dependencies into a temporary copy of the
frontend.  The repository's shared ``frontend/node_modules`` may be in use by
another check, so using it directly can turn a successful ``npm ci`` into a
partially populated install.  The temporary copy also gives the Vite preview
and Playwright driver one consistent dependency tree for the whole run.
"""

from __future__ import annotations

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
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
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
const evidence = {
  console_errors: [], page_errors: [], server_errors: [],
  import_completed: false, tempo_ratios: [], downloads: [], screenshots: [],
  deselected_music_track_before_practice_export: false,
}
let browser
let context
let page

function clean(value) {
  return String(value)
    .replaceAll(config.frontend, '<frontend>')
    .replaceAll(config.fixture, '<fixture>')
    .replaceAll(config.artifacts, '<artifacts>')
    .replaceAll(config.url, '<workstation>')
}

async function downloadPractice(dialog, percent, artifactName) {
  const ratioInput = dialog.getByTestId('practice-tempo-ratio')
  await ratioInput.fill(String(percent))
  await expect(ratioInput).toHaveValue(String(percent))
  const pending = page.waitForEvent('download')
  await dialog.getByTestId('practice-tempo-download').click()
  const file = await pending
  assert.ok(file.suggestedFilename().toLowerCase().endsWith('.mid'), 'Export did not suggest a MIDI filename')
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.tempo_ratios.push(percent)
  evidence.downloads.push({ percent, filename: file.suggestedFilename(), artifact: artifactName })
  await page.screenshot({ path: join(config.artifacts, `practice-${percent}-percent.png`), fullPage: true })
  evidence.screenshots.push(`practice-${percent}-percent.png`)
}

try {
  const playwrightExecutable = chromium.executablePath()
  const executablePath = existsSync(playwrightExecutable) ? playwrightExecutable : config.chromium
  assert.ok(executablePath && existsSync(executablePath), 'No installed Playwright Chromium or system Chromium was found; install no browser as part of this smoke test')
  browser = await chromium.launch({ executablePath, headless: true })
  context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
  await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
  page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('console', message => {
    if (message.type() === 'error') evidence.console_errors.push(clean(message.text()))
  })
  page.on('pageerror', error => evidence.page_errors.push(clean(error.message)))
  page.on('response', response => {
    if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: clean(response.url()) })
  })
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('selected-track-midi-panel')).toBeVisible()
  await expect(dialog.getByTestId('selected-track-midi-source')).toContainText('tempo-map-fixture.mid')
  await expect(dialog.getByTestId('selected-track-midi-track-1')).toBeChecked()
  await expect(dialog.getByTestId('selected-track-midi-track-2')).toBeChecked()
  await expect(dialog.getByTestId('practice-tempo-ratio')).toBeVisible()
  evidence.import_completed = true
  await page.screenshot({ path: join(config.artifacts, 'imported-midi.png'), fullPage: true })
  evidence.screenshots.push('imported-midi.png')

  await downloadPractice(dialog, 50, 'practice-50-percent.mid')
  await downloadPractice(dialog, 100, 'practice-100-percent.mid')

  const bassSelection = dialog.getByTestId('selected-track-midi-track-2')
  await expect(bassSelection).toBeChecked()
  await bassSelection.uncheck()
  await expect(bassSelection).not.toBeChecked()
  evidence.deselected_music_track_before_practice_export = true
  await downloadPractice(dialog, 125, 'practice-125-percent-all-tracks.mid')

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  evidence.result = 'passed'
} catch (error) {
  evidence.result = 'failed'
  evidence.error = clean(error.stack ?? String(error))
  await page?.screenshot({ path: join(config.artifacts, 'failure.png'), fullPage: true }).catch(() => {})
  if (page) await writeFile(join(config.artifacts, 'failure.html'), await page.content()).catch(() => {})
  throw error
} finally {
  await writeFile(join(config.artifacts, 'browser-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  if (context) await context.tracing.stop({ path: join(config.artifacts, 'trace.zip') }).catch(() => {})
  if (browser) await browser.close().catch(() => {})
}
"""


def make_fixture() -> MidiFile:
    return MidiFile(
        format=1,
        division=480,
        tracks=[
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"Conductor", order=0),
                Event(0, "meta", meta_type=0x58, payload=bytes((4, 2, 24, 8)), order=1),
                Event(0, "meta", meta_type=0x51, payload=(500_000).to_bytes(3, "big"), order=2),
                Event(960, "meta", meta_type=0x51, payload=(600_000).to_bytes(3, "big"), order=3),
                Event(1920, "meta", meta_type=0x2F, order=4),
            ]),
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"Piano", order=0),
                Event(0, "midi", status=0xC0, data=bytes((0,)), order=1),
                Event(0, "midi", status=0x90, data=bytes((60, 91)), order=2),
                Event(480, "midi", status=0x80, data=bytes((60, 0)), order=3),
                Event(960, "midi", status=0x90, data=bytes((64, 82)), order=4),
                Event(1440, "midi", status=0x80, data=bytes((64, 0)), order=5),
                Event(1920, "meta", meta_type=0x2F, order=6),
            ]),
            Track([
                Event(0, "meta", meta_type=0x03, payload=b"Bass", order=0),
                Event(0, "midi", status=0xC1, data=bytes((40,)), order=1),
                Event(240, "midi", status=0x91, data=bytes((48, 88)), order=2),
                Event(720, "midi", status=0x81, data=bytes((48, 0)), order=3),
                Event(1440, "midi", status=0x91, data=bytes((50, 79)), order=4),
                Event(1920, "midi", status=0x81, data=bytes((50, 0)), order=5),
                Event(1920, "meta", meta_type=0x2F, order=6),
            ]),
        ],
    )


def track_name(track: Track) -> str:
    return next(
        (event.payload.decode("utf-8", errors="replace") for event in track.events
         if event.kind == "meta" and event.meta_type == 0x03),
        "",
    )


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    assert not findings, f"MIDI note pairing failed: {findings}"
    return [
        sorted((note.channel, note.pitch, note.velocity, note.start, note.end)
               for note in notes if note.track == index)
        for index in range(len(midi.tracks))
    ]


def event_signature(midi: MidiFile, ratio: float) -> list[list[tuple[object, ...]]]:
    result = []
    for track in midi.tracks:
        signatures = []
        for event in track.events:
            payload = event.payload
            if event.kind == "meta" and event.meta_type == 0x51:
                original_mpqn = int.from_bytes(payload, "big")
                payload = round(original_mpqn / ratio).to_bytes(3, "big")
            signatures.append((event.tick, event.kind, event.status, event.data,
                               event.meta_type, payload, event.order))
        result.append(signatures)
    return result


def verify_export(source: MidiFile, source_bytes: bytes, path: Path, percent: int) -> dict[str, object]:
    ratio = percent / 100
    exported_bytes = path.read_bytes()
    exported = read_smf(exported_bytes)
    assert (exported.format, exported.division, len(exported.tracks)) == (
        source.format, source.division, len(source.tracks)
    ), f"{path.name}: MIDI format, division, or track count changed"
    assert event_signature(exported, 1) == event_signature(source, ratio), (
        f"{path.name}: event order, note data, track metadata, or scaled tempo events changed"
    )
    assert notes_by_track(exported) == notes_by_track(source), (
        f"{path.name}: note pitches, starts, durations, or velocities changed"
    )
    if percent == 100:
        assert exported_bytes == source_bytes, "100% export did not preserve the original MIDI bytes"

    expected_tempos = [
        (track_index, event.tick, round(int.from_bytes(event.payload, "big") / ratio))
        for track_index, track in enumerate(source.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]
    actual_tempos = [
        (track_index, event.tick, int.from_bytes(event.payload, "big"))
        for track_index, track in enumerate(exported.tracks)
        for event in track.events
        if event.kind == "meta" and event.meta_type == 0x51
    ]
    assert actual_tempos == expected_tempos, f"{path.name}: tempo map did not scale by {percent}%"
    return {
        "file": path.name,
        "percent": percent,
        "tempo_events": actual_tempos,
        "notes_per_track": [len(track_notes) for track_notes in notes_by_track(exported)],
        "event_order_and_all_non_tempo_event_data_verified": True,
        "note_pitch_start_duration_velocity_verified": True,
        "source_bytes_preserved_at_100_percent": percent != 100 or exported_bytes == source_bytes,
    }


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_server(url: str, process: subprocess.Popen[str]) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Vite preview exited before startup; see preview.log.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    raise RuntimeError("Vite preview did not become ready within 60 seconds; see preview.log.")


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True))
    for executable in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable"):
        found = shutil.which(executable)
        if found:
            candidates.append(Path(found))
    return str(candidates[0]) if candidates else None


def copy_frontend(destination: Path) -> None:
    """Copy source files without carrying over a shared install or build output."""
    shutil.copytree(
        FRONTEND,
        destination,
        ignore=shutil.ignore_patterns("node_modules", "dist"),
        symlinks=True,
    )


def run_browser(frontend: Path, artifacts: Path, environment: dict[str, str], fixture: Path,
                chromium: str | None) -> None:
    driver = artifacts / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    url = f"http://127.0.0.1:{free_port()}"
    config = artifacts / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(frontend), "artifacts": str(artifacts), "fixture": str(fixture),
        "url": url, "chromium": chromium,
    }, ensure_ascii=False), encoding="utf-8")
    preview_log_path = artifacts / "preview.log"
    browser_log_path = artifacts / "browser.log"
    with preview_log_path.open("w", encoding="utf-8") as preview_log:
        preview = subprocess.Popen(
            ["npm", "run", "preview", "--", "--host", "127.0.0.1",
             "--port", url.rsplit(":", 1)[1], "--strictPort"],
            cwd=frontend, env=environment, stdout=preview_log, stderr=subprocess.STDOUT,
            start_new_session=True, text=True,
        )
        try:
            wait_for_server(url, preview)
            browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
            with browser_log_path.open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)], cwd=artifacts, env=browser_environment,
                    stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True, text=True,
                )
                try:
                    returncode = browser.wait(timeout=240)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(preview)


def stop_process(process: subprocess.Popen[str]) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)


def run_logged(command: list[str], cwd: Path, environment: dict[str, str], log_path: Path,
               timeout: int) -> None:
    with log_path.open("w", encoding="utf-8") as log:
        subprocess.run(command, cwd=cwd, env=environment, stdout=log, stderr=subprocess.STDOUT,
                       check=True, timeout=timeout, text=True)


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    artifacts = Path(tempfile.mkdtemp(prefix="music-ci-recovery-", dir=temp_root))
    runtime = artifacts / "runtime"
    runtime.mkdir()
    isolated_frontend = artifacts / "frontend"
    copy_frontend(isolated_frontend)
    environment = {
        **os.environ,
        "CI": "1",
        "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD": "1",
        "TMPDIR": str(runtime),
        "TMP": str(runtime),
        "TEMP": str(runtime),
        "npm_config_cache": str(artifacts / "npm-cache"),
        "NPM_CONFIG_CACHE": str(artifacts / "npm-cache"),
        "NODE_COMPILE_CACHE": str(artifacts / "node-compile-cache"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    fixture_path = artifacts / "tempo-map-fixture.mid"
    source_bytes = write_smf(make_fixture())
    fixture_path.write_bytes(source_bytes)
    source_hash = hashlib.sha256(source_bytes).hexdigest()
    source = read_smf(source_bytes)
    source_names = [track_name(track) for track in source.tracks]
    assert source_names == ["Conductor", "Piano", "Bass"], "Fixture track names are unexpected"
    assert [len(track_notes) for track_notes in notes_by_track(source)] == [0, 2, 2], (
        "Fixture must contain a conductor and two pitched music tracks"
    )

    try:
        run_logged(["npm", "ci"], isolated_frontend, environment,
                   artifacts / "npm-ci.log", 600)
        run_logged(["npm", "run", "build"], isolated_frontend, environment,
                   artifacts / "npm-build-default.log", 600)
        workstation_environment = {**environment, "VITE_DEFAULT_WORKSTATION": "true"}
        run_logged(["npm", "run", "build"], isolated_frontend, workstation_environment,
                   artifacts / "npm-build-workstation.log", 600)
        chromium = cached_chromium(environment)
        run_browser(isolated_frontend, artifacts, workstation_environment, fixture_path, chromium)

        checks = [
            verify_export(source, source_bytes, artifacts / "practice-50-percent.mid", 50),
            verify_export(source, source_bytes, artifacts / "practice-100-percent.mid", 100),
            verify_export(source, source_bytes, artifacts / "practice-125-percent-all-tracks.mid", 125),
        ]
        assert hashlib.sha256(fixture_path.read_bytes()).hexdigest() == source_hash, (
            "The source MIDI fixture was modified"
        )
        browser_evidence = json.loads((artifacts / "browser-evidence.json").read_text(encoding="utf-8"))
        assert browser_evidence.get("result") == "passed", "Browser evidence does not report a passing run"
        summary = {
            "result": "passed",
            "frontend_install": "npm ci (isolated temporary frontend copy)",
            "frontend_builds": [
                "npm run build",
                "VITE_DEFAULT_WORKSTATION=true npm run build",
            ],
            "entry": "built Vite preview / real Chromium /#/workstation",
            "fixture": "generated format-1 MIDI with conductor, piano, and bass tracks",
            "source_sha256": source_hash,
            "source_unchanged": True,
            "ui": browser_evidence,
            "independent_midi_checks": checks,
        }
        (artifacts / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    except Exception as error:
        (artifacts / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"音乐前端 CI 复验失败；日志、截图和追踪文件保留在：{artifacts}", file=sys.stderr)
        raise
    print("音乐前端 CI 复验通过：干净安装与生产构建成功；50%、100%、125% 练习速度导出保留音符和事件数据，源 MIDI 未变化。")
    print(f"复验产物：{artifacts}")


if __name__ == "__main__":
    main()
