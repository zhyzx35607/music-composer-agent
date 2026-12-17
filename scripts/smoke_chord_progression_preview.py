"""Verify chord-progression audition is isolated until explicitly applied."""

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
MELODY_NAME = "旋律一 · 雨滴"
ACCOMPANIMENT_NAME = "钢琴和弦伴奏"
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
  ignoreDefaultArgs: ['--mute-audio'], args: ['--autoplay-policy=no-user-gesture-required'],
})
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = context.pages()[0] ?? await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], downloads: [] }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() })
})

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
    window.__chordPreviewAudio = { peak: 0, starts: 0, contextStates: [] }
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__chordPreviewAudio.starts++
      return Reflect.apply(originalStart, this, arguments_)
    }
    const originalCompressor = AudioContext.prototype.createDynamicsCompressor
    AudioContext.prototype.createDynamicsCompressor = function (...arguments_) {
      const context = this
      window.__chordPreviewAudio.context = context
      context.addEventListener('statechange', () => window.__chordPreviewAudio.contextStates.push(context.state))
      const bus = Reflect.apply(originalCompressor, this, arguments_)
      const connect = bus.connect.bind(bus)
      bus.connect = (destination, ...rest) => {
        if (destination === context.destination) {
          const result = connect(destination, ...rest)
          const analyser = context.createAnalyser()
          analyser.fftSize = 2048
          window.__chordPreviewAudio.analyser = analyser
          const sink = context.createGain()
          sink.gain.value = 0
          connect(analyser)
          analyser.connect(sink).connect(destination)
          const samples = new Float32Array(analyser.fftSize)
          const timer = setInterval(() => {
            analyser.getFloatTimeDomainData(samples)
            for (const sample of samples) window.__chordPreviewAudio.peak = Math.max(window.__chordPreviewAudio.peak, Math.abs(sample))
            if (context.state === 'closed') clearInterval(timer)
          }, 20)
          return result
        }
        return connect(destination, ...rest)
      }
      return bus
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'domcontentloaded' })
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(config.example)
  await expect(page.getByRole('button', { name: config.melody_name, exact: true })).toBeVisible()

  const sectionsPanel = page.getByRole('region', { name: '歌曲段落标记' })
  await expect(sectionsPanel).toBeVisible()
  await sectionsPanel.getByLabel('段落名称').fill('副歌')
  await sectionsPanel.getByLabel('起始小节').fill('2')
  await sectionsPanel.getByLabel('结束小节').fill('4')
  await sectionsPanel.getByRole('button', { name: '添加段落', exact: true }).click()
  const sectionMarker = sectionsPanel.getByTestId('section-marker')
  await expect(sectionMarker).toContainText('副歌')
  await expect(sectionMarker).toContainText('第 2–4 小节')
  const selectSection = sectionMarker.getByRole('button', { name: '跳转到副歌', exact: true })
  await selectSection.click()
  await expect(selectSection).toHaveAttribute('aria-pressed', 'true')

  const suggestionsPanel = page.getByRole('region', { name: '和弦建议' })
  await expect(suggestionsPanel.getByLabel('建议起始小节')).toHaveValue('2')
  await expect(suggestionsPanel.getByLabel('建议结束小节')).toHaveValue('4')
  await page.getByRole('button', { name: '保存作品', exact: true }).click()

  const savedBaseline = await page.evaluate(key => localStorage.getItem(key), config.project_storage_key)
  assert.ok(savedBaseline, 'Saving the imported project did not write composer-v2.project')
  const exportedBeforePreview = await exportJson('before-preview.music.json')
  const originalScore = exportedBeforePreview
  const originalMelody = originalScore.tracks.find(track => track.name === config.melody_name)
  assert.ok(originalMelody?.notes.length, 'Imported melody track has no notes')
  assert.equal(originalScore.total_beats, 16, 'Example fixture is expected to contain four bars')

  await suggestionsPanel.getByLabel('建议旋律轨道').selectOption('0')
  await suggestionsPanel.getByRole('button', { name: '生成和弦建议', exact: true }).click()
  const suggestions = suggestionsPanel.getByLabel(/^和弦方案/)
  await expect(suggestions).toHaveCount(4)
  await suggestionsPanel.getByLabel('和弦方案 2').check()

  const auditionPanel = page.getByRole('region', { name: '和弦进行试听' })
  await expect(auditionPanel).toBeVisible()
  const audioStartsBefore = await page.evaluate(() => window.__chordPreviewAudio.starts)
  await auditionPanel.getByRole('button', { name: '试听建议', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__chordPreviewAudio.starts)).toBeGreaterThan(audioStartsBefore)
  await expect.poll(() => page.evaluate(() => window.__chordPreviewAudio.peak)).toBeGreaterThan(0.00001)
  await expect.poll(() => page.evaluate(() => window.__chordPreviewAudio.context?.state)).toBe('running')
  evidence.audio_starts = await page.evaluate(() => window.__chordPreviewAudio.starts) - audioStartsBefore
  await auditionPanel.getByRole('button', { name: '结束试听', exact: true }).click()
  await expect(auditionPanel.getByRole('button', { name: '试听建议', exact: true })).toBeVisible()

  const exportedAfterPreview = await exportJson('after-preview.music.json')
  assert.deepEqual(exportedAfterPreview, exportedBeforePreview, 'Preview changed the exported JSON')
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), savedBaseline,
    'Generating or previewing a chord suggestion changed the saved project')

  await auditionPanel.getByRole('button', { name: '放弃建议', exact: true }).click()
  await expect(auditionPanel.getByRole('button', { name: '放弃建议', exact: true })).toHaveCount(0)
  const exportedAfterDiscard = await exportJson('after-discard.music.json')
  assert.deepEqual(exportedAfterDiscard, exportedBeforePreview, 'Discarding a suggestion changed the exported JSON')
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), savedBaseline,
    'Discarding a chord suggestion changed the saved project')

  await suggestionsPanel.getByRole('button', { name: '生成和弦建议', exact: true }).click()
  const regeneratedSuggestions = suggestionsPanel.getByLabel(/^和弦方案/)
  await expect(regeneratedSuggestions).toHaveCount(4)
  await suggestionsPanel.getByLabel('和弦方案 2').check()
  await expect(auditionPanel.getByRole('button', { name: '应用为伴奏轨', exact: true })).toBeEnabled()

  await auditionPanel.getByRole('button', { name: '应用为伴奏轨', exact: true }).click()
  await expect(page.getByRole('button', { name: config.accompaniment_name, exact: true })).toBeVisible()
  assert.equal(await page.evaluate(key => localStorage.getItem(key), config.project_storage_key), savedBaseline,
    'Applying an accompaniment unexpectedly saved the project')
  const appliedScore = await exportJson('after-apply.music.json')
  const appliedAccompaniment = appliedScore.tracks.find(track => track.name === config.accompaniment_name)
  assert.ok(appliedAccompaniment?.notes.length, 'Applied accompaniment track has no notes')
  assert.notEqual(appliedAccompaniment.channel, originalMelody.channel, 'Accompaniment and melody share a MIDI channel')
  assert.deepEqual(appliedScore.tracks.filter(track => track.name !== config.accompaniment_name), originalScore.tracks,
    'Applying a suggestion changed an existing track')
  assert.deepEqual([...new Set(appliedAccompaniment.notes.map(note => note.start))].sort((a, b) => a - b), [4, 8, 12],
    'Applied accompaniment does not cover the selected bars 2–4')
  assert.ok(appliedAccompaniment.notes.every(note => note.start >= 4 && note.start + note.duration <= 16),
    'Applied accompaniment has notes outside selected bars 2–4')

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, {
    result: 'passed', melody: config.melody_name, accompaniment: config.accompaniment_name,
    suggestion_count: await suggestions.count(), selected_suggestion: 2,
    applied_note_starts: [...new Set(appliedAccompaniment.notes.map(note => note.start))].sort((a, b) => a - b),
  })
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


