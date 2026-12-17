"""Verify live section-loop playback and whole-song recovery in Chromium."""

from __future__ import annotations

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
FIXTURE = ROOT / "examples" / "track_mix" / "after-rain.music.json"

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
const context = await chromium.launchPersistentContext(config.profile, {
  executablePath,
  headless: true,
  viewport: { width: 1440, height: 1000 },
})
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = context.pages()[0] ?? await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], wraps: 0, scheduled_audio_sources: 0 }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => { if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() }) })

async function exportScore() {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  return JSON.parse(await readFile(await download.path(), 'utf8'))
}

try {
  await page.addInitScript(() => {
    localStorage.clear()
    window.__sectionLoopAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__sectionLoopAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(config.fixture)

  await expect(page.getByRole('region', { name: '歌曲段落标记', exact: true }).getByLabel('段落名称', { exact: true })).toHaveValue('主歌')
  await page.getByRole('region', { name: '歌曲段落标记', exact: true }).getByRole('button', { name: '添加段落', exact: true }).click()
  const sectionLoopButton = page.getByRole('button', { name: '循环试听主歌', exact: true })
  await expect(sectionLoopButton).toBeVisible()

  const loopPanel = page.getByRole('region', { name: '小节循环试听', exact: true })
  const startBar = loopPanel.getByLabel('循环起始小节', { exact: true })
  const endBar = loopPanel.getByLabel('循环结束小节', { exact: true })
  await expect(page.getByRole('spinbutton', { name: '作品速度 BPM', exact: true })).toHaveValue('92')
  await expect(loopPanel.getByTestId('bar-loop-ruler')).toHaveAttribute('aria-label', '小节循环时间线，共 4 小节')
  const originalScore = await exportScore()

  const loopToggle = loopPanel.getByTestId('bar-loop-toggle')
  await sectionLoopButton.click()
  await expect(loopToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(loopPanel.getByText('循环播放中：第 1 至第 2 小节（共 2 小节）', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__sectionLoopAudioStarts)).toBeGreaterThan(0)
  await expect.poll(async () => {
    const text = await page.getByTestId('bar-loop-wraps').textContent()
    return Number(text?.match(/\d+/)?.[0] ?? 0)
  }, { timeout: 15000, message: 'The active section did not wrap in the Web Audio scheduler' }).toBeGreaterThan(0)

  const startsBeforeRangeChange = await page.evaluate(() => window.__sectionLoopAudioStarts)
  await startBar.fill('2')
  await endBar.fill('3')
  await expect(loopPanel.getByText('循环播放中：第 2 至第 3 小节（共 2 小节）', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__sectionLoopAudioStarts)).toBeGreaterThan(startsBeforeRangeChange)
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  evidence.scheduled_audio_sources = await page.evaluate(() => window.__sectionLoopAudioStarts)

  await loopPanel.getByTestId('bar-loop-reset').click()
  await expect(loopToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(loopPanel.getByText('循环已关闭：第 2 至第 3 小节（共 2 小节）', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => Number(document.querySelector('[aria-label="播放进度"]')?.value)),
    { timeout: 12000, message: 'Whole-song playback did not advance after disabling the loop' }).toBeGreaterThan(8)

  const unchangedScore = await exportScore()
  assert.deepEqual(unchangedScore, originalScore, 'Loop audition and range changes must not alter the score')
  evidence.wraps = Number((await page.getByTestId('bar-loop-wraps').textContent())?.match(/\d+/)?.[0] ?? 0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', range_after_edit: [2, 3], whole_song_resumed: true, score_unchanged: true })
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
      await context.close()
    }
  }
}
"""


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-*/headless_shell"), reverse=True))
    return str(candidates[0]) if candidates else shutil.which("chromium")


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


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    try:
        os.killpg(process.pid, signal.SIGTERM)
        process.wait(timeout=5)
    except ProcessLookupError:
        return
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    profile = temporary.parent / "p"
    shutil.rmtree(profile, ignore_errors=True)
    profile.mkdir()
    browser_environment = {**environment, "TMPDIR": str(profile), "TMP": str(profile), "TEMP": str(profile)}
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture),
        "url": url, "chromium": cached_chromium(environment), "profile": str(profile),
    }), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1",
             "--port", url.rsplit(":", 1)[1], "--strictPort"],
            cwd=FRONTEND, env=browser_environment, stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)], cwd=temporary, env=browser_environment,
                    stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True,
                )
                try:
                    returncode = browser.wait(timeout=180)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)
            shutil.rmtree(profile, ignore_errors=True)


def main() -> None:
    if not (FRONTEND / "node_modules" / "@playwright" / "test" / "package.json").is_file():
        raise RuntimeError("Frontend dependencies are missing; run npm ci in frontend first.")
    if not (FRONTEND / "node_modules" / "vite" / "bin" / "vite.js").is_file():
        raise RuntimeError("Vite is missing from frontend dependencies; run npm ci in frontend first.")
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="section-loop-playback-smoke-", dir=temp_root))
    fixture = temporary / FIXTURE.name
    shutil.copy2(FIXTURE, fixture)
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(temporary),
        "TMP": str(temporary),
        "TEMP": str(temporary),
        "NODE_COMPILE_CACHE": str(temporary / "node-compile-cache"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    try:
        run_browser(temporary, environment, fixture)
        evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"小节循环播放烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    print("小节循环播放真实界面烟测通过：循环试听、播放中修改范围、恢复整曲播放成功；乐谱数据未改变。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
