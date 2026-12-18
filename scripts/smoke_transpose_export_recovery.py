"""Exercise workstation MIDI transpose controls and validate exported files."""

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
FIXTURE = ROOT / "examples" / "range_transpose" / "after-rain.mid"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, Track, pair_notes, read_smf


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
  console_errors: [], page_errors: [], server_errors: [],
  import_completed: false, selected_all_pitch_tracks: false,
  controls: [], screenshots: [], overflow_alert_verified: false, disabled_export_attempted: false,
  overflow_actions_disabled_verified: false,
  downloads: [],
}

function clean(value) {
  return String(value)
    .replaceAll(config.frontend, '<frontend>')
    .replaceAll(config.fixture, '<fixture>')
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

async function downloadMidi(offset, artifactName) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出移调 MIDI' }).click()
  const file = await pending
  assert.ok(file.suggestedFilename().toLowerCase().endsWith('.mid'), 'Export did not suggest a MIDI filename')
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push({ offset, filename: file.suggestedFilename(), artifact: artifactName })
  return destination
}

try {
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: new RegExp(config.focusTrack) }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
  evidence.import_completed = true

  const panel = page.locator('section[aria-labelledby="range-transpose-title"]')
  await expect(panel).toBeVisible()
  await page.screenshot({ path: join(config.artifacts, 'import.png'), fullPage: true })
  evidence.screenshots.push('import.png')
  const trackSelector = page.getByLabel('移调有音高轨道')
  await trackSelector.selectOption('all')
  evidence.selected_all_pitch_tracks = true
  const offsetInput = page.getByLabel('自选移调半音数')

  await panel.getByRole('button', { name: '升高一个半音' }).click()
  await expect(offsetInput).toHaveValue('1')
  evidence.controls.push({ action: 'raise_one_semitone', value: 1 })
  await page.screenshot({ path: join(config.artifacts, 'raise-one.png'), fullPage: true })
  evidence.screenshots.push('raise-one.png')
  await downloadMidi(1, 'plus-one.mid')

  await panel.getByRole('button', { name: '降低一个半音' }).click()
  await expect(offsetInput).toHaveValue('0')
  evidence.controls.push({ action: 'lower_one_semitone', value: 0 })

  await offsetInput.fill('3')
  await panel.getByRole('button', { name: '恢复原音高' }).click()
  await expect(offsetInput).toHaveValue('0')
  evidence.controls.push({ action: 'restore_original_pitch', value: 0 })
  await page.screenshot({ path: join(config.artifacts, 'restored.png'), fullPage: true })
  evidence.screenshots.push('restored.png')
  await downloadMidi(0, 'restored-original.mid')

  await offsetInput.fill('127')
  const overflowAlert = panel.getByRole('alert').filter({ hasText: '已阻止试听、另存和导出' })
  await expect(overflowAlert).toContainText('请调整移调值')
  const exportButton = panel.getByRole('button', { name: '导出移调 MIDI' })
  await expect(exportButton).toBeDisabled()
  await expect(panel.getByRole('button', { name: '试听移调版' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '另存为独立版本' })).toBeDisabled()
  evidence.overflow_actions_disabled_verified = true
  evidence.overflow_alert_verified = true
  await page.screenshot({ path: join(config.artifacts, 'overflow-blocked.png'), fullPage: true })
  evidence.screenshots.push('overflow-blocked.png')
  // HTML button.click() is inert for a disabled button; this checks the blocked UI action itself.
  const unexpectedDownload = page.waitForEvent('download', { timeout: 750 })
    .then(() => true, () => false)
  await exportButton.evaluate(element => element.click())
  evidence.disabled_export_attempted = true
  assert.equal(await unexpectedDownload, false, 'An extreme offset unexpectedly downloaded a MIDI file')

  await offsetInput.fill('-2')
  await expect(overflowAlert).toBeHidden()
  evidence.controls.push({ action: 'set_transpose', value: -2 })
  await downloadMidi(-2, 'minus-two.mid')

  await expect(page.getByRole('alert')).toHaveCount(0)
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


def track_metadata(midi: MidiFile) -> list[dict[str, object]]:
    result = []
    for track in midi.tracks:
        channels = sorted({event.status & 0x0F for event in track.events if event.kind == "midi"})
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


def verify_export(source: MidiFile, exported_path: Path, offsets: list[int]) -> dict[str, object]:
    exported = read_smf(exported_path.read_bytes())
    assert (exported.format, exported.division, len(exported.tracks)) == (
        source.format, source.division, len(source.tracks)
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
    for track_index, (original, actual, offset) in enumerate(zip(source_notes, actual_notes, offsets, strict=True)):
        expected = sorted((channel, pitch + offset, velocity, start, end)
                          for channel, pitch, velocity, start, end in original)
        assert actual == expected, (
            f"{exported_path.name}: note pitches, starts, durations, or velocities changed on "
            f"{track_name(source.tracks[track_index])!r}"
        )
        assert all(0 <= note[1] <= 127 for note in actual), (
            f"{exported_path.name}: an exported pitch is outside MIDI range"
        )

    return {
        "file": exported_path.name,
        "offsets_by_track": {
            track_name(track): offset for track, offset in zip(source.tracks, offsets, strict=True)
        },
        "notes_per_track": [len(track_notes) for track_notes in actual_notes],
        "format": exported.format,
        "division": exported.division,
        "track_metadata_verified": True,
        "note_pitch_start_duration_velocity_verified": True,
        "tempo_and_time_signature_verified": True,
    }


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> Path | None:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return None
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "transpose-export-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root,
                           env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    try:
        dependencies.symlink_to(installed, target_is_directory=True)
        return installed
    except FileExistsError:
        if not (dependencies / "@playwright" / "test" / "package.json").is_file():
            raise
        return None


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True))
    return str(candidates[0]) if candidates else shutil.which("chromium")


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_server(url: str, process: subprocess.Popen) -> None:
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


