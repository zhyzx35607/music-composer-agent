"""Exercise original-track MIDI downloads in a real workstation browser."""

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
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "frontend"
sys.dont_write_bytecode = True

TRACK_NAMES = ("指挥轨", "雨滴旋律", "和弦铺底", "轻节奏鼓轨")
MELODY_INDEX = 1
ACCOMPANIMENT_INDEX = 2
DRUM_INDEX = 3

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
  imported: false, empty_selection_blocked: false, multiple_track_selection: [],
  dialog_download_before_editor: false, edit_track_independent_from_download_selection: false,
  empty_selection_message: null, melody_cancelled_conductor_retained: false,
  single_track_selection: [], transpose_export_downloaded: false, downloads_separate_from_source: true,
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
  await page.goto(`${config.url}/#/workstation`, { waitUntil: 'networkidle' })
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(config.fixture)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  const panel = page.getByTestId('selected-track-midi-panel')
  const accompaniment = page.getByTestId('selected-track-midi-track-2')
  const drums = page.getByTestId('selected-track-midi-track-3')
  const melody = page.getByTestId('selected-track-midi-track-1')
  await expect(panel).toBeVisible()
  await melody.uncheck()
  await expect(accompaniment).toBeChecked()
  await expect(drums).toBeChecked()
  await downloadMidi('dialog-accompaniment-and-drums.mid', () => dialog.getByTestId('selected-track-midi-download').click())
  evidence.dialog_download_before_editor = true
  await dialog.getByRole('radio', { name: new RegExp(config.melodyName) }).check()
  await expect(melody).not.toBeChecked()
  await expect(accompaniment).toBeChecked()
  await expect(drums).toBeChecked()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
  evidence.imported = true

  await expect(panel).toBeVisible()
  await expect(melody).not.toBeChecked()
  await expect(accompaniment).toBeChecked()
  await expect(drums).toBeChecked()
  evidence.edit_track_independent_from_download_selection = true
  await page.screenshot({ path: join(config.artifacts, 'imported-workstation.png'), fullPage: true })
  evidence.screenshots.push('imported-workstation.png')

  await page.getByTestId('selected-track-midi-clear').click()
  const downloadButton = page.getByTestId('selected-track-midi-download')
  await expect(downloadButton).toBeDisabled()
  const emptyMessage = page.getByTestId('selected-track-midi-empty')
  await expect(emptyMessage).toBeVisible()
  await expect(emptyMessage).toHaveText('尚未选择声部，请至少勾选一个音乐轨道后下载。')
  evidence.empty_selection_message = await emptyMessage.innerText()
  const unexpectedDownload = page.waitForEvent('download', { timeout: 800 }).then(() => true, () => false)
  await downloadButton.evaluate(element => element.click())
  assert.equal(await unexpectedDownload, false, '清空选择后意外下载了 MIDI 文件')
  evidence.empty_selection_blocked = true
  await page.screenshot({ path: join(config.artifacts, 'empty-selection.png'), fullPage: true })
  evidence.screenshots.push('empty-selection.png')

  await page.getByTestId('selected-track-midi-select-all').click()
  await expect(melody).toBeChecked()
  await melody.uncheck()
  await drums.uncheck()
  await expect(melody).not.toBeChecked()
  await expect(accompaniment).toBeChecked()
  evidence.melody_cancelled_conductor_retained = true
  await downloadMidi('selected-accompaniment-only.mid', () => downloadButton.click())
  await page.screenshot({ path: join(config.artifacts, 'melody-cancelled.png'), fullPage: true })
  evidence.screenshots.push('melody-cancelled.png')

  await drums.check()
  await expect(accompaniment).toBeChecked()
  await expect(drums).toBeChecked()
  evidence.multiple_track_selection = [config.accompanimentName, config.drumName]
  await downloadMidi('selected-accompaniment-and-drums.mid', () => downloadButton.click())
  await page.screenshot({ path: join(config.artifacts, 'multiple-selection.png'), fullPage: true })
  evidence.screenshots.push('multiple-selection.png')

  await page.getByTestId('selected-track-midi-clear').click()
  await melody.check()
  await expect(melody).toBeChecked()
  evidence.single_track_selection = [config.melodyName]
  await downloadMidi('selected-melody-only.mid', () => downloadButton.click())
  await page.screenshot({ path: join(config.artifacts, 'single-selection.png'), fullPage: true })
  evidence.screenshots.push('single-selection.png')

  const transposePanel = page.locator('section[aria-labelledby="range-transpose-title"]')
  await expect(transposePanel).toBeVisible()
  await transposePanel.getByLabel('移调有音高轨道').selectOption({ label: config.melodyName })
  await transposePanel.getByRole('button', { name: '升高一个半音' }).click()
  await expect(transposePanel.getByLabel('自选移调半音数')).toHaveValue('1')
  await downloadMidi('transpose-regression.mid', () => transposePanel.getByRole('button', { name: '导出移调 MIDI' }).click())
  evidence.transpose_export_downloaded = true
  await page.screenshot({ path: join(config.artifacts, 'transpose-regression.png'), fullPage: true })
  evidence.screenshots.push('transpose-regression.png')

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


