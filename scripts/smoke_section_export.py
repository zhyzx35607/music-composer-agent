"""Exercise marked-section preview and MIDI export through the workstation UI."""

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
SECTION_NAME = "雨滴片段"
SECTION_START = 4.5
SECTION_END = 10.5
EMPTY_SECTION_NAME = "无音符片段"
EMPTY_SECTION_START = 15.5
EMPTY_SECTION_END = 16
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT))

from music_backend.midi_timeline.midi_timeline import MidiFile, Track, pair_notes, read_smf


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

async function download(button, filename, artifactName) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  assert.equal(file.suggestedFilename(), filename)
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

try {
  await page.addInitScript(() => {
    window.__sectionExportAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...arguments_) {
      window.__sectionExportAudioStarts++
      return Reflect.apply(originalStart, this, arguments_)
    }
  })
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '打开作品', exact: true }).click()
  await page.locator('input[aria-label="打开乐谱或版本记录"]').setInputFiles(config.fixture)
  const sectionList = page.getByRole('region', { name: '歌曲段落标记' }).getByTestId('section-marker')
  const section = sectionList.filter({ hasText: config.section_name })
  const emptySection = sectionList.filter({ hasText: config.empty_section_name })
  await expect(section).toBeVisible()
  await expect(section).toContainText(config.section_name)
  await expect(emptySection).toBeVisible()

  const imported = await exportScore('imported.music.json')
  assert.deepEqual(imported.section_markers, [
    {
      id: 'smoke-section', name: config.section_name,
      startBeat: config.section_start, endBeat: config.section_end,
    },
    {
      id: 'smoke-empty-section', name: config.empty_section_name,
      startBeat: config.empty_section_start, endBeat: config.empty_section_end,
    },
  ])
  await download(
    page.getByRole('button', { name: '导出 MIDI', exact: true }),
    `${config.expected_song_filename}.mid`,
    'full-song.mid',
  )
  const beforePreview = await page.evaluate(() => window.__sectionExportAudioStarts)
  await section.getByRole('button', { name: `试听${config.section_name}`, exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__sectionExportAudioStarts)).toBeGreaterThan(beforePreview)
  evidence.audio_starts = await page.evaluate(() => window.__sectionExportAudioStarts) - beforePreview
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  const unexpectedDownload = page.waitForEvent('download', { timeout: 1000 })
    .then(() => true, () => false)
  await emptySection.getByRole('button', { name: `导出 ${config.empty_section_name} MIDI`, exact: true }).click()
  assert.equal(await unexpectedDownload, false, 'An empty section unexpectedly downloaded a MIDI file')
  await expect(page.getByRole('alert')).toContainText('所选段落没有可导出的音符。')
  assert.deepEqual(await exportScore('after-empty-section-export.music.json'), imported,
    'An empty section export attempt modified the loaded score')

  const expectedFilename = `${config.expected_filename}.mid`
  const midiPath = await download(
    page.getByRole('button', { name: `导出 ${config.section_name} MIDI`, exact: true }), expectedFilename,
    'excerpt.mid',
  )
  assert.deepEqual(await exportScore('after-preview.music.json'), imported,
    'Preview or section export modified the loaded score')
  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  const sectionPanel = page.getByRole('region', { name: '歌曲段落标记' })
  await sectionPanel.getByRole('button', { name: `重命名${config.section_name}`, exact: true }).click()
  await page.getByRole('spinbutton', { name: `编辑起始小节：${config.section_name}` }).fill('2')
  await page.getByRole('spinbutton', { name: `编辑结束小节：${config.section_name}` }).fill('1')
  await page.getByRole('button', { name: `保存${config.section_name}修改`, exact: true }).click()
  await expect(sectionPanel.getByRole('alert')).toContainText('小节范围须为')
  await expect(sectionPanel.getByRole('button', { name: `取消重命名`, exact: true })).toBeVisible()
  await sectionPanel.getByRole('button', { name: '取消重命名', exact: true }).click()
  assert.deepEqual(await exportScore('after-invalid-section-range.music.json'), imported,
    'An invalid section range modified the loaded score')
  Object.assign(evidence, {
    result: 'passed',
    section: config.section_name,
    beats: [config.section_start, config.section_end],
    filename: expectedFilename,
    midi_path: midiPath,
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
    assert not findings, f"MIDI note pairing failed: {findings}"
    return [
        sorted((note.channel, note.pitch, note.velocity, note.start, note.end)
               for note in notes if note.track == index)
        for index in range(len(midi.tracks))
    ]


def marker_fixture(destination: Path, source: bytes) -> dict:
    score = json.loads(source)
    score["section_markers"] = [{
        "id": "smoke-section",
        "name": SECTION_NAME,
        "startBeat": SECTION_START,
        "endBeat": SECTION_END,
    }, {
        "id": "smoke-empty-section",
        "name": EMPTY_SECTION_NAME,
        "startBeat": EMPTY_SECTION_START,
        "endBeat": EMPTY_SECTION_END,
    }]
    destination.write_text(json.dumps(score, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return score


def expected_excerpt_notes(score: dict, division: int) -> list[list[tuple[int, int, int, int, int]]]:
    expected: list[list[tuple[int, int, int, int, int]]] = []
    for track in score["tracks"]:
        track_notes = []
        for note in track["notes"]:
            start = max(note["start"], SECTION_START)
            end = min(note["start"] + note["duration"], SECTION_END)
            if end > start:
                track_notes.append((
                    track["channel"], note["pitch"], note["velocity"],
                    round((start - SECTION_START) * division),
                    round((end - SECTION_START) * division),
                ))
        expected.append(sorted(track_notes))
    return expected


def expected_full_song_notes(score: dict, division: int) -> list[list[tuple[int, int, int, int, int]]]:
    return [
        sorted((
            track["channel"], note["pitch"], note["velocity"],
            round(note["start"] * division),
            round((note["start"] + note["duration"]) * division),
        ) for note in track["notes"])
        for track in score["tracks"]
    ]


def verify_midi(artifacts: Path, score: dict) -> dict:
    full_song = read_smf((artifacts / "full-song.mid").read_bytes())
    excerpt = read_smf((artifacts / "excerpt.mid").read_bytes())
    division = score["ticks_per_beat"]
    track_names = [track["name"] for track in score["tracks"]]
    excerpt_name = f"{score['title']} - {SECTION_NAME}"
    assert (full_song.format, full_song.division, len(full_song.tracks)) == (1, division, len(track_names) + 1)
    assert [track_name(track) for track in full_song.tracks] == [score["title"], *track_names]
    assert (excerpt.format, excerpt.division, len(excerpt.tracks)) == (1, division, len(track_names) + 1)
    assert [track_name(track) for track in excerpt.tracks] == [excerpt_name, *track_names]

    full_meta_events = full_song.tracks[0].events
    full_tempos = [event for event in full_meta_events if event.kind == "meta" and event.meta_type == 0x51]
    full_meters = [event for event in full_meta_events if event.kind == "meta" and event.meta_type == 0x58]
    full_endings = [event for event in full_meta_events if event.kind == "meta" and event.meta_type == 0x2F]
    assert len(full_tempos) == 1 and int.from_bytes(full_tempos[0].payload, "big") == round(60_000_000 / score["tempo_bpm"])
    numerator, denominator = (int(part) for part in score["time_signature"].split("/"))
    expected_meter = bytes((numerator, denominator.bit_length() - 1))
    assert len(full_meters) == 1 and full_meters[0].payload[:2] == expected_meter
    full_song_ticks = round(score["total_beats"] * division)
    assert len(full_endings) == 1 and full_endings[0].tick == full_song_ticks

    meta_events = excerpt.tracks[0].events
    tempos = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x51]
    meters = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x58]
    endings = [event for event in meta_events if event.kind == "meta" and event.meta_type == 0x2F]
    assert len(tempos) == 1 and int.from_bytes(tempos[0].payload, "big") == round(60_000_000 / score["tempo_bpm"])
    assert len(meters) == 1 and meters[0].payload[:2] == expected_meter
    excerpt_ticks = round((SECTION_END - SECTION_START) * division)
    assert SECTION_END - SECTION_START < score["total_beats"], "The selected section must be shorter than the full song"
    assert excerpt_ticks < full_song_ticks, "Exported MIDI duration must be shorter than the full song"
    assert len(endings) == 1 and endings[0].tick == excerpt_ticks

    actual_full_song_notes = notes_by_track(full_song)[1:]
    expected_full_notes = expected_full_song_notes(score, division)
    assert actual_full_song_notes == expected_full_notes, "Full-song notes differ in channel, pitch, velocity, or beat range"

    actual_notes = notes_by_track(excerpt)[1:]
    expected_notes = expected_excerpt_notes(score, division)
    assert actual_notes == expected_notes, "Excerpt notes differ in channel, pitch, velocity, or clipped beat range"
    full_song_note_count = sum(len(track["notes"]) for track in score["tracks"])
    excerpt_note_count = sum(len(track_notes) for track_notes in actual_notes)
    assert 0 < full_song_note_count == sum(len(notes) for notes in actual_full_song_notes)
    assert 0 < excerpt_note_count < full_song_note_count, "Section MIDI must contain fewer notes than the full-song MIDI"
    start_boundary_notes = [
        (index, (
            track["channel"], note["pitch"], note["velocity"], 0,
            round((note["start"] + note["duration"] - SECTION_START) * division),
        ))
        for index, track in enumerate(score["tracks"])
        for note in track["notes"]
        if note["start"] < SECTION_START < note["start"] + note["duration"]
    ]
    end_boundary_notes = [
        (index, (
            track["channel"], note["pitch"], note["velocity"],
            round((note["start"] - SECTION_START) * division), excerpt_ticks,
        ))
        for index, track in enumerate(score["tracks"])
        for note in track["notes"]
        if note["start"] < SECTION_END < note["start"] + note["duration"]
    ]
    assert start_boundary_notes and all(note in actual_notes[index] for index, note in start_boundary_notes), (
        "A note crossing the excerpt start was not clipped"
    )
    assert end_boundary_notes and all(note in actual_notes[index] for index, note in end_boundary_notes), (
        "A note crossing the excerpt end was not clipped"
    )
    for index, track in enumerate(full_song.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        assert programs == [score["tracks"][index]["program"]], f"Program changed on full-song track {track_names[index]}"
        end_events = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(end_events) == 1 and end_events[0].tick == full_song_ticks
    for index, track in enumerate(excerpt.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        assert programs == [score["tracks"][index]["program"]], f"Program changed on excerpt track {track_names[index]}"
        end_events = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(end_events) == 1 and end_events[0].tick == excerpt_ticks

    return {
        "format": excerpt.format,
        "division": excerpt.division,
        "ticks": excerpt_ticks,
        "full_song_ticks": full_song_ticks,
        "tracks": track_names,
        "notes_per_track": [len(notes) for notes in actual_notes],
        "full_song_note_count": full_song_note_count,
        "excerpt_note_count": excerpt_note_count,
        "full_song_midi_verified": True,
        "clipped_boundary_notes_verified": True,
        "tempo_bpm": score["tempo_bpm"],
        "time_signature": score["time_signature"],
    }


def prepare_dependencies(temporary: Path, environment: dict[str, str], temp_root: Path) -> Path | None:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return None
    if dependencies.exists() or dependencies.is_symlink():
        raise RuntimeError("Frontend dependencies are incomplete; run npm ci in frontend first.")
    fingerprint = hashlib.sha256((FRONTEND / "package-lock.json").read_bytes()).hexdigest()[:12]
    dependency_root = temp_root / "section-export-dependencies" / fingerprint
    dependency_root.mkdir(parents=True, exist_ok=True)
    installed = dependency_root / "node_modules"
    if not (installed / "@playwright" / "test" / "package.json").is_file():
        for filename in ("package.json", "package-lock.json"):
            shutil.copyfile(FRONTEND / filename, dependency_root / filename)
        with (temporary / "npm-install.log").open("w", encoding="utf-8") as log:
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=dependency_root,
                           env=environment, stdout=log, stderr=subprocess.STDOUT, check=True, timeout=600)
    try:
        dependencies.symlink_to(installed, target_is_directory=True)
        return installed
    except FileExistsError:
        if not (dependencies / "@playwright" / "test" / "package.json").is_file():
            raise
        return None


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


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path, expected_filename: str) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    with tempfile.TemporaryDirectory(prefix="mc-chrome-", dir="/tmp") as chromium_runtime:
        browser_environment = {**environment, "TMPDIR": chromium_runtime,
                               "TMP": chromium_runtime, "TEMP": chromium_runtime}
        url = f"http://127.0.0.1:{free_port()}"
        config = temporary / "browser-config.json"
        song_title = json.loads(fixture.read_text(encoding="utf-8"))["title"]
        config.write_text(json.dumps({
            "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture),
            "section_name": SECTION_NAME, "section_start": SECTION_START, "section_end": SECTION_END,
            "empty_section_name": EMPTY_SECTION_NAME,
            "empty_section_start": EMPTY_SECTION_START,
            "empty_section_end": EMPTY_SECTION_END,
            "expected_filename": expected_filename, "expected_song_filename": song_title,
            "url": url, "chromium": cached_chromium(environment),
        }, ensure_ascii=False), encoding="utf-8")
        with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen(["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
                                       "--host", "127.0.0.1", "--port", url.rsplit(":", 1)[1], "--strictPort"],
                                      cwd=FRONTEND, env=environment, stdout=vite_log,
                                      stderr=subprocess.STDOUT, start_new_session=True)
            try:
                wait_for_server(url, server)
                with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                    browser = subprocess.Popen(["node", str(driver), str(config)], cwd=FRONTEND,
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
    temporary = Path(tempfile.mkdtemp(prefix="section-export-smoke-", dir=temp_root))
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
    fixture = temporary / "marked-song.music.json"
    temporary_dependencies: Path | None = None
    try:
        score = marker_fixture(fixture, original)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        expected_filename = "雨后小径---雨滴片段"
        temporary_dependencies = prepare_dependencies(temporary, environment, temp_root)
        run_browser(temporary, environment, fixture, expected_filename)
        independent = verify_midi(temporary, score)
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "The UI modified the imported score fixture"
        assert EXAMPLE.read_bytes() == original, "The repository sample score was modified"
        evidence = {
            "entry": "real Chromium /#/workstation",
            "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")),
            "independent_midi": independent,
            "source_sha256": hashlib.sha256(original).hexdigest(),
        }
        (temporary / "summary.json").write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"段落试听与 MIDI 导出烟测失败；日志、截图与 trace 保留在：{temporary}", file=sys.stderr)
        raise
    finally:
        dependencies = FRONTEND / "node_modules"
        if temporary_dependencies and dependencies.is_symlink() and dependencies.resolve() == temporary_dependencies.resolve():
            dependencies.unlink()
    print("段落试听与 MIDI 导出烟测通过：真实工作站载入标记作品；预览启动音频；MIDI 拍数、所有轨道音符、起止边界裁切、速度与拍号校验通过；作品导出前后不变。")
    print(f"烟测产物：{temporary}")


if __name__ == "__main__":
    main()