def run_browser(temporary: Path, environment: dict[str, str], focus_track: str) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    # Keep Chromium's profile path short without creating temporary files outside
    # the requested TMPDIR; the browser process runs from this smoke's temp dir.
    browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(FIXTURE),
        "focusTrack": focus_track, "url": url, "chromium": cached_chromium(environment),
    }, ensure_ascii=False), encoding="utf-8")
    logs = (temporary / "vite.log", temporary / "browser.log")
    try:
        with logs[0].open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen(["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
                                       "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"],
                                      cwd=FRONTEND, env=environment, stdout=vite_log,
                                      stderr=subprocess.STDOUT, start_new_session=True)
            try:
                wait_for_server(url, server)
                with logs[1].open("w", encoding="utf-8") as browser_log:
                    browser = subprocess.Popen(["node", str(driver), str(config)], cwd=temporary,
                                               env=browser_environment, stdout=browser_log,
                                               stderr=subprocess.STDOUT, start_new_session=True)
                    try:
                        returncode = browser.wait(timeout=240)
                        if returncode:
                            raise subprocess.CalledProcessError(returncode, browser.args)
                    finally:
                        if browser.poll() is None:
                            os.killpg(browser.pid, signal.SIGTERM)
                            try:
                                browser.wait(timeout=5)
                            except subprocess.TimeoutExpired:
                                os.killpg(browser.pid, signal.SIGKILL)
                                browser.wait(timeout=5)
            finally:
                if server.poll() is None:
                    os.killpg(server.pid, signal.SIGTERM)
                    try:
                        server.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        os.killpg(server.pid, signal.SIGKILL)
                        server.wait(timeout=5)
    finally:
        replacements = sorted(
            ((str(path), replacement) for path, replacement in (
                (temporary, "<artifacts>"), (FRONTEND, "<frontend>"), (FIXTURE, "<fixture>"),
                (ROOT, "<repo>"), (url, "<workstation>"),
            )),
            key=lambda item: len(item[0]), reverse=True,
        )
        for log_path in logs:
            if log_path.exists():
                content = log_path.read_text(encoding="utf-8", errors="replace")
                for original_path, replacement in replacements:
                    content = content.replace(original_path, replacement)
                log_path.write_text(content, encoding="utf-8")


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="transpose-export-recovery-", dir=temp_root))
    runtime = temporary / "runtime"
    runtime.mkdir()
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(runtime),
        "TMP": str(runtime),
        "TEMP": str(runtime),
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    original = FIXTURE.read_bytes()
    original_hash = hashlib.sha256(original).hexdigest()
    source = read_smf(original)
    source_names = [track_name(track) for track in source.tracks]
    assert len(source.tracks) >= 2 and all(source_names), "The MIDI fixture must have named tracks"
    source_notes = notes_by_track(source)
    drum_tracks = {
        index for index, track in enumerate(source.tracks)
        if any(channel == 9 for channel, *_ in source_notes[index])
        or "鼓" in source_names[index]
        or "drum" in source_names[index].lower()
    }
    selected_tracks = {
        index for index, notes in enumerate(source_notes) if notes and index not in drum_tracks
    }
    assert drum_tracks and selected_tracks, "Fixture must contain pitched notes and a percussion track"
    offsets = [1 if index in selected_tracks else 0 for index in range(len(source.tracks))]
    temporary_dependencies: Path | None = None
    try:
        temporary_dependencies = prepare_dependencies(temporary, environment, temp_root)
        run_browser(temporary, environment, next(source_names[index] for index in selected_tracks))
        checks = [
            verify_export(source, temporary / "plus-one.mid", offsets),
            verify_export(source, temporary / "restored-original.mid", [0] * len(source.tracks)),
            verify_export(
                source,
                temporary / "minus-two.mid",
                [-2 if index in selected_tracks else 0 for index in range(len(source.tracks))],
            ),
        ]
        assert hashlib.sha256(FIXTURE.read_bytes()).hexdigest() == original_hash, "The source MIDI fixture was modified"
        browser_evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        assert browser_evidence.get("result") == "passed", "Browser evidence does not report a passing run"
        summary = {
            "result": "passed",
            "entry": "real Chromium /#/workstation",
            "fixture": "examples/range_transpose/after-rain.mid",
            "source_sha256": original_hash,
            "ui": browser_evidence,
            "independent_midi_checks": checks,
            "selected_pitch_tracks": [source_names[index] for index in sorted(selected_tracks)],
            "unchanged_drum_tracks": [source_names[index] for index in sorted(drum_tracks)],
        }
        (temporary / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"移调 MIDI 导出恢复烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        dependencies = FRONTEND / "node_modules"
        if temporary_dependencies and dependencies.is_symlink() and dependencies.resolve() == temporary_dependencies.resolve():
            dependencies.unlink()
    print("移调 MIDI 导出恢复烟测通过：已通过工作站控件上移、下移并恢复原音高；越界偏移阻止导出；Python 独立校验移调和原音高 MIDI 的音符及轨道元数据。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
