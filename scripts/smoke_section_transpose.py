"""Exercise selected-section transposition in the real workstation UI."""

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
SECTION_START = 4
SECTION_END = 8
SECTION_START_BAR = 2
SECTION_END_BAR = 2
TRACK_TO_TRANSPOSE = 0
OVERFLOW_TRACK = 1
DRUM_TRACK = 3
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from music_backend.midi_timeline.midi_timeline import MidiFile, Track, pair_notes, read_smf
from smoke_section_export import cached_chromium, free_port, prepare_dependencies, wait_for_server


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
const evidence = { console_errors: [], page_errors: [], server_errors: [], audio_starts: 0, downloads: [] }
page.on('console', message => {
  if (message.type() === 'error') evidence.console_errors.push(message.text())
})
page.on('pageerror', error => evidence.page_errors.push(error.message))
page.on('response', response => {
  if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() })
})

async function download(button, artifactName) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  assert.match(file.suggestedFilename(), /第2-2小节\.mid$/)
  const destination = join(config.artifacts, artifactName)
  await file.saveAs(destination)
  assert.equal(await file.failure(), null)
  evidence.downloads.push(file.suggestedFilename())
  return destination
}

async function exportScore(filename) {
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 JSON', exact: true }).click()
  const file = await pending
  const destination = join(config.artifacts, filename)
  await file.saveAs(destination)
  return JSON.parse(await readFile(destination, 'utf8'))
}

async function audition(button, evidenceKey) {
  const before = await page.evaluate(() => window.__sectionTransposeAudioStarts)
  await button.click()
  await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts)).toBeGreaterThan(before)
  evidence[evidenceKey] = await page.evaluate(() => window.__sectionTransposeAudioStarts) - before
}

