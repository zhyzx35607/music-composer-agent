"""Verify section looping and saved practice ranges in the real workstation UI."""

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
FIXTURE = ROOT / "examples" / "piano_roll" / "short-melody.mid"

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
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const evidence = { console_errors: [], page_errors: [], server_errors: [], wraps: 0, scheduled_audio_sources: 0 }
page.on('console', message => { if (message.type() === 'error') evidence.console_errors.push(message.text()) })
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => { if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() }) })

async function importMidi() {
  const pending = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: '导入 MIDI', exact: true }).click()
  await (await pending).setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: /Morning Sketch - Melody/ }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
  await expect(dialog).toBeHidden()
}

try {
  await page.addInitScript(() => {
    window.__sectionLoopAudioStarts = []
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__sectionLoopAudioStarts.push({ when: Number(arguments_[0] ?? 0), type: this.constructor.name })
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await importMidi()

  const panel = page.getByTestId('bar-loop-panel')
  await expect(panel).toBeVisible()
  const start = page.getByLabel('循环起始小节', { exact: true })
  const end = page.getByLabel('循环结束小节', { exact: true })
  await end.fill('1')
  await start.fill('1')
  await start.fill('2')
  await expect(page.getByRole('alert')).toContainText('无效段落：起始小节')
  await start.fill('1')
  await end.fill('0')
  await expect(page.getByRole('alert')).toContainText('无效段落：结束小节')
  await end.fill('2')
  await expect(page.getByRole('alert')).toHaveCount(0)

  await page.getByTestId('bar-loop-toggle').click()
  await expect(page.getByTestId('bar-loop-toggle')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await expect.poll(async () => {
    const text = await page.getByTestId('bar-loop-wraps').textContent()
    return Number(text?.match(/\d+/)?.[0] ?? 0)
  }, { timeout: 20000, message: 'The active section did not wrap twice in the actual Web Audio scheduler' }).toBeGreaterThanOrEqual(2)
  evidence.wraps = Number((await page.getByTestId('bar-loop-wraps').textContent())?.match(/\d+/)?.[0] ?? 0)
  evidence.scheduled_audio_sources = await page.evaluate(() => window.__sectionLoopAudioStarts.length)
  assert.ok(evidence.scheduled_audio_sources > 0, 'Web Audio did not schedule any notes for the loop')
  await page.getByRole('button', { name: '暂停播放', exact: true }).click()
  await expect(page.getByRole('button', { name: '播放作品', exact: true })).toBeVisible()
  const wrapsWhilePaused = await page.getByTestId('bar-loop-wraps').textContent()
  await page.waitForTimeout(250)
  assert.equal(await page.getByTestId('bar-loop-wraps').textContent(), wrapsWhilePaused, 'Loop kept advancing after pause')

  await page.getByRole('button', { name: '恢复整曲播放', exact: true }).click()
  await expect(page.getByTestId('bar-loop-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '暂停播放', exact: true }).click()

  await end.fill('3')
  await start.fill('2')
  await page.getByTestId('bar-loop-toggle').click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')))
  assert.deepEqual(stored.bar_loop, { start_bar: 2, end_bar: 3, enabled: true }, 'Saved project did not persist the selected practice section')
  await start.fill('3')
  await page.getByTestId('bar-loop-toggle').click()
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(start).toHaveValue('2')
  await expect(end).toHaveValue('3')
  await expect(page.getByTestId('bar-loop-toggle')).toHaveAttribute('aria-pressed', 'true')
  await start.fill('4')
  await expect(page.getByRole('alert')).toContainText('无效段落：起始小节')
  await start.fill('3')
  await expect(page.getByRole('alert')).toHaveCount(0)

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', saved_range: stored.bar_loop, reopened_range: [2, 3], reopened_enabled: true })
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


def run_browser(temporary: Path, environment: dict[str, str]) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(FIXTURE),
        "url": url, "chromium": cached_chromium(environment),
    }), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"],
            cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=FRONTEND, env=environment,
                                           stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    result = browser.wait(timeout=180)
                    if result:
                        raise subprocess.CalledProcessError(result, browser.args)
                finally:
                    if browser.poll() is None:
                        os.killpg(browser.pid, signal.SIGTERM)
                        browser.wait(timeout=5)
        finally:
            if server.poll() is None:
                os.killpg(server.pid, signal.SIGTERM)
                server.wait(timeout=5)


def main() -> None:
    if not (FRONTEND / "node_modules" / "@playwright" / "test" / "package.json").is_file():
        raise RuntimeError("Frontend dependencies are missing; run npm ci in frontend first.")
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temporary = Path(tempfile.mkdtemp(prefix="section-loop-smoke-", dir=temp_root))
    runtime = Path(tempfile.mkdtemp(prefix="section-loop-runtime-", dir="/tmp"))
    environment = {**os.environ, "CI": "1", "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime),
                   "PYTHONDONTWRITEBYTECODE": "1"}
    try:
        run_browser(temporary, environment)
        evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"小节循环烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        shutil.rmtree(runtime, ignore_errors=True)
    print(f"小节循环真实界面烟测通过：循环回到起点 {evidence['wraps']} 次，暂停与退出循环成功；保存并重开恢复第 2–3 小节和启用状态；无效段落中文提示、Web Audio、无 console/page/5xx 错误。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
