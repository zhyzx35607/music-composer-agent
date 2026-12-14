"""Exercise section variations through the real Chromium workstation UI."""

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
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
EXAMPLE = ROOT / "examples" / "piano_roll" / "short-melody.mid"
MELODY_NAME = "Morning Sketch - Melody"
DRUM_NAME = "Smoke drums - untouched"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import (
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)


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
const evidence = { console_errors: [], page_errors: [], server_errors: [], auditions: [], downloads: [] }
page.on('console', message => {
  if (message.type() === 'error') evidence.console_errors.push(message.text())
})
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() })
})

async function download(buttonName, filename) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  const file = await pending
  const destination = join(config.artifacts, filename)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push(filename)
  return destination
}

async function exportScore(filename) {
  return JSON.parse(await readFile(await download('导出 JSON', filename), 'utf8'))
}

async function importMidi(filename) {
  const pending = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '导入 MIDI', exact: true }).click()
  await (await pending).setFiles(filename)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: new RegExp(config.melody_name) }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('button', { name: config.melody_name, exact: true })).toBeVisible()
}

async function audition(panel, label) {
  const before = await page.evaluate(() => window.__sectionVariationAudioStarts)
  await panel.getByTestId('section-variation-preview').click()
  await expect.poll(() => page.evaluate(() => window.__sectionVariationAudioStarts)).toBeGreaterThan(before)
  await panel.getByTestId('section-variation-stop').click()
  evidence.auditions.push({ candidate: label, scheduled_sources: await page.evaluate(() => window.__sectionVariationAudioStarts) - before })
}

try {
  await page.addInitScript(() => {
    window.__sectionVariationAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__sectionVariationAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await importMidi(config.fixture)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const savedBefore = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  assert.ok(savedBefore, 'The imported project was not saved through the UI')
  const baseline = await exportScore('baseline.music.json')
  assert.deepEqual(JSON.parse(savedBefore).score, baseline)
  const melodyIndex = baseline.tracks.findIndex(track => track.name === config.melody_name)
  assert.ok(melodyIndex >= 0)
  await download('导出 MIDI', 'baseline.mid')

  await page.getByRole('button', { name: '段落变奏', exact: true }).click()
  const panel = page.getByTestId('section-variation-panel')
  await expect(panel).toBeVisible()
  await panel.getByLabel('段落变奏轨道', { exact: true }).selectOption(String(melodyIndex))
  await panel.getByLabel('段落变奏起始小节', { exact: true }).fill('2')
  await panel.getByLabel('段落变奏结束小节', { exact: true }).fill('2')
  await panel.getByLabel('段落变奏移调半音', { exact: true }).fill('2')
  await panel.getByTestId('section-variation-generate').click()
  const candidates = [
    { label: 'transpose', testId: 'section-variation-transpose-candidate' },
    { label: 'swing', testId: 'section-variation-swing-candidate' },
    { label: 'simplify', testId: 'section-variation-simplify-candidate' },
  ]
  for (const candidate of candidates) {
    await expect(panel.getByTestId(candidate.testId)).toBeVisible()
  }
  assert.deepEqual(await exportScore('generated-preview.music.json'), baseline, 'Generation modified the active project')
  for (const candidate of candidates) {
    const button = panel.getByTestId(candidate.testId)
    await button.click()
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await audition(panel, candidate.label)
  }
  const original = panel.getByTestId('section-variation-original')
  await original.click()
  await expect(original).toHaveAttribute('aria-pressed', 'true')
  await audition(panel, 'original')
  assert.deepEqual(await exportScore('auditioned-preview.music.json'), baseline, 'Audition modified the active project')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedBefore, 'Preview changed the saved project')
  await download('导出 MIDI', 'preview.mid')

  await panel.getByTestId(candidates[0].testId).click()
  await panel.getByTestId('section-variation-apply').click()
  const applied = await exportScore('applied.music.json')
  const expected = structuredClone(baseline)
  let changedNotes = 0
  for (const note of expected.tracks[melodyIndex].notes) {
    if (note.start >= 4 && note.start < 8) {
      note.pitch += 2
      changedNotes++
    }
  }
  assert.ok(changedNotes > 0, 'The fixture has no notes in the selected second bar')
  assert.deepEqual(applied, expected, 'Confirmation did not exclusively change the selected melody section')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedBefore, 'Confirmation saved without the user clicking Save')
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const savedAfter = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  assert.deepEqual(JSON.parse(savedAfter).score, applied)
  assert.notEqual(savedAfter, savedBefore)
  await writeFile(join(config.artifacts, 'saved-project.json'), `${savedAfter}\n`)

  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(page.getByRole('button', { name: config.melody_name, exact: true })).toBeVisible()
  assert.deepEqual(await exportScore('reopened.music.json'), applied, 'Saved section changes were lost on reload and reopen')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedAfter)
  const exportedMidi = await download('导出 MIDI', 'section-variation.mid')
  await importMidi(exportedMidi)
  const roundtrip = await exportScore('midi-reimported.music.json')
  assert.deepEqual(roundtrip.tracks, applied.tracks, 'Exported MIDI did not reopen with the same notes and tracks')
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', selected_bars: [2, 2], semitones: 2, changed_notes: changedNotes, track: config.melody_name })
} catch (error) {
  evidence.result = 'failed'
  evidence.error = error.stack ?? String(error)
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
        (event.payload.decode("utf-8") for event in track.events if event.kind == "meta" and event.meta_type == 3),
        "",
    )


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    assert not findings, f"MIDI note pairing failed: {findings}"
    return [
        sorted((note.channel, note.pitch, note.velocity, note.start, note.end) for note in notes if note.track == index)
        for index in range(len(midi.tracks))
    ]