def variable_length(value: int) -> bytes:
    if value < 0 or value > 0x0FFFFFFF:
        raise ValueError(f"MIDI delta out of range: {value}")
    result = [value & 0x7F]
    value >>= 7
    while value:
        result.insert(0, (value & 0x7F) | 0x80)
        value >>= 7
    return bytes(result)


def meta_event(meta_type: int, payload: bytes) -> bytes:
    return bytes((0xFF, meta_type)) + variable_length(len(payload)) + payload


def make_track(events: list[tuple[int, int, bytes]]) -> bytes:
    ordered = sorted(events, key=lambda event: (event[0], event[1]))
    data = bytearray()
    previous_tick = 0
    for tick, _, event in ordered:
        data.extend(variable_length(tick - previous_tick))
        data.extend(event)
        previous_tick = tick
    data.extend(b"\x00\xff\x2f\x00")
    return b"MTrk" + len(data).to_bytes(4, "big") + data


def note_events(channel: int, notes: list[tuple[int, int, int, int]]) -> list[tuple[int, int, bytes]]:
    events: list[tuple[int, int, bytes]] = []
    for start, duration, pitch, velocity in notes:
        events.append((start, 20, bytes((0x90 | channel, pitch, velocity))))
        events.append((start + duration, 10, bytes((0x80 | channel, pitch, 0))))
    return events


def create_fixture(path: Path) -> None:
    conductor = make_track([
        (0, 0, meta_event(0x03, TRACK_NAMES[0].encode())),
        (0, 1, meta_event(0x51, (500_000).to_bytes(3, "big"))),
        (0, 2, meta_event(0x58, bytes((4, 2, 24, 8)))),
        (960, 0, meta_event(0x51, (750_000).to_bytes(3, "big"))),
        (960, 1, meta_event(0x58, bytes((3, 2, 24, 8)))),
    ])

    melody_events = [
        (0, 0, meta_event(0x03, TRACK_NAMES[MELODY_INDEX].encode())),
        (0, 1, meta_event(0x04, b"Violin")),
        (0, 2, bytes((0xC0, 40))),
    ]
    melody_events.extend(note_events(0, [
        (0, 480, 72, 92), (480, 480, 74, 88),
        (960, 480, 76, 90), (1440, 480, 77, 86),
    ]))
    melody = make_track(melody_events)

    accompaniment_events = [
        (0, 0, meta_event(0x03, TRACK_NAMES[ACCOMPANIMENT_INDEX].encode())),
        (0, 1, meta_event(0x04, b"Acoustic Grand Piano")),
        (0, 2, bytes((0xC1, 0))),
        (0, 3, bytes((0xB1, 7, 78))),
        (0, 4, bytes((0xB1, 10, 64))),
        (720, 3, bytes((0xB1, 64, 127))),
        (1440, 3, bytes((0xB1, 64, 0))),
    ]
    accompaniment_events.extend(note_events(1, [
        (0, 720, 48, 78), (0, 720, 52, 78), (0, 720, 55, 78),
        (720, 720, 48, 76), (720, 720, 53, 76), (720, 720, 57, 76),
    ]))
    accompaniment = make_track(accompaniment_events)

    drum_events = [(0, 0, meta_event(0x03, TRACK_NAMES[DRUM_INDEX].encode()))]
    drum_events.extend(note_events(9, [
        (0, 120, 36, 100), (240, 120, 42, 70), (480, 120, 38, 94),
        (720, 120, 42, 70), (960, 120, 36, 100), (1200, 120, 42, 70),
        (1440, 120, 38, 94), (1680, 120, 42, 70),
    ]))
    drums = make_track(drum_events)

    tracks = (conductor, melody, accompaniment, drums)
    header = b"MThd" + (6).to_bytes(4, "big") + (1).to_bytes(2, "big")
    header += len(tracks).to_bytes(2, "big") + (480).to_bytes(2, "big")
    path.write_bytes(header + b"".join(tracks))


