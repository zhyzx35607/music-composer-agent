"""Exercise harmony variants through the workstation and verify exported MIDI."""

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
EXAMPLE = ROOT / "examples" / "track_mix" / "after-rain.music.json"
PROJECT_STORAGE_KEY = "composer-v2.project"
DRAFT_STORAGE_KEY = "music-composer.workstation-drafts.v1"
MELODY_NAME = "旋律一 · 雨滴"
HARMONY_NAME = "和声变体 · 下方三度"
sys.dont_write_bytecode = True


DRIVER = r"""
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
const context = await chromium.launchPersistentContext(config.profile, {
  executablePath, headless: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 },
})
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = context.pages()[0] ?? await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], downloads: [] }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => { if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() }) })

async function download(button, artifactName) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push(file.suggestedFilename())
  return destination
}

async function exportJson(name) {
  const path = await download(page.getByRole('button', { name: '导出 JSON', exact: true }), name)
  return JSON.parse(await readFile(path, 'utf8'))
}

try {
  await page.addInitScript(() => {
    window.__harmonyAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__harmonyAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(config.example)
  const melodyButton = page.getByRole('button', { name: config.melody_name, exact: true })
  await expect(melodyButton).toBeVisible()
  await melodyButton.click()

  await page.getByTestId('bar-loop-end').fill('2')
  await page.getByTestId('bar-loop-start').fill('2')
  await expect(page.getByText('循环已关闭：第 2 至第 2 小节（共 1 小节）', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()

  const projectBaseline = await page.evaluate(key => localStorage.getItem(key), config.project_storage_key)
  assert.ok(projectBaseline, 'Saving the project baseline did not write composer-v2.project')
  const originalScore = JSON.parse(projectBaseline).score
  const originalMelody = originalScore.tracks.find(track => track.name === config.melody_name)
  assert.ok(originalMelody?.notes.length, 'Imported melody track has no notes')
  const exportedBeforePreview = await exportJson('before-preview.music.json')

  const panel = page.getByTestId('harmony-variants-panel')
  await expect(panel).toBeVisible()
  await page.getByTestId('harmony-variants-generate').click()
  await expect(panel.getByRole('radio', { name: '和声方案 1：下方三度' })).toBeChecked()
  const audioStartsBefore = await page.evaluate(() => window.__harmonyAudioStarts)
  await page.getByTestId('harmony-variant-preview-1').click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__harmonyAudioStarts)).toBeGreaterThan(audioStartsBefore)
  evidence.audio_starts = await page.evaluate(() => window.__harmonyAudioStarts) - audioStartsBefore
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
  const exportedAfterPreview = await exportJson('after-preview.music.json')
  assert.deepEqual(exportedAfterPreview, exportedBeforePreview, 'Preview changed the exported JSON')
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), projectBaseline,
    'Generating or previewing a harmony changed composer-v2.project')

  await page.getByTestId('harmony-variant-apply-1').click()
  const harmonyButton = page.getByRole('button', { name: config.harmony_name, exact: true })
  await expect(harmonyButton).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const appliedProjectRaw = await page.evaluate(key => localStorage.getItem(key), config.project_storage_key)
  const appliedScore = JSON.parse(appliedProjectRaw).score
  const appliedMelody = appliedScore.tracks.find(track => track.name === config.melody_name)
  const appliedHarmony = appliedScore.tracks.find(track => track.name === config.harmony_name)
  assert.equal(appliedHarmony?.role, 'harmony')
  assert.notEqual(appliedHarmony.channel, appliedMelody.channel, 'Harmony and melody share a MIDI channel')
  assert.ok(appliedHarmony.notes.length, 'Applied harmony track has no notes')
  assert.deepEqual(appliedMelody.notes, originalMelody.notes, 'Applying harmony changed melody notes')

  const draftTitle = `和声变体烟测-${Date.now()}`
  await page.getByRole('textbox', { name: '草稿名称', exact: true }).fill(draftTitle)
  await page.getByRole('button', { name: '另存为草稿', exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toBeVisible()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), appliedProjectRaw,
    'Saving a named draft changed composer-v2.project')

  await page.reload({ waitUntil: 'networkidle' })
  await expect(page.getByText(draftTitle, { exact: true })).toBeVisible()
  const reopenButtons = page.getByRole('button', { name: '重新打开', exact: true })
  assert.equal(await reopenButtons.count(), 1, 'Expected exactly one named draft in the fresh browser profile')
  await reopenButtons.click()
  await expect(page.getByRole('button', { name: config.harmony_name, exact: true })).toBeVisible()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), appliedProjectRaw,
    'Reopening a draft changed composer-v2.project')

  const reopenedJson = await exportJson('reopened.music.json')
  assert.deepEqual(reopenedJson, appliedScore, 'Reopened draft score differs from the applied score')
  const reopenedScore = await page.evaluate(key => JSON.parse(localStorage.getItem(key)).score, config.project_storage_key)
  await writeFile(join(config.artifacts, 'reopened-score.json'), `${JSON.stringify(reopenedScore, null, 2)}\n`)
  await download(page.getByRole('button', { name: '导出 MIDI', exact: true }), 'harmony-variants.mid')
  await page.getByRole('button', { name: `删除草稿 ${draftTitle}`, exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toHaveCount(0)

  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', draft_title: draftTitle, melody: config.melody_name, harmony: config.harmony_name })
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
    try { await context.tracing.stop({ path: join(config.artifacts, 'trace.zip') }) }
    finally { await context.close() }
  }
}
"""


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> None:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "harmony-variants-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root,
                           env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    dependencies.symlink_to(installed, target_is_directory=True)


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
            raise RuntimeError("Vite exited before startup; see Vite log.")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    raise RuntimeError("Vite did not become ready within 60 seconds.")


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def verify_midi(temporary: Path) -> dict:
    sys.path.insert(0, str(ROOT / "music_backend" / "midi_timeline"))
    from midi_timeline import pair_notes, read_smf

    score = json.loads((temporary / "reopened-score.json").read_text(encoding="utf-8"))
    midi = read_smf((temporary / "harmony-variants.mid").read_bytes())
    names: list[str] = []
    for track in midi.tracks:
        name = next((event.payload.decode("utf-8") for event in track.events
                     if event.kind == "meta" and event.meta_type == 0x03), "")
        names.append(name)
    assert names == [score["title"], *(track["name"] for track in score["tracks"])], (
        f"MIDI track names differ from reopened score: {names!r}")
    notes, findings = pair_notes(midi)
    assert not findings, f"MIDI note pairing reported findings: {findings!r}"

    def normalized(actual):
        return sorted((note.start, note.end, note.pitch, note.velocity, note.channel) for note in actual)

    checks: dict[str, bool] = {"division": midi.division == score["ticks_per_beat"]}
    report_tracks = {}
    for name in (MELODY_NAME, HARMONY_NAME):
        track_index = names.index(name)
        track = score["tracks"][track_index - 1]
        actual = [note for note in notes if note.track == track_index]
        expected = []
        for note in track["notes"]:
            start = round(note["start"] * midi.division)
            end = max(start + 1, round((note["start"] + note["duration"]) * midi.division))
            expected.append((start, end, note["pitch"], note["velocity"], track["channel"]))
        matches = normalized(actual) == sorted(expected)
        checks[f"{name}_notes"] = matches
        report_tracks[name] = {"note_count": len(actual), "channel": track["channel"], "matches_score": matches}
    assert all(checks.values()), f"Independent MIDI verification failed: {checks!r}"
    return {"ok": True, "division": midi.division, "track_names": names, "tracks": report_tracks,
            "pairing_findings": [finding.code for finding in findings]}


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="harmony-variants-smoke-", dir=temp_root))
    browser_runtime = temporary / "rt"
    browser_runtime.mkdir()
    runtime = browser_runtime.resolve()
    profile = temporary / "chromium-profile"
    profile.mkdir()
    environment = {
        **os.environ, "CI": "1", "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime),
        "npm_config_cache": str(temp_root / "npm-cache"), "PIP_CACHE_DIR": str(temp_root / "pip-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"), "PYTHONDONTWRITEBYTECODE": "1",
    }
    original_example = EXAMPLE.read_bytes()
    server = None
    browser = None
    try:
        prepare_dependencies(temporary, environment, temp_root)
        port = free_port()
        url = f"http://127.0.0.1:{port}"
        config = temporary / "config.json"
        config.write_text(json.dumps({
            "frontend": str(FRONTEND), "artifacts": str(temporary), "profile": str(profile), "url": url,
            "chromium": cached_chromium(environment), "example": str(EXAMPLE),
            "project_storage_key": PROJECT_STORAGE_KEY, "draft_storage_key": DRAFT_STORAGE_KEY,
            "melody_name": MELODY_NAME, "harmony_name": HARMONY_NAME,
        }, ensure_ascii=False), encoding="utf-8")
        driver = temporary / "driver.mjs"
        driver.write_text(DRIVER, encoding="utf-8")
        with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen([
                "node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
                "--host", "127.0.0.1", "--port", str(port), "--strictPort",
            ], cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True)
            wait_for_server(url, server)
            browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=browser_runtime,
                                           env=browser_environment,
                                           stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    returncode = browser.wait(timeout=240)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
                    browser = None
        midi_report = verify_midi(temporary)
        assert EXAMPLE.read_bytes() == original_example, "Repository source fixture was modified"
        evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        summary = {"entry": "real persistent Chromium /#/workstation with Vite",
                   "browser": evidence, "independent_midi": midi_report,
                   "source_sha256": hashlib.sha256(original_example).hexdigest()}
        (temporary / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
                                                encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"和声变体烟测失败；日志、截图、trace 与中间文件保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        if browser is not None:
            stop_process(browser)
        if server is not None:
            stop_process(server)
        shutil.rmtree(browser_runtime, ignore_errors=True)
    print("和声变体烟测通过：试听无项目写入，应用/草稿恢复及 MIDI 和声音符独立校验通过。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
