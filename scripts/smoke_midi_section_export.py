"""Exercise measure-range MIDI export through the workstation UI."""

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
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import (  # noqa: E402
    Event,
    MidiFile,
    Track,
    pair_notes,
    read_smf,
    write_smf,
)

DIVISION = 480
BAR_TICKS = 1440
TEMPO = (625_000).to_bytes(3, "big")
TIME_SIGNATURE = bytes((6, 3, 24, 8))

BROWSER_DRIVER = r"""
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
const executablePath = existsSync(chromium.executablePath()) ? chromium.executablePath() : config.chromium
assert.ok(executablePath && existsSync(executablePath), '未找到缓存的 Chromium；请先准备 Playwright 浏览器缓存')
const browser = await chromium.launch({ executablePath, headless: true })
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
const page = await context.newPage()
page.setDefaultTimeout(20000)
const evidence = {
  console_errors: [], page_errors: [], server_errors: [], screenshots: [], downloads: [],
  imported: false, selected_tracks: [], measure_range: null, exported_before_editor: false,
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

async function downloadMidi(name, action) {
  const pending = page.waitForEvent('download')
  await action()
  const file = await pending
  assert.ok(file.suggestedFilename().toLowerCase().endsWith('.mid'), `${name}：下载文件不是 MIDI 文件`)
  const destination = join(config.artifacts, name)
  assert.notEqual(resolve(destination), resolve(config.fixture), `${name}：下载文件会覆盖源 MIDI`)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null, `${name}：浏览器报告下载失败`)
  evidence.downloads.push({ artifact: name, filename: file.suggestedFilename() })
  return destination
}

try {
  await page.addInitScript(() => localStorage.clear())
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  const lead = dialog.getByTestId('selected-track-midi-track-1')
  const bass = dialog.getByTestId('selected-track-midi-track-2')
  await expect(lead).toBeChecked()
  await expect(bass).toBeChecked()
  await bass.uncheck()
  await expect(lead).toBeChecked()
  await expect(bass).not.toBeChecked()

  const start = dialog.getByTestId('midi-section-start')
  const end = dialog.getByTestId('midi-section-end')
  await start.fill('2')
  await end.fill('3')
  await expect(start).toHaveValue('2')
  await expect(end).toHaveValue('3')
  await expect(dialog.getByTestId('midi-section-preview'))
    .toHaveText('片段预览：第 2–3 小节（首尾均包含，共 2 小节）')
  const exportButton = dialog.getByTestId('midi-section-download')
  await expect(exportButton).toBeEnabled()
  evidence.selected_tracks = ['Lead']
  evidence.measure_range = [2, 3]
  await downloadMidi('selected-lead-bars-2-3.mid', () => exportButton.click())
  await expect(dialog.getByTestId('selected-track-midi-notice'))
    .toContainText('已下载第 2–3 小节片段，保留 1 个所选声部')
  evidence.exported_before_editor = true

  await page.screenshot({ path: join(config.artifacts, 'selected-section-before-editor.png'), fullPage: true })
  evidence.screenshots.push('selected-section-before-editor.png')
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
  evidence.imported = true

  assert.deepEqual(evidence.console_errors, [], '浏览器控制台出现错误')
  assert.deepEqual(evidence.page_errors, [], '浏览器出现未捕获异常')
  assert.deepEqual(evidence.server_errors, [], '出现 HTTP 5xx 响应')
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

VITE_SERVER = r"""
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: react } = await import(pathToFileURL(require.resolve('@vitejs/plugin-react')).href)
const server = await createServer({
  root: config.frontend,
  configFile: false,
  base: './',
  plugins: [react()],
  resolve: { alias: { '@': join(config.frontend, 'src') } },
  cacheDir: config.viteCache,
  server: {
    host: '127.0.0.1', port: config.port, strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
      '/outputs': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
})
await server.listen()
console.log(`Vite 烟测服务已启动：${config.url}`)
process.once('SIGTERM', () => { void server.close().finally(() => process.exit(0)) })
"""


def _named_track(name: str, channel: int, program: int, notes: list[tuple[int, int, int, int]]) -> Track:
    events = [
        Event(0, "meta", meta_type=0x03, payload=name.encode()),
        Event(0, "midi", status=0xC0 | channel, data=bytes((program,))),
    ]
    for pitch, start, end, velocity in notes:
        events.extend((
            Event(start, "midi", status=0x90 | channel, data=bytes((pitch, velocity))),
            Event(end, "midi", status=0x80 | channel, data=bytes((pitch, 0))),
        ))
    ordered = sorted(events, key=lambda event: event.tick)
    return Track([
        Event(event.tick, event.kind, event.status, event.data, event.meta_type, event.payload, order)
        for order, event in enumerate(ordered)
    ])


def _fixture() -> MidiFile:
    conductor = Track([
        Event(0, "meta", meta_type=0x51, payload=TEMPO, order=0),
        Event(0, "meta", meta_type=0x58, payload=TIME_SIGNATURE, order=1),
    ])
    lead = _named_track("Lead", 0, 10, [
        (60, 1320, 1560, 91),
        (62, 1740, 1980, 82),
        (64, 4140, 4440, 78),
        (65, 4500, 4740, 70),
    ])
    bass = _named_track("Bass", 1, 32, [
        (36, 1500, 1860, 74),
        (43, 3120, 3360, 89),
    ])
    return MidiFile(1, DIVISION, [conductor, lead, bass])


def _track_name(track: Track) -> str | None:
    return next((event.payload.decode() for event in track.events
                 if event.kind == "meta" and event.meta_type == 0x03), None)


def _assert_export(path: Path) -> dict[str, object]:
    midi = read_smf(path.read_bytes())
    assert (midi.format, midi.division, len(midi.tracks)) == (1, DIVISION, 2), "输出格式或轨道数不正确"
    assert [_track_name(track) for track in midi.tracks] == [None, "Lead"], "未只保留指挥轨和所选 Lead 轨道"

    for meta_type, payload in ((0x51, TEMPO), (0x58, TIME_SIGNATURE)):
        events = [(event.tick, event.payload) for event in midi.tracks[0].events
                  if event.kind == "meta" and event.meta_type == meta_type]
        assert events == [(0, payload)], "速度或拍号未正确保留"

    notes, findings = pair_notes(midi)
    assert not findings, f"输出音符配对异常：{findings}"
    actual = [
        (note.track, note.channel, note.pitch, note.velocity, note.start, note.end)
        for note in notes
    ]
    expected = [
        (1, 0, 60, 91, 0, 120),
        (1, 0, 62, 82, 300, 540),
        (1, 0, 64, 78, 2700, 2880),
    ]
    assert actual == expected, f"重定位后的音符边界不正确：{actual}"
    assert all(note.pitch != 65 for note in notes), "小节范围之外的音符仍出现在导出文件中"
    return {
        "file": path.name,
        "track_names": [_track_name(track) for track in midi.tracks],
        "retained_conductor_events": True,
        "selected_track_notes": actual,
        "clipped_note_boundaries_verified": True,
    }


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
            raise RuntimeError("Vite exited before startup; see vite.log")
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except (OSError, urllib.error.URLError):
            time.sleep(0.2)
    raise RuntimeError("Vite did not become ready within 60 seconds; see vite.log")


def stop_process(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path) -> None:
    dependencies = FRONTEND / "node_modules"
    if not (dependencies / "@playwright" / "test" / "package.json").is_file():
        raise RuntimeError("缺少前端依赖；请先运行 npm ci --prefix frontend")
    if not (dependencies / "vite" / "package.json").is_file():
        raise RuntimeError("缺少 Vite；请先运行 npm ci --prefix frontend")
    chromium = cached_chromium(environment)
    if not chromium or not Path(chromium).is_file():
        raise RuntimeError("未找到缓存的 Chromium；请先准备 Playwright 浏览器缓存")

    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    server_driver = temporary / "vite-server.mjs"
    server_driver.write_text(VITE_SERVER, encoding="utf-8")
    port = free_port()
    url = f"http://127.0.0.1:{port}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture),
        "url": url, "chromium": chromium, "port": port, "viteCache": str(temporary / "vite-cache"),
    }), encoding="utf-8")

    vite_log_path = temporary / "vite.log"
    browser_log_path = temporary / "browser.log"
    runtime = temporary / "runtime"
    runtime.mkdir(exist_ok=True)
    server_environment = {**environment, "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime)}
    browser_environment = {**server_environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
    try:
        with vite_log_path.open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen(
                ["node", str(server_driver), str(config)], cwd=temporary, env=server_environment,
                stdout=vite_log, stderr=subprocess.STDOUT, start_new_session=True,
            )
            try:
                wait_for_server(url, server)
                with browser_log_path.open("w", encoding="utf-8") as browser_log:
                    browser = subprocess.Popen(
                        ["node", str(driver), str(config)], cwd=temporary, env=browser_environment,
                        stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True,
                    )
                    try:
                        code = browser.wait(timeout=240)
                        if code:
                            raise subprocess.CalledProcessError(code, browser.args)
                    finally:
                        stop_process(browser)
            finally:
                stop_process(server)
    finally:
        replacements = sorted((
            (str(temporary), "<artifacts>"), (str(FRONTEND), "<frontend>"),
            (str(fixture), "<fixture>"), (str(ROOT), "<repo>"), (url, "<workstation>"),
        ), key=lambda pair: len(pair[0]), reverse=True)
        for log_path in (vite_log_path, browser_log_path):
            if log_path.exists():
                content = log_path.read_text(encoding="utf-8", errors="replace")
                for original, replacement in replacements:
                    content = content.replace(original, replacement)
                log_path.write_text(content, encoding="utf-8")


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="midi-section-export-", dir=temp_root))
    fixture = temporary / "source.mid"
    output = temporary / "selected-lead-bars-2-3.mid"
    fixture.write_bytes(write_smf(_fixture()))
    source_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
    environment = {
        **os.environ,
        "CI": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
    }

    try:
        run_browser(temporary, environment, fixture)
        checks = _assert_export(output)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == source_hash, "上传源 MIDI 被意外修改"
        browser_evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        assert browser_evidence.get("result") == "passed", "Browser evidence does not report a passing run"
        assert browser_evidence.get("selected_tracks") == ["Lead"]
        assert browser_evidence.get("measure_range") == [2, 3]
        assert browser_evidence.get("exported_before_editor") is True
        summary = {
            "result": "passed",
            "entry": "real Chromium /#/workstation import dialog",
            "source_sha256": source_hash,
            "source_unchanged": True,
            "selected_tracks": browser_evidence["selected_tracks"],
            "measure_range": browser_evidence["measure_range"],
            "exported_before_editor": browser_evidence["exported_before_editor"],
            "ui": browser_evidence,
            "independent_midi_checks": checks,
        }
        (temporary / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"MIDI 小节导出烟测失败；日志、截图与 MIDI 产物保留在：{temporary}", file=sys.stderr)
        raise

    print("MIDI 小节导出烟测通过：真实 Chromium 导入 Lead 单轨并导出第 2–3 小节。")
    print("标准库 MIDI 解析器确认轨道选择、音符裁切边界、速度和拍号。")
    print(f"烟测证据目录：{temporary}")


if __name__ == "__main__":
    main()
