"""Exercise section transposition, persistence, preview, and MIDI export in Chromium."""

from __future__ import annotations

import argparse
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
TRANSPOSE_SEMITONES = 2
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

function expectedTransposedScore(score) {
  return {
    ...score,
    tracks: score.tracks.map(track => ({
      ...track,
      notes: track.notes.map(note => !track.is_drum && track.channel !== 9 &&
        note.start >= config.section_start && note.start < config.section_end
        ? { ...note, pitch: note.pitch + config.transpose_semitones }
        : note),
    })),
  }
}

async function selectSection() {
  const marker = page.getByTestId('section-marker')
  await expect(marker).toBeVisible()
  await marker.getByRole('button', { name: `跳转到${config.section_name}`, exact: true }).click()
  return marker
}

async function reopenSavedProject() {
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await selectSection()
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
  const marker = await selectSection()

  const imported = await exportScore('imported.music.json')
  assert.deepEqual(imported.section_markers, [{
    id: 'smoke-section', name: config.section_name,
    startBeat: config.section_start, endBeat: config.section_end,
  }])
  await page.getByRole('button', { name: '保存作品', exact: true }).click()

  const startsBeforePreview = await page.evaluate(() => window.__sectionTransposeAudioStarts)
  await marker.getByRole('button', { name: `试听${config.section_name}`, exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts)).toBeGreaterThan(startsBeforePreview)
  evidence.audio_starts = await page.evaluate(() => window.__sectionTransposeAudioStarts) - startsBeforePreview
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  const transposePanel = page.getByTestId('section-transpose-panel')
  await expect(transposePanel).toContainText('当前调整 0 半音')

  async function auditionWithoutApplying(buttonName, filename) {
    const startsBefore = await page.evaluate(() => window.__sectionTransposeAudioStarts)
    await transposePanel.getByRole('button', { name: buttonName, exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts)).toBeGreaterThan(startsBefore)
    await page.getByRole('button', { name: '停止播放', exact: true }).click()
    const previewScore = await exportScore(filename)
    assert.deepEqual(previewScore, imported, `${buttonName} modified the score before applying`)
    return page.evaluate(() => window.__sectionTransposeAudioStarts) - startsBefore
  }

  evidence.audio_starts += await auditionWithoutApplying('试听所选段落原版', 'preview-original.music.json')
  evidence.audio_starts += await auditionWithoutApplying('试听降低预览', 'preview-lowered.music.json')
  evidence.audio_starts += await auditionWithoutApplying('试听升高预览', 'preview-raised.music.json')
  evidence.audio_starts += await auditionWithoutApplying('取消预览并返回原段', 'preview-cancelled.music.json')

  const candidateStartsBefore = await page.evaluate(() => window.__sectionTransposeAudioStarts)
  await transposePanel.getByRole('button', { name: '生成升高移调候选', exact: true }).click()
  const candidatePanel = page.getByTestId('section-transpose-candidate')
  await expect(candidatePanel).toBeVisible()
  await expect(candidatePanel).toContainText(`候选调整 +${config.transpose_semitones} 半音`)
  await expect.poll(() => page.evaluate(() => window.__sectionTransposeAudioStarts))
    .toBeGreaterThan(candidateStartsBefore)
  evidence.audio_starts += await page.evaluate(() => window.__sectionTransposeAudioStarts) - candidateStartsBefore
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  assert.deepEqual(await exportScore('before-confirmation.music.json'), imported,
    'Generating and auditioning a transpose candidate must not modify the source score')
  await candidatePanel.getByRole('button', { name: '确认移调候选并保存为新版本', exact: true }).click()
  await expect(candidatePanel).toHaveCount(0)
  const expectedTransposed = expectedTransposedScore(imported)
  const revisions = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]'))
  assert.equal(revisions.length, 1, 'Confirming the candidate must save exactly one independent revision')
  assert.deepEqual(revisions[0].score, expectedTransposed,
    'The saved revision must contain only the requested section transposition')
  assert.deepEqual(await exportScore('after-confirmation.music.json'), imported,
    'Confirming the candidate must leave the source score unchanged')

  await reopenSavedProject()
  assert.deepEqual(await exportScore('reopened-source.music.json'), imported,
    'Reopening the saved source project must not replace it with the transposed revision')
  await download(
    page.getByRole('button', { name: '导出 MIDI', exact: true }),
    `${config.song_title}.mid`,
    'full-song-source.mid',
  )
  await download(
    page.getByRole('button', { name: `导出 ${config.section_name} MIDI`, exact: true }),
    `${config.section_filename}.mid`,
    'section-source.mid',
  )

  await page.getByRole('button', {
    name: `${config.song_title} — ${config.section_name} +${config.transpose_semitones} 半音`,
  }).click()
  await page.getByRole('button', { name: '恢复到编辑器', exact: true }).click()
  assert.deepEqual(await exportScore('restored-transposed-revision.music.json'), expectedTransposed,
    'Restoring the saved revision must load the transposed candidate into the editor')
  await download(
    page.getByRole('button', { name: '导出 MIDI', exact: true }),
    `${config.song_title}.mid`,
    'full-song-transposed.mid',
  )

  await expect(page.getByRole('alert')).toHaveCount(0)
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  Object.assign(evidence, {
    result: 'passed',
    section: config.section_name,
    beats: [config.section_start, config.section_end],
    transposition_semitones: config.transpose_semitones,
    candidate_auditioned_before_confirmation: true,
    source_unchanged_after_confirmation: true,
    transposed_revision_restored_after_reopening_source: true,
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


def midi_track_name(track: Track) -> str:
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
    }]
    destination.write_text(json.dumps(score, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return score


def expected_full_notes(score: dict, division: int, semitones: int = 0) -> list[list[tuple[int, int, int, int, int]]]:
    return [
        sorted((
            track["channel"],
            note["pitch"] + (semitones if SECTION_START <= note["start"] < SECTION_END else 0),
            note["velocity"],
            round(note["start"] * division),
            round((note["start"] + note["duration"]) * division),
        ) for note in track["notes"])
        for track in score["tracks"]
    ]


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


def verify_full_song(path: Path, score: dict, semitones: int) -> dict:
    midi = read_smf(path.read_bytes())
    division = score["ticks_per_beat"]
    track_names = [track["name"] for track in score["tracks"]]
    expected_ticks = round(score["total_beats"] * division)
    assert (midi.format, midi.division, len(midi.tracks)) == (1, division, len(track_names) + 1)
    assert [midi_track_name(track) for track in midi.tracks] == [score["title"], *track_names]
    actual_notes = notes_by_track(midi)[1:]
    expected_notes = expected_full_notes(score, division, semitones)
    assert actual_notes == expected_notes, "Full-song notes differ in channel, pitch, velocity, or beat range"

    metadata = midi.tracks[0].events
    tempos = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x51]
    meters = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x58]
    endings = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x2F]
    assert len(tempos) == 1 and int.from_bytes(tempos[0].payload, "big") == round(60_000_000 / score["tempo_bpm"])
    numerator, denominator = (int(part) for part in score["time_signature"].split("/"))
    assert len(meters) == 1 and meters[0].payload[:2] == bytes((numerator, denominator.bit_length() - 1))
    assert len(endings) == 1 and endings[0].tick == expected_ticks

    for index, track in enumerate(midi.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        assert programs == [score["tracks"][index]["program"]]
        track_endings = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(track_endings) == 1 and track_endings[0].tick == expected_ticks

    return {
        "filename": path.name,
        "format": midi.format,
        "division": midi.division,
        "ticks": expected_ticks,
        "semitones": semitones,
        "notes_per_track": [len(track_notes) for track_notes in actual_notes],
        "note_count": sum(len(track_notes) for track_notes in actual_notes),
    }


def verify_excerpt(path: Path, score: dict) -> dict:
    midi = read_smf(path.read_bytes())
    division = score["ticks_per_beat"]
    track_names = [track["name"] for track in score["tracks"]]
    excerpt_name = f"{score['title']} - {SECTION_NAME}"
    excerpt_ticks = round((SECTION_END - SECTION_START) * division)
    assert (midi.format, midi.division, len(midi.tracks)) == (1, division, len(track_names) + 1)
    assert [midi_track_name(track) for track in midi.tracks] == [excerpt_name, *track_names]

    metadata = midi.tracks[0].events
    tempos = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x51]
    meters = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x58]
    endings = [event for event in metadata if event.kind == "meta" and event.meta_type == 0x2F]
    assert len(tempos) == 1 and int.from_bytes(tempos[0].payload, "big") == round(60_000_000 / score["tempo_bpm"])
    numerator, denominator = (int(part) for part in score["time_signature"].split("/"))
    assert len(meters) == 1 and meters[0].payload[:2] == bytes((numerator, denominator.bit_length() - 1))
    assert len(endings) == 1 and endings[0].tick == excerpt_ticks
    actual_notes = notes_by_track(midi)[1:]
    expected_notes = expected_excerpt_notes(score, division)
    assert actual_notes == expected_notes, "Section notes differ in channel, pitch, velocity, or clipped beat range"

    start_boundary_notes = [
        (track["channel"], note["pitch"], note["velocity"], 0,
         round((note["start"] + note["duration"] - SECTION_START) * division))
        for track in score["tracks"] for note in track["notes"]
        if note["start"] < SECTION_START < note["start"] + note["duration"]
    ]
    end_boundary_notes = [
        (track["channel"], note["pitch"], note["velocity"],
         round((note["start"] - SECTION_START) * division), excerpt_ticks)
        for track in score["tracks"] for note in track["notes"]
        if note["start"] < SECTION_END < note["start"] + note["duration"]
    ]
    assert start_boundary_notes and all(note in actual_notes[index]
                                        for index, track in enumerate(score["tracks"])
                                        for note in start_boundary_notes
                                        if note[0] == track["channel"])
    assert end_boundary_notes and all(note in actual_notes[index]
                                      for index, track in enumerate(score["tracks"])
                                      for note in end_boundary_notes
                                      if note[0] == track["channel"])

    for index, track in enumerate(midi.tracks[1:]):
        programs = [event.data[0] for event in track.events
                    if event.kind == "midi" and event.status >> 4 == 0xC]
        assert programs == [score["tracks"][index]["program"]]
        track_endings = [event for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert len(track_endings) == 1 and track_endings[0].tick == excerpt_ticks

    return {
        "filename": path.name,
        "format": midi.format,
        "division": midi.division,
        "ticks": excerpt_ticks,
        "full_song_ticks": round(score["total_beats"] * division),
        "notes_per_track": [len(track_notes) for track_notes in actual_notes],
        "note_count": sum(len(track_notes) for track_notes in actual_notes),
        "clipped_start_and_end_notes_verified": True,
    }


def prepare_dependencies(artifacts: Path, environment: dict[str, str], bootstrap: bool) -> None:
    dependencies = FRONTEND / "node_modules"
    if ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        return
    if not bootstrap:
        raise RuntimeError("Frontend dependencies are missing or incomplete. Rerun with --bootstrap.")
    log_path = artifacts / "npm-ci.log"
    install_environment = {**environment, "npm_config_cache": str(artifacts / "npm-cache")}
    with log_path.open("w", encoding="utf-8") as log:
        subprocess.run(
            ["npm", "ci", "--no-audit", "--no-fund"],
            cwd=FRONTEND,
            env=install_environment,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
            timeout=600,
        )
    if not ((dependencies / "@playwright" / "test" / "package.json").is_file() and
            (dependencies / "vite" / "bin" / "vite.js").is_file()):
        raise RuntimeError(f"Frontend dependency bootstrap did not complete. See {log_path}.")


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


def stop_process(process: subprocess.Popen) -> None:
    if process.poll() is None:
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)