def read_vlq(data: bytes, position: int, limit: int) -> tuple[int, int]:
    value = 0
    for _ in range(4):
        if position >= limit:
            raise ValueError("Truncated MIDI variable-length value")
        byte = data[position]
        position += 1
        value = (value << 7) | (byte & 0x7F)
        if byte < 0x80:
            return value, position
    raise ValueError("MIDI variable-length value exceeds four bytes")


def parse_smf(data: bytes) -> dict[str, Any]:
    if len(data) < 14 or data[:4] != b"MThd":
        raise ValueError("Not a standard MIDI file")
    header_length = int.from_bytes(data[4:8], "big")
    if header_length < 6 or 8 + header_length > len(data):
        raise ValueError("Invalid MIDI header length")
    midi_format = int.from_bytes(data[8:10], "big")
    track_count = int.from_bytes(data[10:12], "big")
    division = int.from_bytes(data[12:14], "big")
    if midi_format not in (0, 1) or not track_count or not division or division & 0x8000:
        raise ValueError("Unsupported MIDI format or division")

    tracks: list[dict[str, Any]] = []
    position = 8 + header_length
    for track_index in range(track_count):
        if position + 8 > len(data) or data[position:position + 4] != b"MTrk":
            raise ValueError(f"Missing MIDI track chunk {track_index}")
        length = int.from_bytes(data[position + 4:position + 8], "big")
        start = position + 8
        end = start + length
        if end > len(data):
            raise ValueError(f"Truncated MIDI track chunk {track_index}")
        tick = 0
        cursor = start
        running_status: int | None = None
        events: list[dict[str, Any]] = []
        order = 0
        while cursor < end:
            delta, cursor = read_vlq(data, cursor, end)
            tick += delta
            if cursor >= end:
                raise ValueError("Track ends before event status")
            first = data[cursor]
            if first & 0x80:
                status = first
                cursor += 1
            elif running_status is not None:
                status = running_status
            else:
                raise ValueError("Running status without preceding channel event")

            if status == 0xFF:
                if cursor >= end:
                    raise ValueError("Truncated MIDI meta event")
                meta_type = data[cursor]
                cursor += 1
                payload_length, cursor = read_vlq(data, cursor, end)
                payload_end = cursor + payload_length
                if payload_end > end:
                    raise ValueError("Truncated MIDI meta payload")
                payload = data[cursor:payload_end]
                cursor = payload_end
                events.append({"tick": tick, "order": order, "kind": "meta", "meta_type": meta_type, "data": payload})
                order += 1
                if meta_type == 0x2F:
                    break
                running_status = None
                continue
            if status in (0xF0, 0xF7):
                payload_length, cursor = read_vlq(data, cursor, end)
                cursor += payload_length
                if cursor > end:
                    raise ValueError("Truncated MIDI system-exclusive event")
                running_status = None
                continue
            if status >= 0xF0:
                raise ValueError(f"Unsupported MIDI system status 0x{status:02x}")

            running_status = status
            command = status >> 4
            channel = status & 0x0F
            data_length = 1 if command in (0xC, 0xD) else 2
            if cursor + data_length > end:
                raise ValueError("Truncated MIDI channel event")
            values = data[cursor:cursor + data_length]
            cursor += data_length
            kind = "channel"
            if command == 0x9 and values[1] > 0:
                kind = "on"
            elif command == 0x8 or (command == 0x9 and values[1] == 0):
                kind = "off"
            events.append({
                "tick": tick, "order": order, "kind": kind, "command": command,
                "channel": channel, "data": values,
            })
            order += 1

        name = next((event["data"].decode("utf-8", errors="replace")
                     for event in events if event["kind"] == "meta" and event["meta_type"] == 3), "")
        notes, findings = pair_notes(events)
        if findings:
            raise ValueError(f"Unpaired note events in track {track_index} ({name!r}): {findings}")
        tracks.append({"index": track_index, "name": name, "events": events, "notes": notes})
        position = end
    if position != len(data):
        raise ValueError("Unexpected data after MIDI tracks")
    return {"format": midi_format, "division": division, "tracks": tracks}


