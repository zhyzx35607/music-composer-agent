"""Smoke-test section MIDI export through the real workstation UI."""

from __future__ import annotations

import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "scripts"))

import smoke_section_export as section_export
from music_backend.midi_timeline.midi_timeline import read_smf


FRONTEND = section_export.FRONTEND
EXAMPLE = section_export.EXAMPLE
SECTION_NAME = section_export.SECTION_NAME
SECTION_START = section_export.SECTION_START
SECTION_END = section_export.SECTION_END
BROWSER_CACHE = Path(os.environ.get("PLAYWRIGHT_BROWSERS_PATH", Path.home() / ".cache" / "ms-playwright"))


BROWSER_DRIVER = r"""
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const config = JSON.parse(await readFile(process.argv[2], 'utf8'))
const require = createRequire(join(config.frontend, 'package.json'))
const { chromium, expect } = require('@playwright/test')
assert.ok(existsSync(config.chromium), 'Cached Chromium executable is missing')
const browser = await chromium.launch({ executablePath: config.chromium, headless: true })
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

async function exportScore(filename) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click()
  const file = await pending
  const destination = join(config.artifacts, filename)
  await file.saveAs(destination)
  return JSON.parse(await readFile(destination, 'utf8'))
}

try {
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '打开作品', exact: true }).click()
  await page.locator('input[aria-label="打开乐谱或版本记录"]').setInputFiles(config.fixture)
  const section = page.getByRole('region', { name: '歌曲段落标记' }).getByTestId('section-marker')
  await expect(section).toBeVisible()
  await expect(section).toContainText(config.section_name)

  const before = await exportScore('before-export.music.json')
  assert.deepEqual(before.section_markers, [{
    id: 'smoke-section', name: config.section_name,
    startBeat: config.section_start, endBeat: config.section_end,
  }])
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: `导出 ${config.section_name} MIDI`, exact: true }).click()
  const file = await pending
  assert.equal(file.suggestedFilename(), config.expected_filename)
  await file.saveAs(join(config.artifacts, 'excerpt.mid'))
  assert.equal(await file.failure(), null)
  evidence.downloads.push(file.suggestedFilename())

  const after = await exportScore('after-export.music.json')
  assert.deepEqual(after, before, 'Section MIDI export modified the loaded score')
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, { result: 'passed', section: config.section_name,
    beats: [config.section_start, config.section_end], filename: config.expected_filename })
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


def verify_excerpt(artifacts: Path, score: dict) -> dict:
    excerpt = read_smf((artifacts / "excerpt.mid").read_bytes())
    division = score["ticks_per_beat"]
    track_names = [track["name"] for track in score["tracks"]]
    excerpt_name = f"{score['title']} - {SECTION_NAME}"
    assert (excerpt.format, excerpt.division, len(excerpt.tracks)) == (1, division, len(track_names) + 1)
    assert [section_export.track_name(track) for track in excerpt.tracks] == [excerpt_name, *track_names]

    meta_events = excerpt.tracks[0].events
    tempos = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x51]
    meters = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x58]
    endings = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x2F]
    assert len(tempos) == 1 and int.from_bytes(tempos[0].payload, "big") == round(60_000_000 / score["tempo_bpm"])
    numerator, denominator = (int(part) for part in score["time_signature"].split("/"))
    expected_meter = bytes((numerator, denominator.bit_length() - 1))
    assert len(meters) == 1 and meters[0].payload[:2] == expected_meter

    excerpt_ticks = round((SECTION_END - SECTION_START) * division)
    full_song_ticks = round(score["total_beats"] * division)
    assert SECTION_END - SECTION_START < score["total_beats"]
    assert excerpt_ticks < full_song_ticks
    assert len(endings) == 1 and endings[0].tick == excerpt_ticks

    actual_notes = section_export.notes_by_track(excerpt)[1:]
    expected_notes = section_export.expected_excerpt_notes(score, division)
    assert actual_notes == expected_notes, "Excerpt notes differ in channel, pitch, velocity, or clipped beat range"
    full_song_note_count = sum(len(track["notes"]) for track in score["tracks"])
    excerpt_note_count = sum(len(notes) for notes in actual_notes)
    assert 0 < excerpt_note_count < full_song_note_count

    for index, track in enumerate(excerpt.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        assert programs == [score["tracks"][index]["program"]], (
            f"Program changed on excerpt track {track_names[index]}"
        )
        track_endings = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(track_endings) == 1 and track_endings[0].tick == excerpt_ticks

    return {
        "format": excerpt.format,
        "division": excerpt.division,
        "ticks": excerpt_ticks,
        "full_song_ticks": full_song_ticks,
        "tracks": track_names,
        "notes_per_track": [len(notes) for notes in actual_notes],
        "full_song_note_count": full_song_note_count,
        "excerpt_note_count": excerpt_note_count,
        "tempo_bpm": score["tempo_bpm"],
        "time_signature": score["time_signature"],
    }


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path, chromium: Path) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    browser_environment = environment
    url = f"http://127.0.0.1:{section_export.free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND),
        "artifacts": str(temporary),
        "fixture": str(fixture),
        "section_name": SECTION_NAME,
        "section_start": SECTION_START,
        "section_end": SECTION_END,
        "expected_filename": "雨后小径---雨滴片段.mid",
        "chromium": str(chromium),
        "url": url,
    }, ensure_ascii=False), encoding="utf-8")

    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
             "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"],
            cwd=FRONTEND, env=environment, stdout=vite_log, stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            section_export.wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)], cwd=FRONTEND, env=browser_environment,
                    stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True,
                )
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


def dependency_link_target(temp_root: Path) -> Path:
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    return temp_root / "section-export-dependencies" / fingerprint / "node_modules"


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="midi-section-export-smoke-", dir=temp_root))
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(temp_root),
        "TMP": str(temp_root),
        "TEMP": str(temp_root),
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
        "PLAYWRIGHT_BROWSERS_PATH": str(BROWSER_CACHE),
        "PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    original = EXAMPLE.read_bytes()
    fixture = temporary / "marked-song.music.json"
    dependencies = FRONTEND / "node_modules"
    dependencies_existed = dependencies.exists() or dependencies.is_symlink()
    owned_dependency_link = False
    try:
        score = section_export.marker_fixture(fixture, original)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        chromium_value = section_export.cached_chromium(environment)
        if not chromium_value:
            raise RuntimeError(f"No cached Chromium found in {BROWSER_CACHE}; browser installation is disabled.")
        chromium = Path(chromium_value).resolve()
        if BROWSER_CACHE.resolve() not in chromium.parents or not chromium.is_file():
            raise RuntimeError(f"Expected cached Chromium under {BROWSER_CACHE}, found {chromium}.")

        section_export.prepare_dependencies(temporary, environment, temp_root)
        link_target = dependency_link_target(temp_root)
        owned_dependency_link = (
            not dependencies_existed
            and dependencies.is_symlink()
            and dependencies.resolve() == link_target.resolve()
        )
        run_browser(temporary, environment, fixture, chromium)

        before = json.loads((temporary / "before-export.music.json").read_text(encoding="utf-8"))
        after = json.loads((temporary / "after-export.music.json").read_text(encoding="utf-8"))
        assert before == after, "Section MIDI export modified the loaded score"
        assert before["section_markers"] == score["section_markers"]
        independent = verify_excerpt(temporary, before)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "Imported fixture was modified"
        assert EXAMPLE.read_bytes() == original, "Repository sample score was modified"
        evidence = {
            "entry": "real Chromium /#/workstation",
            "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")),
            "independent_midi": independent,
            "source_sha256": hashlib.sha256(original).hexdigest(),
        }
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n",
                                                 encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"段落 MIDI 导出烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        if owned_dependency_link and dependencies.is_symlink():
            if dependencies.resolve() == dependency_link_target(temp_root).resolve():
                dependencies.unlink()

    print("段落 MIDI 导出烟测通过：真实工作站导出可读 MIDI；时长、音符裁切、拍号、轨道与音色校验通过；导出前后作品不变。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
