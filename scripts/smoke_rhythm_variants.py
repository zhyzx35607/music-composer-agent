"""Exercise swing and simplify section variations through Chromium."""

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
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "scripts"))

import smoke_section_variation as shared

from music_backend.midi_timeline.midi_timeline import read_smf


FRONTEND = shared.FRONTEND
EXAMPLE = shared.EXAMPLE
MELODY_NAME = shared.MELODY_NAME
DRUM_NAME = shared.DRUM_NAME
DRAFT_TITLE = "Rhythm Variants Smoke Draft"
MELODY_INDEX = 0
START_BEAT = 4
END_BEAT = 8
SWING_DELAY = 0.16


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

async function audition(panel, candidate) {
  const before = await page.evaluate(() => window.__rhythmVariantAudioStarts)
  await panel.getByTestId('section-variation-preview').click()
  await expect.poll(() => page.evaluate(() => window.__rhythmVariantAudioStarts)).toBeGreaterThan(before)
  await panel.getByTestId('section-variation-stop').click()
  evidence.auditions.push({ candidate, scheduled_sources: await page.evaluate(() => window.__rhythmVariantAudioStarts) - before })
}

function transformedNotes(notes, variant) {
  const selected = []
  const preserved = []
  for (const note of notes) {
    const end = note.start + note.duration
    if (end <= config.start_beat || note.start >= config.end_beat) {
      preserved.push({ ...note })
      continue
    }
    const start = Math.max(config.start_beat, note.start)
    const clippedEnd = Math.min(config.end_beat, end)
    const clipped = note.start < config.start_beat || end > config.end_beat
      ? { ...note, start, duration: clippedEnd - start }
      : { ...note }
    if (note.start < config.start_beat) preserved.push({ ...note, duration: config.start_beat - note.start })
    if (end > config.end_beat) preserved.push({ ...note, start: config.end_beat, duration: end - config.end_beat })
    if (variant === 'swing') {
      const fraction = start - Math.floor(start)
      const shifted = Math.abs(fraction - 0.5) < 0.025 ? start + config.swing_delay : start
      const shiftedStart = shifted < config.end_beat ? shifted : start
      selected.push({ ...clipped, start: shiftedStart, duration: Math.min(clipped.duration, config.end_beat - shiftedStart) })
    } else {
      const snappedStart = Math.round(start)
      const nextStart = snappedStart >= config.end_beat ? start : Math.max(config.start_beat, snappedStart)
      const snappedEnd = Math.max(nextStart + 1, Math.round(clippedEnd))
      selected.push({ ...clipped, start: nextStart, duration: Math.min(32, config.end_beat - nextStart, snappedEnd - nextStart) })
    }
  }
  return [...preserved, ...selected].sort((left, right) => left.start - right.start || left.pitch - right.pitch)
}

function expectedScore(baseline, variant) {
  const expected = structuredClone(baseline)
  expected.tracks[config.melody_index].notes = transformedNotes(expected.tracks[config.melody_index].notes, variant)
  return expected
}

function assertRhythmOnly(before, after, label) {
  const original = before.tracks[config.melody_index].notes
  const result = after.tracks[config.melody_index].notes
  const originalSelected = original.filter(note => note.start < config.end_beat && note.start + note.duration > config.start_beat)
  const resultSelected = result.filter(note => note.start < config.end_beat && note.start + note.duration > config.start_beat)
  assert.deepEqual(resultSelected.map(note => note.pitch).sort((a, b) => a - b), originalSelected.map(note => note.pitch).sort((a, b) => a - b), `${label}: pitch changed`)
  assert.ok(resultSelected.some((note, index) => note.start !== originalSelected[index]?.start || note.duration !== originalSelected[index]?.duration), `${label}: no timing changed`)
  for (let index = 0; index < before.tracks.length; index++) {
    if (index !== config.melody_index) assert.deepEqual(after.tracks[index], before.tracks[index], `${label}: untouched track ${index} changed`)
  }
}

async function panel() {
  const value = page.getByTestId('section-variation-panel')
  await expect(value).toBeVisible()
  return value
}

async function generate(panelValue) {
  await panelValue.getByTestId('section-variation-generate').click()
  await expect(panelValue.getByTestId('section-variation-swing-candidate')).toBeVisible()
  await expect(panelValue.getByTestId('section-variation-simplify-candidate')).toBeVisible()
}