def run_browser(artifacts: Path, environment: dict[str, str], fixture: Path, chromium: str) -> None:
    driver = artifacts / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    url = f"http://127.0.0.1:{free_port()}"
    score = json.loads(fixture.read_text(encoding="utf-8"))
    config = artifacts / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND),
        "artifacts": str(artifacts),
        "fixture": str(fixture),
        "section_name": SECTION_NAME,
        "section_start": SECTION_START,
        "section_end": SECTION_END,
        "transpose_semitones": TRANSPOSE_SEMITONES,
        "song_title": score["title"],
        "section_filename": f"{score['title']}---{SECTION_NAME}",
        "url": url,
        "chromium": chromium,
    }, ensure_ascii=False), encoding="utf-8")
    browser_environment = {
        **environment,
        "TMPDIR": ".",
        "TMP": ".",
        "TEMP": ".",
    }
    Path(browser_environment["TMPDIR"]).mkdir(parents=True, exist_ok=True)
    port = url.rsplit(":", 1)[1]
    with (artifacts / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(
            ["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
             "--host", "127.0.0.1", "--port", port, "--strictPort"],
            cwd=FRONTEND,
            env=environment,
            stdout=vite_log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            wait_for_server(url, server)
            with (artifacts / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser = subprocess.Popen(
                    ["node", str(driver), str(config)],
                    cwd=artifacts,
                    env=browser_environment,
                    stdout=browser_log,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
                try:
                    returncode = browser.wait(timeout=300)
                    if returncode:
                        raise subprocess.CalledProcessError(returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bootstrap",
        action="store_true",
        help="run npm ci if frontend dependencies are missing; this does not install a browser",
    )
    parser.add_argument(
        "--artifacts-dir",
        type=Path,
        help="directory for the browser driver, logs, downloads, trace, and evidence",
    )
    return parser.parse_args()


def main() -> None:
    arguments = parse_args()
    if arguments.artifacts_dir:
        artifacts = arguments.artifacts_dir.expanduser().resolve()
        artifacts.mkdir(parents=True, exist_ok=True)
    else:
        artifacts = Path(tempfile.mkdtemp(prefix="section-transpose-smoke-")).resolve()

    runtime = artifacts / "runtime"
    runtime.mkdir(parents=True, exist_ok=True)
    environment = {
        **os.environ,
        "CI": "1",
        "TMPDIR": str(runtime),
        "TMP": str(runtime),
        "TEMP": str(runtime),
        "npm_config_cache": str(artifacts / "npm-cache"),
        "NODE_COMPILE_CACHE": str(artifacts / "node-compile-cache"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    original = EXAMPLE.read_bytes()
    fixture = artifacts / "marked-song.music.json"
    try:
        score = marker_fixture(fixture, original)
        fixture_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        prepare_dependencies(artifacts, environment, arguments.bootstrap)
        chromium = cached_chromium(environment)
        if not chromium:
            raise RuntimeError("No cached Chromium found. Install Chromium with Playwright before running this smoke test.")

        run_browser(artifacts, environment, fixture, chromium)
        independent = {
            "source_full_song": verify_full_song(artifacts / "full-song-source.mid", score, 0),
            "source_section": verify_excerpt(artifacts / "section-source.mid", score),
            "restored_transposed_revision_full_song": verify_full_song(
                artifacts / "full-song-transposed.mid", score, TRANSPOSE_SEMITONES,
            ),
            "section_note_onset_range": [SECTION_START, SECTION_END],
            "transpose_semitones": TRANSPOSE_SEMITONES,
        }
        assert hashlib.sha256(fixture.read_bytes()).hexdigest() == fixture_hash, "The UI modified the imported fixture"
        assert EXAMPLE.read_bytes() == original, "The repository sample score was modified"
        evidence = {
            "entry": "real Chromium /#/workstation",
            "browser": json.loads((artifacts / "browser-evidence.json").read_text(encoding="utf-8")),
            "independent_midi": independent,
            "source_sha256": hashlib.sha256(original).hexdigest(),
        }
        (artifacts / "summary.json").write_text(
            json.dumps(evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
        )
    except Exception as error:
        (artifacts / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"段落移调烟测失败；日志、截图与 trace 保留在：{artifacts}", file=sys.stderr)
        raise
    print("段落移调烟测通过：真实试听与移调候选、确认前后源作不变、另存版本重开恢复，以及源作和移调版的全曲／选段 MIDI 校验均完成。")
    print(f"烟测产物：{artifacts}")


if __name__ == "__main__":
    main()