def pair_notes(events: list[dict[str, Any]]) -> tuple[list[tuple[int, int, int, int, int]], list[str]]:
    active: dict[tuple[int, int], list[tuple[int, int]]] = {}
    notes: list[tuple[int, int, int, int, int]] = []
    findings: list[str] = []
    for event in events:
        if event["kind"] == "on":
            key = (event["channel"], event["data"][0])
            active.setdefault(key, []).append((event["tick"], event["data"][1]))
        elif event["kind"] == "off":
            key = (event["channel"], event["data"][0])
            queue = active.get(key, [])
            if not queue:
                findings.append(f"unmatched note-off ch={key[0]} pitch={key[1]} tick={event['tick']}")
                continue
            start, velocity = queue.pop(0)
            notes.append((key[0], key[1], velocity, start, event["tick"]))
    for (channel, pitch), queue in active.items():
        findings.extend(f"unmatched note-on ch={channel} pitch={pitch} tick={start}" for start, _ in queue)
    return sorted(notes), findings


def named_notes(midi: dict[str, Any]) -> dict[str, list[tuple[int, int, int, int, int]]]:
    return {track["name"]: track["notes"] for track in midi["tracks"] if track["notes"]}


def global_events(midi: dict[str, Any]) -> list[tuple[int, int, bytes]]:
    global_types = {0x51, 0x54, 0x58, 0x59}
    return sorted(
        (event["tick"], event["meta_type"], event["data"])
        for track in midi["tracks"] for event in track["events"]
        if event["kind"] == "meta" and event["meta_type"] in global_types
    )


def track_named(midi: dict[str, Any], name: str) -> dict[str, Any]:
    matches = [track for track in midi["tracks"] if track["name"] == name]
    assert len(matches) == 1, f"Expected exactly one MIDI track named {name!r}, got {len(matches)}"
    return matches[0]


def track_global_events(track: dict[str, Any]) -> list[tuple[int, int, bytes]]:
    global_types = {0x51, 0x54, 0x58, 0x59}
    return sorted(
        (event["tick"], event["meta_type"], event["data"])
        for event in track["events"]
        if event["kind"] == "meta" and event["meta_type"] in global_types
    )


def track_channel_events(track: dict[str, Any]) -> list[tuple[int, int, int, bytes]]:
    return [
        (event["tick"], event["command"], event["channel"], bytes(event["data"]))
        for event in track["events"]
        if event["kind"] in {"channel", "on", "off"}
    ]


