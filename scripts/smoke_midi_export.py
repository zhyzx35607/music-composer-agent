"""Verify the workstation's top-level MIDI export in a real Chromium browser."""

from __future__ import annotations

import copy
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True

from smoke_section_export import notes_by_track, read_smf, track_name
from smoke_song_section_markers import FRONTEND, cached_chromium, free_port, stop_process, wait_for_server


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
assert.ok(executablePath && existsSync(executablePath), 'No installed Chromium found; no browser will be downloaded')
const browser = await chromium.launch({ executablePath, headless: true })
const evidence = { console_errors: [], page_errors: [], server_errors: [], downloads: [] }

try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('console', message => {
    if (message.type() === 'error') evidence.console_errors.push(message.text())
  })
  page.on('pageerror', error => evidence.page_errors.push(error.message))
  page.on('response', response => {
    if (response.status() >= 500) evidence.server_errors.push({ status: response.status(), url: response.url() })
  })
  page.on('download', file => evidence.downloads.push(file.suggestedFilename()))

  const titleButton = title => page.getByRole('button', { name: `${title} ✎`, exact: true })
  const topExport = page.getByRole('button', { name: '导出 MIDI', exact: true })
  const workstationError = page.getByRole('alert').filter({
    has: page.getByRole('button', { name: '关闭错误提示', exact: true }),
  })
  const panel = page.getByRole('region', { name: '编排歌曲段落', exact: true })
  const list = panel.getByRole('list', { name: '编曲段落实例', exact: true })
  const noNotesMessage = '当前乐曲没有可导出的音符，请先添加音符或调整编曲段落。'

  async function importScore(filename, title) {
    await page.getByRole('button', { name: '打开作品', exact: true }).click()
    await page.locator('input[aria-label="打开乐谱或版本记录"]').setInputFiles(join(config.artifacts, filename))
    if (title) await expect(titleButton(title)).toBeVisible()
  }

  async function exportMidi(artifact) {
    await expect(topExport).toHaveCount(1)
    const pending = page.waitForEvent('download')
    await topExport.click()
    const file = await pending
    assert.equal(file.suggestedFilename(), 'MIDI-export-smoke.mid')
    await file.saveAs(join(config.artifacts, artifact))
    assert.equal(await file.failure(), null)
    await expect(workstationError).toHaveCount(0)
  }

  async function expectNoDownload(message) {
    const pending = page.waitForEvent('download', { timeout: 1000 }).then(() => true, () => false)
    await topExport.click()
    await expect(workstationError).toContainText(message)
    assert.equal(await pending, false, 'An empty score or arrangement downloaded a MIDI file')
  }

  async function createSection(name, startBar, barCount) {
    if (!await panel.isVisible()) await page.getByRole('button', { name: '编曲', exact: true }).click()
    await panel.getByLabel('段落名称', { exact: true }).fill(name)
    await panel.getByLabel('起始小节', { exact: true }).fill(String(startBar))
    await panel.getByLabel('小节数', { exact: true }).fill(String(barCount))
    await panel.getByRole('button', { name: '创建段落', exact: true }).click()
  }

  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  await importScore('score.music.json', 'MIDI-export-smoke')
  await exportMidi('ordinary.mid')

  await createSection('主歌', 1, 1)
  await createSection('副歌', 2, 1)
  await createSection('尾声', 3, 2)
  await expect(list.getByRole('listitem')).toHaveCount(3)
  await list.getByRole('listitem', { name: '副歌段落实例 2', exact: true })
    .getByRole('button', { name: '将副歌上移', exact: true }).click()
  await list.getByRole('listitem', { name: '主歌段落实例 2', exact: true })
    .getByRole('button', { name: '在歌曲末尾添加主歌的关联重复', exact: true }).click()
  await expect(list.getByRole('listitem')).toHaveCount(4)
  evidence.arrangement = await list.getByRole('listitem').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')))
  assert.deepEqual(evidence.arrangement, ['副歌段落实例 1', '主歌段落实例 2', '尾声段落实例 3', '主歌段落实例 4'])
  await exportMidi('arrangement.mid')

  await importScore('score.music.json', 'MIDI-export-smoke')
  await createSection('静默段', 6, 1)
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expectNoDownload(noNotesMessage)
  evidence.silent_arrangement = 'Chinese error; no download'

  await importScore('empty.music.json', 'MIDI-empty-smoke')
  await expectNoDownload(noNotesMessage)
  evidence.empty_tracks = 'Chinese error; no download'

  await page.getByRole('button', { name: '关闭错误提示', exact: true }).click()
  await importScore('zero-tracks.music.json')
  await expect.poll(async () => await titleButton('MIDI-zero-tracks-smoke').count() > 0 ||
    await workstationError.count() > 0).toBe(true)
  if (await titleButton('MIDI-zero-tracks-smoke').count()) {
    await expectNoDownload('当前乐曲为空，请先添加或导入音轨和音符。')
    evidence.zero_track_score = 'Chinese error; no download'
  } else {
    await expect(workstationError).toContainText('Expected 1–32 tracks')
    await expect(titleButton('MIDI-empty-smoke')).toBeVisible()
    await expectNoDownload(noNotesMessage)
    evidence.zero_track_score = 'Import rejects zero tracks; zero-track export state is unreachable through UI'
  }

  assert.deepEqual(evidence.downloads, ['MIDI-export-smoke.mid', 'MIDI-export-smoke.mid'])
  assert.deepEqual(evidence.console_errors, [], 'Browser console.error occurred')
  assert.deepEqual(evidence.page_errors, [], 'An uncaught browser exception occurred')
  assert.deepEqual(evidence.server_errors, [], 'An HTTP 5xx response occurred')
  evidence.result = 'passed'
} catch (error) {
  evidence.result = 'failed'
  evidence.error = error.stack ?? String(error)
  throw error
} finally {
  try {
    await browser.close()
  } finally {
    await writeFile(join(config.artifacts, 'browser-evidence.json'), JSON.stringify(evidence, null, 2))
  }
}
"""


def score_fixture() -> dict:
    specifications = [
        ("Lead", 2, 73, [
            (60, 0, 0.5, 63), (64, 1.25, 0.5, 91), (67, 3.25, 0.75, 82),
            (69, 5.5, 1, 104), (72, 6.75, 1.5, 99), (74, 9.125, 0.625, 78),
        ]),
        ("Bass", 4, 32, [(36, 0, 1.5, 74), (43, 3, 2.5, 89), (48, 6.25, 2, 68), (41, 9, 1.75, 86)]),
        ("Drums", 9, 0, [
            (36, 0, 0.125, 110), (42, 1, 0.125, 54), (38, 3.5, 0.25, 101),
            (42, 5.75, 0.125, 62), (36, 6, 0.125, 107), (46, 9.5, 0.25, 66),
        ]),
        ("Silent Pad", 6, 48, []),
    ]
    return {
        "version": "1.0", "title": "MIDI-export-smoke", "tempo_bpm": 96,
        "time_signature": "6/8", "ticks_per_beat": 480, "total_beats": 18,
        "tracks": [{
            "name": name, "channel": channel, "program": program, "is_drum": channel == 9,
            "notes": [{"pitch": pitch, "start": start, "duration": duration, "velocity": velocity}
                      for pitch, start, duration, velocity in notes],
        } for name, channel, program, notes in specifications],
    }


def expected_notes(score: dict, sections: list[tuple[int, int]]) -> list[list[tuple[int, int, int, int, int]]]:
    expected = [[]]
    for track in score["tracks"]:
        track_notes = []
        offset = 0
        for section_start, section_end in sections:
            for note in track["notes"]:
                start = max(note["start"], section_start)
                end = min(note["start"] + note["duration"], section_end)
                if end > start:
                    track_notes.append((track["channel"], note["pitch"], note["velocity"],
                                        round((offset + start - section_start) * 480),
                                        round((offset + end - section_start) * 480)))
            offset += section_end - section_start
        expected.append(sorted(track_notes))
    return expected


def verify_midi(path: Path, score: dict, sections: list[tuple[int, int]]) -> dict:
    raw = path.read_bytes()
    track_count = len(score["tracks"]) + 1
    assert len(raw) >= 14 and struct.unpack(">4sIHHH", raw[:14]) == (b"MThd", 6, 1, track_count, 480), "Invalid SMF header"
    cursor = 14
    for track_index in range(track_count):
        assert raw[cursor:cursor + 4] == b"MTrk", f"Missing track chunk {track_index}"
        length = struct.unpack(">I", raw[cursor + 4:cursor + 8])[0]
        body = raw[cursor + 8:cursor + 8 + length]
        assert len(body) == length and body.endswith(b"\xff\x2f\x00"), "Missing actual end-of-track bytes"
        assert body.count(b"\xff\x2f\x00") == 1, "Duplicate end-of-track event"
        cursor += 8 + length
    assert cursor == len(raw), "Unexpected bytes after the declared MIDI tracks"

    midi = read_smf(raw)
    assert (midi.format, midi.division, len(midi.tracks)) == (1, 480, track_count)
    assert [track_name(track) for track in midi.tracks] == [score["title"], *[track["name"] for track in score["tracks"]]]
    for meta_type, payload in ((0x51, (625000).to_bytes(3, "big")), (0x58, bytes((6, 3, 24, 8)))):
        observed = [(track_index, event.tick, event.payload)
                    for track_index, track in enumerate(midi.tracks) for event in track.events
                    if event.kind == "meta" and event.meta_type == meta_type]
        assert observed == [(0, 0, payload)], f"Incorrect tempo/meter metadata: {observed}"
    expected = expected_notes(score, sections)
    actual = notes_by_track(midi)
    for track_index, (actual_notes, wanted_notes) in enumerate(zip(actual, expected, strict=True)):
        assert actual_notes == wanted_notes, f"{path.name} track {track_index} note mismatch: {actual_notes} != {wanted_notes}"
    total_ticks = sum(end - start for start, end in sections) * 480
    for track in midi.tracks:
        endings = [event.tick for event in track.events if event.kind == "meta" and event.meta_type == 0x2F]
        assert endings == [total_ticks], f"{path.name}: track lost trailing silence: {endings} != {[total_ticks]}"
    for track, source in zip(midi.tracks[1:], score["tracks"], strict=True):
        programs = [(event.tick, event.status & 15, event.data[0]) for event in track.events
                    if event.kind == "midi" and event.status & 0xF0 == 0xC0]
        assert programs == ([] if source["is_drum"] else [(0, source["channel"], source["program"])])
    assert actual[3] and all(note[0] == 9 for note in actual[3]), "Drums did not retain MIDI channel 10"
    assert actual[4] == [], "The empty track was not retained"
    assert max(note[4] for track in actual for note in track) < total_ticks, "Fixture must exercise an audible tail of silence"
    return {"file": path.name, "tracks": track_count, "notes": sum(map(len, actual)), "end_tick": total_ticks,
            "tempo_bpm": 96, "time_signature": "6/8", "division": 480}


def run_browser(temporary: Path, environment: dict[str, str]) -> None:
    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    port = free_port()
    url = f"http://127.0.0.1:{port}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({"frontend": str(FRONTEND), "artifacts": str(temporary), "url": url,
                                  "chromium": cached_chromium(environment)}), encoding="utf-8")
    with (temporary / "vite.log").open("w", encoding="utf-8") as vite_log:
        server = subprocess.Popen(["node", str(FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"),
                                   "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
                                  cwd=FRONTEND, env=environment, stdout=vite_log,
                                  stderr=subprocess.STDOUT, start_new_session=True)
        try:
            wait_for_server(url, server)
            with (temporary / "browser.log").open("w", encoding="utf-8") as browser_log:
                browser_environment = {**environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
                browser = subprocess.Popen(["node", str(driver), str(config)], cwd=temporary, env=browser_environment,
                                           stdout=browser_log, stderr=subprocess.STDOUT, start_new_session=True)
                try:
                    browser.wait(timeout=180)
                    if browser.returncode:
                        raise subprocess.CalledProcessError(browser.returncode, browser.args)
                finally:
                    stop_process(browser)
        finally:
            stop_process(server)


def main() -> None:
    for dependency in ("@playwright/test/package.json", "vite/bin/vite.js"):
        if not (FRONTEND / "node_modules" / dependency).is_file():
            raise RuntimeError("请先运行 npm ci --prefix frontend；此冒烟脚本不会安装依赖或浏览器。")
    if not shutil.which("node"):
        raise RuntimeError("需要安装 Node.js 才能运行 Vite 和 Playwright。")
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="midi-export-smoke-", dir=temp_root) as directory:
        temporary = Path(directory)
        environment = {**os.environ, "CI": "1", "TMPDIR": directory, "TMP": directory, "TEMP": directory,
                       "NODE_COMPILE_CACHE": str(temporary / "node-cache"), "PYTHONDONTWRITEBYTECODE": "1"}
        score = score_fixture()
        empty = copy.deepcopy(score)
        empty["title"] = "MIDI-empty-smoke"
        for track in empty["tracks"]:
            track["notes"] = []
        zero_tracks = {**empty, "title": "MIDI-zero-tracks-smoke", "tracks": []}
        for filename, fixture in (("score.music.json", score), ("empty.music.json", empty),
                                  ("zero-tracks.music.json", zero_tracks)):
            (temporary / filename).write_text(json.dumps(fixture), encoding="utf-8")
        try:
            run_browser(temporary, environment)
            result = {
                "ordinary": verify_midi(temporary / "ordinary.mid", score, [(0, 18)]),
                "arrangement": verify_midi(temporary / "arrangement.mid", score, [(3, 6), (0, 3), (6, 12), (0, 3)]),
                "browser": json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8")),
            }
        except Exception:
            for filename in ("browser.log", "browser-evidence.json", "vite.log"):
                log = temporary / filename
                if log.is_file():
                    print(f"--- {filename} ---\n{log.read_text(encoding='utf-8')}", file=sys.stderr)
            raise
        print("MIDI 导出烟测通过：真实顶栏导出、B/A/C/A 编排、逐音符与空状态校验通过；临时文件已清理。")
        print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
