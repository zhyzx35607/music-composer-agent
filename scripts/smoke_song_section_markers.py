"""Exercise song-section marker creation, persistence, editing, and export in Chromium."""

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
const evidence = { console_errors: [], page_errors: [], server_errors: [], downloads: [] }
page.on('console', message => {
  if (message.type() === 'error') evidence.console_errors.push(message.text())
})
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() })
})

async function download(button, filename) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  const destination = join(config.artifacts, filename)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push(filename)
  return destination
}

try {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('song-section-markers-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('song-section-markers-smoke-initialized', 'true')
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  const panel = page.getByRole('region', { name: '歌曲段落标记' })
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('heading', { name: '歌曲段落标记', exact: true })).toBeVisible()
  await panel.getByLabel('段落名称').fill('副歌')
  await panel.getByLabel('起始小节').fill('3')
  await panel.getByLabel('结束小节').fill('4')
  await panel.getByRole('button', { name: '添加段落', exact: true }).click()

  const marker = panel.getByTestId('section-marker')
  await expect(marker).toContainText('副歌')
  await expect(marker).toContainText('第 3–4 小节')
  const jumpButton = marker.getByRole('button', { name: '跳转到副歌', exact: true })
  await jumpButton.click()
  await expect(jumpButton).toHaveAttribute('aria-current', 'location')
  await marker.getByRole('button', { name: '重命名副歌', exact: true }).click()
  await marker.getByLabel('编辑段落名称：副歌').fill('最终副歌')
  await marker.getByLabel('编辑起始小节：副歌').fill('5')
  await marker.getByLabel('编辑结束小节：副歌').fill('6')
  await marker.getByRole('button', { name: '保存副歌修改', exact: true }).click()
  await expect(marker).toContainText('最终副歌')
  await expect(marker).toContainText('第 5–6 小节')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  await expect(page.getByText('作品已保存到此浏览器', { exact: true })).toBeVisible()
  await marker.getByRole('button', { name: '删除最终副歌', exact: true }).click()
  await expect(panel.getByText('还没有段落标记', { exact: true })).toBeVisible()

  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  const restoredMarker = panel.getByTestId('section-marker')
  await expect(restoredMarker).toContainText('最终副歌')
  await expect(restoredMarker).toContainText('第 5–6 小节')

  const exportedFile = await download(panel.getByRole('button', { name: '导出段落清单', exact: true }), 'song-sections.tsv')
  const exportedSections = await readFile(exportedFile, 'utf8')
  assert.ok(exportedSections.includes('最终副歌\t16\t24\t5.1\t7.1'),
    'The export should preserve exact beat offsets and one-based measure.beat positions')
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', marker: '最终副歌', start: { bar: 5, beat: 16, position: '5.1' }, end: { bar: 6, beat: 24, position: '7.1' } })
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


def prepare_dependencies(environment: dict[str, str], temp_root: Path, temporary: Path) -> None:
    dependencies = FRONTEND / "node_modules"
    if (dependencies / "@playwright" / "test" / "package.json").is_file() and (dependencies / "vite" / "bin" / "vite.js").is_file():
        return
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "song-section-marker-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        shutil.copyfile(FRONTEND / "package.json", dependency_root / "package.json")
        shutil.copyfile(FRONTEND / "package-lock.json", dependency_root / "package-lock.json")
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root, env=environment,
                           stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    dependencies.symlink_to(installed, target_is_directory=True)


def cached_chromium(environment: dict[str, str]) -> str | None:
    browser_root = Path(environment.get("PLAYWRIGHT_BROWSERS_PATH", str(Path.home() / ".cache" / "ms-playwright")))
    candidates = sorted(browser_root.glob("chromium-*/chrome-*/chrome"), reverse=True)
    candidates.extend(sorted(browser_root.glob("chromium_headless_shell-*/chrome-linux/headless_shell"), reverse=True))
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


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def run_browser(temporary: Path, environment: dict[str, str]) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({"frontend": str(FRONTEND), "artifacts": str(temporary), "url": url,
                                 "chromium": cached_chromium(environment)}), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
                                    "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"],
                                   cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT,
                                   start_new_session=True)
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=temporary, env=browser_environment,
                                           stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    returncode = browser.wait(timeout=180)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="ssm-", dir=temp_root))
    environment = {**os.environ, "CI": "1", "TMPDIR": str(temporary), "TMP": str(temporary), "TEMP": str(temporary),
                   "npm_config_cache": str(temp_root / "npm-cache"), "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
                   "PYTHONDONTWRITEBYTECODE": "1"}
    try:
        prepare_dependencies(environment, temp_root, temporary)
        run_browser(temporary, environment)
        evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        (temporary / "summary.json").write_text(json.dumps({"entry": "real Chromium /#/workstation", "browser": evidence},
                                                           ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"段落标记烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    print("段落标记烟测通过：添加、重命名、保存、删除、重开恢复及小节/拍位导出均通过。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