def non_note_events(track: Track) -> list[tuple]:
    return [
        (event.tick, event.kind, event.status, event.data, event.meta_type, event.payload)
        for event in track.events
        if not (event.kind == "midi" and event.status >> 4 in (8, 9))
    ]


def make_fixture(destination: Path, original: bytes) -> None:
    midi = read_smf(original)
    events = [Event(0, "meta", meta_type=3, payload=DRUM_NAME.encode())]
    for beat in range(8):
        pitch = 36 if beat % 2 == 0 else 38
        events.extend((
            Event(beat * midi.division, "midi", status=0x99, data=bytes((pitch, 82)), order=beat * 2 + 1),
            Event(beat * midi.division + 120, "midi", status=0x89, data=bytes((pitch, 0)), order=beat * 2 + 2),
        ))
    events.append(Event(8 * midi.division, "meta", meta_type=0x2F, order=20))
    midi.tracks.append(Track(events))
    destination.write_bytes(write_smf(midi))


def verify_midi(artifacts: Path, fixture: Path) -> dict:
    source = read_smf(fixture.read_bytes())
    original_notes = notes_by_track(source)
    names = [track_name(track) for track in source.tracks]
    melody_index = names.index(MELODY_NAME)
    assert DRUM_NAME in names and any("bass" in name.lower() for name in names)
    changed_notes = sum(4 * source.division <= note[3] < 8 * source.division for note in original_notes[melody_index])
    for filename in ("baseline.mid", "preview.mid", "section-variation.mid"):
        exported = read_smf((artifacts / filename).read_bytes())
        assert (exported.format, exported.division, len(exported.tracks)) == (source.format, source.division, len(source.tracks)), filename
        assert [track_name(track) for track in exported.tracks] == names, f"{filename}: track names changed"
        expected = [list(notes) for notes in original_notes]
        if filename == "section-variation.mid":
            expected[melody_index] = sorted(
                (channel, pitch + 2 if 4 * source.division <= start < 8 * source.division else pitch, velocity, start, end)
                for channel, pitch, velocity, start, end in original_notes[melody_index]
            )
        assert notes_by_track(exported) == expected, f"{filename}: unexpected pitch, timing, velocity, or channel change"
        assert [non_note_events(track) for track in exported.tracks] == [non_note_events(track) for track in source.tracks], (
            f"{filename}: tempo, meter, program, track metadata, or end time changed"
        )
    return {"format": source.format, "division": source.division, "tracks": names, "changed_notes": changed_notes, "preserved": ["unselected bars", "bass", "drums", "timing", "velocity", "channels", "tempo map", "meter", "programs", "metadata"]}


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> None:
    dependencies = FRONTEND / "node_modules"
    if (dependencies / "@playwright" / "test" / "package.json").is_file() and (dependencies / "vite" / "bin" / "vite.js").is_file():
        return
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "section-variation-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root, env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    try:
        dependencies.symlink_to(installed, target_is_directory=True)
    except FileExistsError:
        if not (dependencies / "@playwright" / "test" / "package.json").is_file():
            raise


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


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    browser_environment = {**environment, "TMPDIR": str(temporary.parent), "TMP": str(temporary.parent), "TEMP": str(temporary.parent)}
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({"frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture), "melody_name": MELODY_NAME, "url": url, "chromium": cached_chromium(environment)}), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"], cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=FRONTEND, env=browser_environment, stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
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


def main() -> None:
    argparse.ArgumentParser(description="用真实 Chromium 工作站验证段落变奏生成、试听、确认、保存重载及 MIDI 下载。所有产物和依赖缓存保留在 TMPDIR；复用已安装的 Chromium。").parse_args()
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="section-variation-smoke-", dir=temp_root))
    runtime = temporary / "runtime"
    runtime.mkdir()
    environment = {**os.environ, "CI": "1", "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime), "npm_config_cache": str(temp_root / "npm-cache"), "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"), "PYTHONDONTWRITEBYTECODE": "1"}
    source_bytes = EXAMPLE.read_bytes()
    fixture = temporary / "original-melody.mid"
    try:
        make_fixture(fixture, source_bytes)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        prepare_dependencies(temporary, environment, temp_root)
        run_browser(temporary, environment, fixture)
        independent = verify_midi(temporary, fixture)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "The imported MIDI fixture was overwritten"
        assert EXAMPLE.read_bytes() == source_bytes, "The repository MIDI example was modified"
        evidence = {"entry": "real Chromium /#/workstation", "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")), "independent_midi": independent, "source_sha256": fixture_hash}
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"段落变奏烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    print("段落变奏烟测通过：3 个候选和原版真实音频试听；确认前作品不变；仅更新第 2 小节；保存重载和 MIDI 往返校验通过；console.error/pageerror/5xx 均为 0。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