VITE_SERVER = r"""
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
const server = await createServer({
  root: config.frontend,
  configFile: join(config.frontend, 'vite.config.ts'),
  cacheDir: config.vite_cache,
  server: { host: '127.0.0.1', port: config.port, strictPort: true },
})

await server.listen()
console.log(`Vite smoke server listening on ${config.url}`)
process.once('SIGTERM', () => { void server.close().finally(() => process.exit(0)) })
"""


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> bool:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return False
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "chord-preview-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root,
                           env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    dependencies.symlink_to(installed, target_is_directory=True)
    return True


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True))
    return str(candidates[0]) if candidates else shutil.which("chromium")


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_server(url: str, process: subprocess.Popen[bytes]) -> None:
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


def stop_process(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="chord-progression-preview-smoke-", dir=temp_root))
    browser_runtime = temporary / "browser-runtime"
    browser_runtime.mkdir()
    profile = temporary / "chromium-profile"
    profile.mkdir()
    runtime = browser_runtime.resolve()
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(runtime),
        "TMP": str(runtime),
        "TEMP": str(runtime),
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
        "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    original_example = EXAMPLE.read_bytes()
    fixture = temporary / "after-rain.music.json"
    fixture.write_bytes(original_example)
    server = None
    browser = None
    dependencies_linked = False
    try:
        chromium = cached_chromium(environment)
        if chromium is None:
            raise RuntimeError("No cached Chromium found; install it with Playwright before running this smoke test.")
        dependencies_linked = prepare_dependencies(temporary, environment, temp_root)
        port = free_port()
        url = f"http://127.0.0.1:{port}"
        config = temporary / "config.json"
        config.write_text(json.dumps({
            "frontend": str(FRONTEND), "artifacts": str(temporary), "profile": str(profile), "url": url,
            "chromium": chromium, "example": str(fixture), "project_storage_key": PROJECT_STORAGE_KEY,
            "melody_name": MELODY_NAME, "accompaniment_name": ACCOMPANIMENT_NAME,
            "port": port, "vite_cache": str(temporary / "vite-cache"),
        }, ensure_ascii=False), encoding="utf-8")
        driver = temporary / "driver.mjs"
        driver.write_text(DRIVER, encoding="utf-8")
        vite_server = temporary / "vite-server.mjs"
        vite_server.write_text(VITE_SERVER, encoding="utf-8")
        with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen(["node", str(vite_server), str(config)], cwd=browser_runtime,
                                      env=environment, stdout=vite_log, stderr=subprocess.STDOUT,
                                      start_new_session=True)
            wait_for_server(url, server)
            browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=browser_runtime,
                                           env=browser_environment, stdout=browser_log,
                                           stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    returncode = browser.wait(timeout=240)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
                    browser = None
        assert EXAMPLE.read_bytes() == original_example, "Repository source fixture was modified"
        evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        summary = {
            "entry": "real persistent Chromium /#/workstation with Vite",
            "browser": evidence,
            "source_sha256": hashlib.sha256(original_example).hexdigest(),
        }
        (temporary / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n",
                                                encoding="utf-8")
        print(f"和弦进行试听烟测通过；报告与导出文件保留在：{temporary}")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"和弦进行试听烟测失败；日志、截图、trace 与中间文件保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        if browser is not None:
            stop_process(browser)
        if server is not None:
            stop_process(server)
        shutil.rmtree(browser_runtime, ignore_errors=True)
        shutil.rmtree(profile, ignore_errors=True)
        if dependencies_linked:
            dependencies = FRONTEND / "node_modules"
            if dependencies.is_symlink():
                dependencies.unlink()


if __name__ == "__main__":
    main()