def verify_selected_export(
    source: dict[str, Any], path: Path, expected_names: set[str],
) -> dict[str, Any]:
    exported = parse_smf(path.read_bytes())
    assert (exported["format"], exported["division"]) == (source["format"], source["division"]), (
        f"{path.name}: MIDI format or tick division changed"
    )
    retained_source_tracks = [
        track for track in source["tracks"] if track["name"] == TRACK_NAMES[0] or track["name"] in expected_names
    ]
    expected_track_names = [track["name"] for track in retained_source_tracks]
    assert [track["name"] for track in exported["tracks"]] == expected_track_names, (
        f"{path.name}：导出轨道顺序或集合不符，排除轨道仍可能残留元数据或控制事件"
    )
    for original_track, exported_track in zip(retained_source_tracks, exported["tracks"], strict=True):
        assert exported_track["events"] == original_track["events"], (
            f"{path.name}：保留轨道 {original_track['name']!r} 的完整 MIDI 事件发生变化"
        )
    actual = named_notes(exported)
    expected_source = named_notes(source)
    assert set(actual) == expected_names, (
        f"{path.name}: expected note tracks {sorted(expected_names)}, got {sorted(actual)}"
    )
    assert set(expected_source) >= expected_names
    for name in expected_names:
        assert actual[name] == expected_source[name], f"{path.name}: notes changed on selected track {name!r}"
    assert global_events(exported) == global_events(source), (
        f"{path.name}: tempo, time-signature, or other global events were not preserved"
    )
    source_conductor = track_named(source, TRACK_NAMES[0])
    exported_conductor = track_named(exported, TRACK_NAMES[0])
    assert track_global_events(exported_conductor) == track_global_events(source_conductor), (
        f"{path.name}: independent conductor tempo/time-signature events changed"
    )
    assert all(
        not track_global_events(track)
        for track in exported["tracks"] if track["name"] != TRACK_NAMES[0]
    ), f"{path.name}: conductor metadata leaked into a music track"
    selected_event_checks = []
    source_tracks = {track["name"]: track for track in source["tracks"]}
    exported_tracks = {track["name"]: track for track in exported["tracks"]}
    for name in sorted(expected_names):
        original_channel_events = track_channel_events(source_tracks[name])
        assert track_channel_events(exported_tracks[name]) == original_channel_events, (
            f"{path.name}: MIDI channel events changed on selected track {name!r}"
        )
        note_channels = sorted({note[0] for note in expected_source[name]})
        note_velocities = sorted({note[2] for note in expected_source[name]})
        control_changes = sum(1 for _, command, _, _ in original_channel_events if command == 0xB)
        selected_event_checks.append({
            "track": name,
            "note_count": len(expected_source[name]),
            "note_channels": note_channels,
            "note_velocities": note_velocities,
            "channel_event_count": len(original_channel_events),
            "control_change_count": control_changes,
            "control_change_events": [
                {
                    "tick": tick,
                    "channel": channel,
                    "controller": data[0],
                    "value": data[1],
                }
                for tick, command, channel, data in original_channel_events
                if command == 0xB
            ],
            "all_channel_events_unchanged": True,
        })
        if name == TRACK_NAMES[ACCOMPANIMENT_INDEX]:
            assert control_changes > 0, f"{path.name}: accompaniment control-change events are missing"
    excluded = set(expected_source) - expected_names
    assert not (set(actual) & excluded), f"{path.name}: excluded tracks remain in exported notes"
    conductor_names = [track["name"] for track in exported["tracks"] if not track["notes"]]
    assert TRACK_NAMES[0] in conductor_names, f"{path.name}: conductor track was not retained"
    return {
        "file": path.name,
        "retained_track_names": expected_track_names,
        "all_retained_track_events_unchanged": True,
        "track_names_with_notes": sorted(actual),
        "notes_per_track": {name: len(notes) for name, notes in actual.items()},
        "excluded_tracks_absent": sorted(excluded),
        "global_events_verified": [
            {"tick": tick, "meta_type": meta_type, "payload_hex": payload.hex()}
            for tick, meta_type, payload in global_events(exported)
        ],
        "global_events_retained_on_independent_conductor": TRACK_NAMES[0],
        "selected_track_events_verified": selected_event_checks,
        "conductor_track_retained": True,
    }