try {
  await page.addInitScript(() => {
    window.__rhythmVariantAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__rhythmVariantAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'domcontentloaded' })
  await importMidi(config.fixture)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const savedProject = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  assert.ok(savedProject, 'The imported project was not saved through the UI')
  const baseline = await exportScore('baseline.music.json')
  assert.deepEqual(JSON.parse(savedProject).score, baseline)
  assert.equal(baseline.tracks[config.melody_index].name, config.melody_name)
  const baselineMidi = await download('导出 MIDI', 'baseline.mid')
  await page.getByRole('button', { name: '段落变奏', exact: true }).click()
  const variationPanel = await panel()
  await variationPanel.getByLabel('段落变奏轨道', { exact: true }).selectOption(String(config.melody_index))
  await variationPanel.getByLabel('段落变奏起始小节', { exact: true }).fill('2')
  await variationPanel.getByLabel('段落变奏结束小节', { exact: true }).fill('2')
  await variationPanel.getByLabel('段落变奏摇摆比例', { exact: true }).fill('66')
  await variationPanel.getByLabel('段落变奏简化网格', { exact: true }).selectOption('1')
  await generate(variationPanel)

  for (const candidate of ['swing', 'simplify']) {
    await variationPanel.getByTestId(`section-variation-${candidate}-candidate`).click()
    await audition(variationPanel, candidate)
  }
  assert.deepEqual(await exportScore('auditioned.music.json'), baseline, 'Audition modified the active project')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedProject, 'Audition modified the saved project')

  await variationPanel.getByTestId('section-variation-swing-candidate').click()
  await variationPanel.getByTestId('section-variation-apply').click()
  const swingApplied = await exportScore('swing-applied.music.json')
  assert.deepEqual(swingApplied, expectedScore(baseline, 'swing'), 'Swing changed unexpected notes or metadata')
  assertRhythmOnly(baseline, swingApplied, 'Swing')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  assert.deepEqual(await exportScore('swing-undone.music.json'), baseline, 'Undo did not restore the baseline after swing')

  await generate(variationPanel)
  await variationPanel.getByTestId('section-variation-simplify-candidate').click()
  await variationPanel.getByTestId('section-variation-apply').click()
  const simplifyApplied = await exportScore('simplify-applied.music.json')
  assert.deepEqual(simplifyApplied, expectedScore(baseline, 'simplify'), 'Simplify changed unexpected notes or metadata')
  assertRhythmOnly(baseline, simplifyApplied, 'Simplify')

  const draftPanel = page.locator('section[aria-labelledby="drafts-heading"]')
  await draftPanel.getByLabel('草稿名称', { exact: true }).fill(config.draft_title)
  await draftPanel.getByRole('button', { name: '另存为草稿', exact: true }).click()
  await expect(page.getByText(`草稿“${config.draft_title}”已另存`, { exact: false })).toBeVisible()
  const savedDrafts = await page.evaluate(() => localStorage.getItem('music-composer.workstation-drafts.v1'))
  assert.ok(savedDrafts, 'The named draft was not stored')
  const matchingDrafts = JSON.parse(savedDrafts).filter(draft => draft.title === config.draft_title)
  assert.equal(matchingDrafts.length, 1, 'The named draft was not saved exactly once')
  assert.deepEqual(matchingDrafts[0].score, simplifyApplied, 'The draft did not capture the simplified score')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedProject, 'Saving a draft overwrote the ordinary project')

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  assert.deepEqual(await exportScore('simplify-undone.music.json'), baseline, 'Undo did not restore the baseline after simplify')
  const draftRow = draftPanel.locator('li').filter({ hasText: config.draft_title })
  await draftRow.getByRole('button', { name: '重新打开', exact: true }).click()
  const reopened = await exportScore('draft-reopened.music.json')
  assert.deepEqual(reopened, simplifyApplied, 'Reopening the named draft did not restore its simplified score')
  assert.equal(await page.evaluate(() => localStorage.getItem('composer-v2.project')), savedProject, 'Reopening the draft overwrote the ordinary project')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const savedVariantProject = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  assert.ok(savedVariantProject, 'The varied project was not saved through the ordinary project action')
  assert.deepEqual(JSON.parse(savedVariantProject).score, simplifyApplied, 'Saving the varied project stored an unexpected score')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(page.getByRole('button', { name: config.melody_name, exact: true })).toBeVisible()
  assert.deepEqual(await exportScore('project-reopened.music.json'), simplifyApplied, 'Reopening the saved project did not restore the varied score')
  await download('导出 MIDI', 'rhythm-variants.mid')

  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, {
    result: 'passed',
    selected_bars: [2, 2],
    swing_percent: 66,
    simplify_grid_beats: 1,
    track: config.melody_name,
    draft_title: config.draft_title,
    saved_project_reopened: true,
    baseline_midi: baselineMidi,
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
    try {
      await context.tracing.stop({ path: join(config.artifacts, 'trace.zip') })
    } finally {
      await browser.close()
    }
  }
}
"""


def expected_simplified_notes(notes: list[tuple[int, int, int, int, int]], division: int) -> list[tuple[int, int, int, int, int]]:
    result = []
    start_tick = START_BEAT * division
    end_tick = END_BEAT * division
    for channel, pitch, velocity, start, end in notes:
        if not start_tick <= start < end_tick:
            result.append((channel, pitch, velocity, start, end))
            continue
        start_beat = start / division
        end_beat = end / division
        rounded_start = int(start_beat + 0.5)
        next_start = start_beat if rounded_start >= END_BEAT else max(START_BEAT, rounded_start)
        snapped_end = max(next_start + 1, int(end_beat + 0.5))
        duration = min(32, END_BEAT - next_start, snapped_end - next_start)
        expected_start = round(next_start * division)
        expected_end = round((next_start + duration) * division)
        result.append((channel, pitch, velocity, expected_start, expected_end))
    return sorted(result)


def verify_midi(artifacts: Path, fixture: Path) -> dict:
    source = read_smf(fixture.read_bytes())
    baseline_score = json.loads((artifacts / "baseline.music.json").read_text(encoding="utf-8"))
    original_notes = shared.notes_by_track(source)
    names = [shared.track_name(track) for track in source.tracks]
    melody_index = names.index(MELODY_NAME)
    assert DRUM_NAME in names and any("bass" in name.lower() for name in names)
    exported = read_smf((artifacts / "rhythm-variants.mid").read_bytes())
    assert (exported.format, exported.division, len(exported.tracks)) == (
        source.format,
        source.division,
        len(source.tracks),
    ), "rhythm-variants.mid: MIDI header changed"
    assert [shared.track_name(track) for track in exported.tracks] == names, "MIDI track names changed"
    expected = [list(notes) for notes in original_notes]
    expected[melody_index] = expected_simplified_notes(original_notes[melody_index], source.division)
    actual = shared.notes_by_track(exported)
    assert actual == expected, "Exported MIDI has unexpected pitch, timing, velocity, channel, or track changes"
    assert [
        [event for event in shared.non_note_events(track) if event[4] != 0x2F]
        for track in exported.tracks
    ] == [
        [event for event in shared.non_note_events(track) if event[4] != 0x2F]
        for track in source.tracks
    ], "Tempo, meter, program, or track metadata changed"
    expected_end_tick = round(baseline_score["total_beats"] * source.division)
    end_ticks = [
        [event.tick for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        for track in exported.tracks
    ]
    assert all(ticks == [expected_end_tick] for ticks in end_ticks), (
        f"MIDI end-of-track markers should match the saved composition length ({expected_end_tick} ticks): {end_ticks}"
    )
    return {
        "format": source.format,
        "division": source.division,
        "tracks": names,
        "end_of_track_tick": expected_end_tick,
        "melody_track": MELODY_NAME,
        "changed_timing_notes": sum(
            expected_note[3:] != source_note[3:]
            for expected_note, source_note in zip(expected[melody_index], original_notes[melody_index])
        ),
        "preserved": ["pitch", "velocity", "channel", "bass", "drums", "tempo map", "meter", "programs", "metadata"],
    }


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
    browser_environment = {
        **environment,
        "TMPDIR": str(temporary.parent),
        "TMP": str(temporary.parent),
        "TEMP": str(temporary.parent),
    }
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND),
        "artifacts": str(temporary),
        "fixture": str(fixture),
        "melody_name": MELODY_NAME,
        "melody_index": MELODY_INDEX,
        "start_beat": START_BEAT,
        "end_beat": END_BEAT,
        "swing_delay": SWING_DELAY,
        "draft_title": DRAFT_TITLE,
        "url": url,
        "chromium": shared.cached_chromium(environment),
    }), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
            cwd=FRONTEND,
            env=environment,
            stdout=vite_log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)],
                    cwd=FRONTEND,
                    env=browser_environment,
                    stdout=browser_log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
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


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="rhythm-variants-smoke-", dir=temp_root))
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
    source_bytes = EXAMPLE.read_bytes()
    fixture = temporary / "rhythm-fixture.mid"
    try:
        shared.make_fixture(fixture, source_bytes)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        shared.prepare_dependencies(temporary, environment, temp_root)
        run_browser(temporary, environment, fixture)
        independent = verify_midi(temporary, fixture)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "The imported MIDI fixture was overwritten"
        assert EXAMPLE.read_bytes() == source_bytes, "The repository MIDI example was modified"
        evidence = {
            "entry": "real Chromium /#/workstation",
            "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")),
            "independent_midi": independent,
            "source_sha256": fixture_hash,
        }
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"节奏变奏烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    print("节奏变奏烟测通过：摇摆和简化候选均试听、应用并验证音高保留；撤销、命名草稿重开及 MIDI 导出校验通过。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