try {
  await page.addInitScript(() => {
    window.__sectionTransposeAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__sectionTransposeAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '打开作品', exact: true }).click()
  await page.locator('input[aria-label="打开乐谱或版本记录"]').setInputFiles(config.fixture)

  const panel = page.getByTestId('section-variation-panel')
  await expect(panel).toBeVisible()
  const trackSelect = panel.getByLabel('段落变奏轨道')
  await trackSelect.selectOption(String(config.track_to_transpose))
  await panel.getByLabel('段落变奏起始小节').fill(String(config.start_bar))
  await panel.getByLabel('段落变奏结束小节').fill(String(config.end_bar))
  const imported = await exportScore('imported.music.json')
  const storageBefore = await page.evaluate(() => JSON.stringify(
    Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)]),
  ))

  await panel.getByLabel('段落变奏移调半音').fill('2')
  await panel.getByTestId('section-variation-generate').click()
  const transposeCandidate = panel.getByTestId('section-variation-transpose-candidate')
  await expect(transposeCandidate).toHaveAttribute('aria-pressed', 'true')
  await audition(panel.getByTestId('section-variation-preview'), 'up_preview_audio_starts')
  await panel.getByTestId('section-variation-original').click()
  await audition(panel.getByTestId('section-variation-preview'), 'original_preview_audio_starts')
  await panel.getByTestId('section-variation-transpose-candidate').click()
  await panel.getByTestId('section-variation-stop').click()
  const upMidi = await download(panel.getByTestId('section-variation-export'), 'excerpt-up.mid')

  await panel.getByLabel('段落变奏移调半音').fill('-2')
  await panel.getByTestId('section-variation-generate').click()
  await expect(panel.getByTestId('section-variation-transpose-candidate')).toHaveAttribute('aria-pressed', 'true')
  await audition(panel.getByTestId('section-variation-preview'), 'down_preview_audio_starts')
  await panel.getByTestId('section-variation-stop').click()
  const downMidi = await download(panel.getByTestId('section-variation-export'), 'excerpt-down.mid')

  const unchanged = await exportScore('after-preview-and-export.music.json')
  assert.deepEqual(unchanged, imported, 'Preview or section export modified the loaded score')
  const storageAfter = await page.evaluate(() => JSON.stringify(
    Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)]),
  ))
  assert.equal(storageAfter, storageBefore, 'Preview or section export modified localStorage')

  await trackSelect.selectOption(String(config.overflow_track))
  await panel.getByLabel('段落变奏起始小节').fill(String(config.start_bar))
  await panel.getByLabel('段落变奏结束小节').fill(String(config.end_bar))
  await panel.getByLabel('段落变奏移调半音').fill('12')
  const overflow = panel.getByTestId('section-variation-pitch-overflow')
  await expect(overflow).toBeVisible()
  await expect(overflow).toContainText('132')
  await panel.getByTestId('section-variation-generate').click()
  await expect(panel.getByTestId('section-variation-status')).toContainText('音高越界，无法试听、应用或导出')
  await expect(panel.getByTestId('section-variation-preview')).toBeDisabled()
  await expect(panel.getByTestId('section-variation-apply')).toBeDisabled()
  await expect(panel.getByTestId('section-variation-export')).toBeDisabled()

  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, {
    result: 'passed',
    bars: [config.start_bar, config.end_bar],
    beats: [config.start_beat, config.end_beat],
    transposed_track: config.track_to_transpose,
    overflow_track: config.overflow_track,
    up_midi_path: upMidi,
    down_midi_path: downMidi,
    overflow_blocked: true,
    source_unchanged: true,
    local_storage_unchanged: true,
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


def track_name(track: Track) -> str:
    return next(
        (event.payload.decode("utf-8") for event in track.events if event.kind == "meta" and event.meta_type == 3),
        "",
    )


def notes_by_track(midi: MidiFile) -> list[list[tuple[int, int, int, int, int]]]:
    notes, findings = pair_notes(midi)
    unexpected = [finding for finding in findings if finding.code != "ambiguous_note_overlap"]
    assert not unexpected, f"MIDI note pairing failed: {unexpected}"
    return [
        sorted((note.channel, note.pitch, note.velocity, note.start, note.end)
               for note in notes if note.track == index)
        for index in range(len(midi.tracks))
    ]


def make_fixture(destination: Path, source: bytes) -> dict:
    score = json.loads(source)
    score["tracks"][TRACK_TO_TRANSPOSE]["notes"].extend([
        {"pitch": 76, "start": 3.5, "duration": 1, "velocity": 81},
        {"pitch": 74, "start": 7.5, "duration": 1, "velocity": 83},
    ])
    score["tracks"][TRACK_TO_TRANSPOSE]["notes"].sort(key=lambda note: note["start"])
    score["tracks"][OVERFLOW_TRACK]["notes"].append(
        {"pitch": 120, "start": 5, "duration": 0.5, "velocity": 64},
    )
    score["tracks"][OVERFLOW_TRACK]["notes"].sort(key=lambda note: note["start"])
    score["tracks"].append({
        "name": "烟测鼓轨",
        "role": "drums",
        "instrument": "standard_drum_kit",
        "channel": 9,
        "program": 0,
        "is_drum": True,
        "notes": [
            {"pitch": 36, "start": 4, "duration": 0.25, "velocity": 96},
            {"pitch": 38, "start": 5, "duration": 0.25, "velocity": 72},
            {"pitch": 42, "start": 7, "duration": 0.25, "velocity": 58},
        ],
    })
    destination.write_text(json.dumps(score, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return score


def expected_excerpt_notes(score: dict, semitones: int) -> list[list[tuple[int, int, int, int, int]]]:
    division = score["ticks_per_beat"]
    expected: list[list[tuple[int, int, int, int, int]]] = []
    for track_index, track in enumerate(score["tracks"]):
        track_notes = []
        for note in track["notes"]:
            start = max(note["start"], SECTION_START)
            end = min(note["start"] + note["duration"], SECTION_END)
            if end <= start:
                continue
            pitch = note["pitch"] + semitones if track_index == TRACK_TO_TRANSPOSE else note["pitch"]
            track_notes.append((
                track["channel"], pitch, note["velocity"],
                round((start - SECTION_START) * division),
                round((end - SECTION_START) * division),
            ))
        expected.append(sorted(track_notes))
    return expected


def verify_midi(path: Path, score: dict, semitones: int) -> dict:
    midi = read_smf(path.read_bytes())
    division = score["ticks_per_beat"]
    track_names = [track["name"] for track in score["tracks"]]
    excerpt_title = (
        f"{score['title']} - {track_names[TRACK_TO_TRANSPOSE]} "
        f"第{SECTION_START_BAR}–{SECTION_END_BAR}小节"
    )
    assert (midi.format, midi.division, len(midi.tracks)) == (1, division, len(track_names) + 1)
    assert [track_name(track) for track in midi.tracks] == [excerpt_title, *track_names]
    actual_notes = notes_by_track(midi)[1:]
    expected_notes = expected_excerpt_notes(score, semitones)
    assert actual_notes == expected_notes, (
        f"Excerpt notes for {semitones:+d} semitones differ in pitch, channel, velocity, or clipped beat range"
    )
    excerpt_ticks = round((SECTION_END - SECTION_START) * division)
    for index, track in enumerate(midi.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        expected_programs = [] if score["tracks"][index].get("is_drum") else [score["tracks"][index]["program"]]
        assert programs == expected_programs, (
            f"Program changed on track {track_names[index]}"
        )
        endings = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(endings) == 1 and endings[0].tick == excerpt_ticks
    assert any(note[3] == 0 and note[4] == round(0.5 * division) for note in actual_notes[TRACK_TO_TRANSPOSE])
    assert any(note[3] == round(3.5 * division) and note[4] == excerpt_ticks
               for note in actual_notes[TRACK_TO_TRANSPOSE])
    drum_expected = expected_notes[DRUM_TRACK]
    assert actual_notes[DRUM_TRACK] == drum_expected, "Percussion pitches, velocities, or timing changed"
    return {
        "filename": path.name,
        "format": midi.format,
        "division": midi.division,
        "ticks": excerpt_ticks,
        "semitones": semitones,
        "tracks": track_names,
        "notes_per_track": [len(notes) for notes in actual_notes],
        "all_tracks_verified": True,
        "percussion_unchanged": True,
        "clipped_boundaries_verified": True,
    }


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    # Keep Chromium's temporary profile under the task TMPDIR while giving
    # Playwright a short relative path for its Unix-domain socket.
    browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
    url = f"http://127.0.0.1:{free_port()}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture),
        "track_to_transpose": TRACK_TO_TRANSPOSE, "overflow_track": OVERFLOW_TRACK,
        "start_bar": SECTION_START_BAR, "end_bar": SECTION_END_BAR,
        "start_beat": SECTION_START, "end_beat": SECTION_END,
        "url": url, "chromium": cached_chromium(environment),
    }, ensure_ascii=False), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen([
            "node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
            "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort",
        ], cwd=FRONTEND, env=environment, stdout=vite_log,
            stderr=subprocess.STDOUT, start_new_session=True)
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=temporary.parent,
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


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="section-transpose-smoke-", dir=temp_root))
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
    original = EXAMPLE.read_bytes()
    fixture = temporary / "section-transpose.music.json"
    try:
        score = make_fixture(fixture, original)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        prepare_dependencies(temporary, environment, temp_root)
        run_browser(temporary, environment, fixture)
        up = verify_midi(temporary / "excerpt-up.mid", score, 2)
        down = verify_midi(temporary / "excerpt-down.mid", score, -2)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "The UI modified the imported score fixture"
        assert EXAMPLE.read_bytes() == original, "The repository sample score was modified"
        evidence = {
            "entry": "real Chromium /#/workstation",
            "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")),
            "up_midi": up,
            "down_midi": down,
            "source_sha256": hashlib.sha256(original).hexdigest(),
        }
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"选段移调烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    print("选段移调烟测通过：真实 Chromium 工作站完成第 2 小节升/降调、原段落试听切换和 MIDI 导出重读；音符、节奏、力度、鼓轨、起止裁切、越界禁用、作品及本地存储校验通过。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