def verify_transpose_regression(source: dict[str, Any], path: Path) -> dict[str, Any]:
    exported = parse_smf(path.read_bytes())
    assert (exported["format"], exported["division"]) == (source["format"], source["division"]), (
        f"{path.name}：移调导出的 MIDI 格式或时间精度发生变化"
    )
    assert [track["name"] for track in exported["tracks"]] == [track["name"] for track in source["tracks"]], (
        f"{path.name}：移调导出的完整轨道集合或顺序发生变化"
    )
    assert global_events(exported) == global_events(source), f"{path.name}：移调导出的速度或拍号事件发生变化"
    for original_track, exported_track in zip(source["tracks"], exported["tracks"], strict=True):
        original_non_note_events = [
            event for event in track_channel_events(original_track) if event[1] not in {0x8, 0x9}
        ]
        exported_non_note_events = [
            event for event in track_channel_events(exported_track) if event[1] not in {0x8, 0x9}
        ]
        assert exported_non_note_events == original_non_note_events, (
            f"{path.name}：移调导出改变了轨道 {original_track['name']!r} 的控制器或其他非音符通道事件"
        )
    actual = named_notes(exported)
    expected = named_notes(source)
    assert set(actual) == set(expected), f"{path.name}: transpose export track set changed"
    for name, original_notes in expected.items():
        offset = 1 if name == TRACK_NAMES[MELODY_INDEX] else 0
        transposed_notes = sorted(
            (channel, pitch + offset, velocity, start, end)
            for channel, pitch, velocity, start, end in original_notes
        )
        assert actual[name] == transposed_notes, f"{path.name}: transpose regression on {name!r}"
    return {
        "file": path.name,
        "track_names_with_notes": sorted(actual),
        "offsets_by_track": {name: (1 if name == TRACK_NAMES[MELODY_INDEX] else 0) for name in expected},
        "note_pitch_time_velocity_verified": True,
        "global_events_unchanged": True,
        "non_note_channel_events_unchanged": True,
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


def run_browser(temporary: Path, environment: dict[str, str], fixture: Path) -> str:
    dependencies = FRONTEND / "node_modules"
    if not (dependencies / "@playwright" / "test" / "package.json").is_file():
        raise RuntimeError("缺少前端依赖；请先运行 npm ci --prefix frontend")
    if not (dependencies / "vite" / "package.json").is_file():
        raise RuntimeError("缺少 Vite；请先运行 npm ci --prefix frontend")

    driver = temporary / "browser-driver.mjs"
    driver.write_text(BROWSER_DRIVER, encoding="utf-8")
    server_driver = temporary / "vite-server.mjs"
    server_driver.write_text(VITE_SERVER, encoding="utf-8")
    port = free_port()
    url = f"http://127.0.0.1:{port}"
    config = temporary / "browser-config.json"
    config.write_text(json.dumps({
        "frontend": str(FRONTEND), "artifacts": str(temporary), "fixture": str(fixture),
        "url": url, "chromium": cached_chromium(environment),
        "port": port, "viteCache": str(temporary / "vite-cache"),
        "melodyName": TRACK_NAMES[MELODY_INDEX], "accompanimentName": TRACK_NAMES[ACCOMPANIMENT_INDEX],
        "drumName": TRACK_NAMES[DRUM_INDEX],
    }, ensure_ascii=False), encoding="utf-8")

    logs = (temporary / "vite.log", temporary / "browser.log")
    runtime = temporary / "runtime"
    runtime.mkdir(exist_ok=True)
    server_environment = {
        **environment, "TMPDIR": str(runtime), "TMP": str(runtime), "TEMP": str(runtime),
    }
    browser_environment = {**server_environment, "TMPDIR": ".", "TMP": ".", "TEMP": "."}
    try:
        with logs[0].open("w", encoding="utf-8") as vite_log:
            server = subprocess.Popen(
                ["node", str(server_driver), str(config)],
                cwd=temporary, env=server_environment, stdout=vite_log, stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            try:
                wait_for_server(url, server)
                with logs[1].open("w", encoding="utf-8") as browser_log:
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
        for log_path in logs:
            if log_path.exists():
                content = log_path.read_text(encoding="utf-8", errors="replace")
                for original, replacement in replacements:
                    content = content.replace(original, replacement)
                log_path.write_text(content, encoding="utf-8")
    return url


def main() -> None:
    temp_root = Path(os.environ.get("TMPDIR") or tempfile.gettempdir()).resolve()
    temp_root.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix="selected-track-accompaniment-", dir=temp_root))
    fixture = temporary / "generated-four-track-fixture.mid"
    create_fixture(fixture)
    original_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
    source = parse_smf(fixture.read_bytes())
    assert len(source["tracks"]) == 4, "Generated fixture must contain four tracks"
    assert list(named_notes(source)) == [TRACK_NAMES[1], TRACK_NAMES[2], TRACK_NAMES[3]]
    source_globals = global_events(source)
    source_conductor = track_named(source, TRACK_NAMES[0])
    assert track_global_events(source_conductor) == source_globals
    assert len(source_globals) == 4 and {event[1] for event in source_globals} == {0x51, 0x58}
    assert not track_global_events(track_named(source, TRACK_NAMES[MELODY_INDEX]))

    environment = {
        **os.environ,
        "CI": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "npm_config_cache": str(temp_root / "npm-cache"),
        "NODE_COMPILE_CACHE": str(temp_root / "node-compile-cache"),
    }
    try:
        run_browser(temporary, environment, fixture)
        checks = [
            verify_selected_export(source, temporary / "selected-accompaniment-only.mid",
                                   {TRACK_NAMES[ACCOMPANIMENT_INDEX]}),
            verify_selected_export(source, temporary / "dialog-accompaniment-and-drums.mid",
                                   {TRACK_NAMES[ACCOMPANIMENT_INDEX], TRACK_NAMES[DRUM_INDEX]}),
            verify_selected_export(source, temporary / "selected-accompaniment-and-drums.mid",
                                   {TRACK_NAMES[ACCOMPANIMENT_INDEX], TRACK_NAMES[DRUM_INDEX]}),
            verify_selected_export(source, temporary / "selected-melody-only.mid", {TRACK_NAMES[MELODY_INDEX]}),
            verify_transpose_regression(source, temporary / "transpose-regression.mid"),
        ]
        current_hash = hashlib.sha256(fixture.read_bytes()).hexdigest()
        assert current_hash == original_hash, "Generated source MIDI was modified during browser test"
        browser_evidence = json.loads((temporary / "browser-evidence.json").read_text(encoding="utf-8"))
        assert browser_evidence.get("result") == "passed", "Browser evidence does not report a passing run"
        assert browser_evidence.get("empty_selection_message") == "尚未选择声部，请至少勾选一个音乐轨道后下载。"
        assert browser_evidence.get("dialog_download_before_editor") is True
        assert browser_evidence.get("edit_track_independent_from_download_selection") is True
        assert browser_evidence.get("melody_cancelled_conductor_retained") is True
        assert browser_evidence.get("downloads_separate_from_source") is True
        browser_evidence["source_sha256_before"] = original_hash
        browser_evidence["source_sha256_after"] = current_hash
        browser_evidence["source_unchanged"] = True
        (temporary / "browser-evidence.json").write_text(
            json.dumps(browser_evidence, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        summary = {
            "result": "passed",
            "entry": "real Chromium /#/workstation",
            "fixture": fixture.name,
            "source_sha256_before": original_hash,
            "source_sha256_after": current_hash,
            "source_unchanged": current_hash == original_hash,
            "source_track_names": [track["name"] for track in source["tracks"]],
            "global_events_origin": TRACK_NAMES[0],
            "global_events_origin_verified_after_melody_excluded": True,
            "source_channel_events_verified": True,
            "dialog_download_before_editor": browser_evidence["dialog_download_before_editor"],
            "edit_track_independent_from_download_selection": browser_evidence[
                "edit_track_independent_from_download_selection"
            ],
            "melody_cancelled_conductor_retained": browser_evidence["melody_cancelled_conductor_retained"],
            "empty_selection_message_verified": browser_evidence["empty_selection_message"],
            "downloads_separate_from_source": browser_evidence["downloads_separate_from_source"],
            "ui": browser_evidence,
            "independent_midi_checks": checks,
        }
        (temporary / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    except Exception as error:
        (temporary / "failure.txt").write_text(f"{type(error).__name__}: {error}\n", encoding="utf-8")
        print(f"原始轨道下载烟测失败；日志、截图与 MIDI 产物保留在：{temporary}", file=sys.stderr)
        raise

    print("原始轨道下载烟测通过：真实 Chromium 上传四轨 MIDI，验证清空禁用、伴奏与鼓多选、旋律单轨下载及移调导出回归。")
    print("标准库 MIDI 解析器确认轨道音符、全局速度／拍号变化和源文件 SHA256 未变。")
    print(f"烟测证据目录：{temporary}")


if __name__ == "__main__":
    main()
