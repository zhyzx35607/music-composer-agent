#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND="$ROOT/frontend"
SOURCE_MIDI="$ROOT/examples/range_transpose/after-rain.mid"
ARTIFACT_DIR="$(mktemp -d "${TMPDIR:-/tmp}/smoke-transpose-song.XXXXXX")"
REPORT_PATH="$ARTIFACT_DIR/report.json"
TRACE_PATH="$ARTIFACT_DIR/playwright-trace.zip"
VITE_LOG="$ARTIFACT_DIR/vite.log"
VITE_PID=""
PORT=""

write_preflight_report() {
  local status="$1"
  local message="$2"
  if command -v node >/dev/null 2>&1; then
    node --input-type=module - "$REPORT_PATH" "$status" "$message" "$TRACE_PATH" <<'NODE'
const fs = await import('node:fs/promises')
const [reportPath, status, message, tracePath] = process.argv.slice(2)
await fs.writeFile(reportPath, `${JSON.stringify({
  status,
  message,
  artifacts: { report: reportPath, trace: tracePath, traceCreated: false },
}, null, 2)}\n`)
NODE
  else
    printf '{"status":"%s","message":"%s","traceCreated":false}\n' "$status" "$message" > "$REPORT_PATH"
  fi
}

fail_preflight() {
  local message="$1"
  write_preflight_report "preflight_failed" "$message"
  printf 'Smoke preflight failed: %s\nArtifacts: %s\n' "$message" "$ARTIFACT_DIR" >&2
  exit 1
}

for tool in node npm curl; do
  command -v "$tool" >/dev/null 2>&1 || fail_preflight "Required command '$tool' is unavailable; no dependencies were installed."
done

[[ -f "$SOURCE_MIDI" ]] || fail_preflight "Example MIDI is missing: $SOURCE_MIDI"

if ! (cd "$FRONTEND" && node --input-type=module <<'NODE'
import fs from 'node:fs/promises'
import { constants } from 'node:fs'

try {
  await import('@playwright/test')
  await import('vite')
  const { chromium } = await import('@playwright/test')
  const executable = chromium.executablePath()
  await fs.access(executable, constants.X_OK)
  console.log(executable)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
NODE
); then
  fail_preflight "frontend Playwright, Vite, or its configured Chromium executable is unavailable; install nothing and provision them before retrying."
fi

cleanup() {
  if [[ -n "$VITE_PID" ]] && kill -0 "$VITE_PID" 2>/dev/null; then
    kill "$VITE_PID" 2>/dev/null || true
    wait "$VITE_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

PORT="$(node --input-type=module <<'NODE'
import net from 'node:net'

const server = net.createServer()
server.listen(0, '127.0.0.1', () => {
  console.log(server.address().port)
  server.close()
})
NODE
)"
BASE_URL="http://127.0.0.1:$PORT"

cd "$FRONTEND"
node ./node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$PORT" --strictPort >"$VITE_LOG" 2>&1 &
VITE_PID=$!

ready=0
attempt=0
while (( attempt < 60 )); do
  if ! kill -0 "$VITE_PID" 2>/dev/null; then
    write_preflight_report "server_failed" "Vite exited before becoming ready; see vite.log."
    printf 'Vite failed to start. Artifacts: %s\n' "$ARTIFACT_DIR" >&2
    exit 1
  fi
  if curl -fsS "$BASE_URL/" >/dev/null; then
    ready=1
    break
  fi
  sleep 1
  ((attempt += 1))
done

if (( ready == 0 )); then
  write_preflight_report "server_failed" "Vite did not become ready within 60 seconds; see vite.log."
  printf 'Vite readiness timed out. Artifacts: %s\n' "$ARTIFACT_DIR" >&2
  exit 1
fi

export SMOKE_ROOT="$ROOT"
export SMOKE_ARTIFACT_DIR="$ARTIFACT_DIR"
export SMOKE_SOURCE_MIDI="$SOURCE_MIDI"
export SMOKE_REPORT_PATH="$REPORT_PATH"
export SMOKE_TRACE_PATH="$TRACE_PATH"
export SMOKE_VITE_LOG="$VITE_LOG"
export SMOKE_BASE_URL="$BASE_URL"

node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'

const artifactDir = process.env.SMOKE_ARTIFACT_DIR
const reportPath = process.env.SMOKE_REPORT_PATH
const tracePath = process.env.SMOKE_TRACE_PATH
const sourcePath = process.env.SMOKE_SOURCE_MIDI
const basePath = `${artifactDir}/baseline.mid`
const rollbackPath = `${artifactDir}/after-preview-undo.mid`
const transposedPath = `${artifactDir}/after-plus-one-semitone.mid`
const screenshotPath = `${artifactDir}/failure.png`
const report = {
  status: 'running',
  sourceMidi: sourcePath,
  startedAt: new Date().toISOString(),
  artifacts: {
    directory: artifactDir,
    baselineMidi: basePath,
    rollbackMidi: rollbackPath,
    transposedMidi: transposedPath,
    trace: tracePath,
    screenshot: screenshotPath,
    viteLog: process.env.SMOKE_VITE_LOG,
    report: reportPath,
    traceCreated: false,
  },
  checks: {},
  runtimeErrors: { console: [], page: [], http5xx: [] },
}

function variableLength(bytes, cursor, end) {
  let value = 0
  for (let count = 0; count < 4; count++) {
    assert.ok(cursor.offset < end, 'Truncated MIDI variable-length value')
    const byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return value
  }
  throw new Error('Invalid MIDI variable-length value')
}

function inspectMidi(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd', 'Export must be a Standard MIDI File')
  const headerLength = bytes.readUInt32BE(4)
  assert.ok(headerLength >= 6 && 8 + headerLength <= bytes.length, 'Invalid MIDI header')
  const format = bytes.readUInt16BE(8)
  const trackCount = bytes.readUInt16BE(10)
  const division = bytes.readUInt16BE(12)
  assert.equal(division & 0x8000, 0, 'SMPTE timing is not supported by this smoke check')
  let offset = 8 + headerLength
  const tracks = []

  for (let index = 0; index < trackCount; index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk', `Missing MIDI track ${index}`)
    const length = bytes.readUInt32BE(offset + 4)
    const start = offset + 8
    const end = start + length
    assert.ok(end <= bytes.length, `Truncated MIDI track ${index}`)
    const cursor = { offset: start }
    const active = new Map()
    const track = { name: '', notes: [] }
    let tick = 0
    let runningStatus = 0

    while (cursor.offset < end) {
      tick += variableLength(bytes, cursor, end)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        if (status < 0xf0) runningStatus = status
        else runningStatus = 0
      } else {
        assert.ok(runningStatus, `Missing running status in track ${index}`)
        status = runningStatus
      }

      if (status === 0xff) {
        assert.ok(cursor.offset < end, 'Truncated MIDI meta event')
        const type = bytes[cursor.offset++]
        const size = variableLength(bytes, cursor, end)
        assert.ok(cursor.offset + size <= end, 'MIDI meta event exceeds track')
        if (type === 3) track.name = bytes.toString('utf8', cursor.offset, cursor.offset + size)
        cursor.offset += size
        if (type === 0x2f) break
        continue
      }

      if (status === 0xf0 || status === 0xf7) {
        const size = variableLength(bytes, cursor, end)
        assert.ok(cursor.offset + size <= end, 'MIDI SysEx event exceeds track')
        cursor.offset += size
        continue
      }

      const command = status >> 4
      const channel = status & 0x0f
      const dataLength = command === 0xc || command === 0xd ? 1 : 2
      assert.ok(cursor.offset + dataLength <= end, 'Truncated MIDI channel event')
      const pitch = bytes[cursor.offset++]
      const velocity = dataLength === 1 ? 0 : bytes[cursor.offset++]
      const isNoteOn = command === 9 && velocity > 0
      const isNoteOff = command === 8 || (command === 9 && velocity === 0)
      if (isNoteOn || isNoteOff) {
        const key = `${channel}:${pitch}`
        const openNotes = active.get(key) ?? []
        if (isNoteOn) {
          openNotes.push({ channel, pitch, velocity, start: tick })
        } else {
          const open = openNotes.shift()
          if (open) track.notes.push({ ...open, end: tick })
        }
        active.set(key, openNotes)
      }
    }

    for (const [key, openNotes] of active) {
      assert.equal(openNotes.length, 0, `Unclosed note(s) ${key} in MIDI track ${index}`)
    }
    track.notes.sort(compareNotes)
    tracks.push(track)
    offset = end
  }

  assert.equal(offset, bytes.length, 'Unexpected bytes after MIDI tracks')
  return { format, division, tracks }
}

function compareNotes(left, right) {
  return left.start - right.start || left.end - right.end || left.channel - right.channel ||
    left.pitch - right.pitch || left.velocity - right.velocity
}

function musicalSnapshot(midi) {
  return {
    format: midi.format,
    division: midi.division,
    tracks: midi.tracks.map(track => ({
      name: track.name,
      notes: track.notes.map(note => [note.channel, note.pitch, note.velocity, note.start, note.end]),
    })),
  }
}

async function exportMidi(page, destination) {
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 MIDI', exact: true }).click()
  const download = await downloadPromise
  await download.saveAs(destination)
  return download.suggestedFilename()
}

let browser
let context
let page
let tracingStarted = false
let failure

try {
  browser = await chromium.launch({ headless: true })
  context = await browser.newContext({ acceptDownloads: true })
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false })
  tracingStarted = true
  page = await context.newPage()
  page.setDefaultTimeout(15_000)
  page.on('console', message => {
    if (message.type() === 'error') report.runtimeErrors.console.push(message.text())
  })
  page.on('pageerror', error => report.runtimeErrors.page.push(error.message))
  page.on('response', response => {
    if (response.status() >= 500) {
      report.runtimeErrors.http5xx.push({ status: response.status(), url: response.url() })
    }
  })
  await page.addInitScript(() => {
    localStorage.clear()
    window.__transposeAudioStarts = 0
    const originalStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__transposeAudioStarts++
      return Reflect.apply(originalStart, this, args)
    }
  })

  await page.goto(`${process.env.SMOKE_BASE_URL}/#/workstation`)
  await page.getByLabel('选择要导入的 MIDI 文件').setInputFiles(sourcePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  const melodyChoice = dialog.getByRole('radio', { name: /雨天散步.*旋律/ })
  await melodyChoice.check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道', exact: true }).click()
  await expect(dialog).toHaveCount(0)

  const panel = page.getByTestId('work-transpose-panel')
  await expect(panel).toBeVisible()
  await panel.getByLabel('转调范围').selectOption('all')
  await panel.getByLabel('转调方式').selectOption({ label: '按半音调整' })
  await panel.getByLabel('转调半音数').fill('0')
  await panel.getByRole('button', { name: '升高一个半音', exact: true }).click()
  await expect(panel.getByLabel('转调半音数')).toHaveValue('1')

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  report.artifacts.baselineFilename = await exportMidi(page, basePath)
  const baselineBytes = await fs.readFile(basePath)
  const baseline = inspectMidi(baselineBytes)
  assert.ok(baseline.tracks.some(track => /雨天散步.*旋律/.test(track.name)), 'Export must contain the selected melody track')
  report.checks.baselineMidi = {
    bytes: baselineBytes.length,
    tracks: baseline.tracks.length,
    notes: baseline.tracks.reduce((count, track) => count + track.notes.length, 0),
    melodyTrack: baseline.tracks.find(track => /雨天散步.*旋律/.test(track.name)).name,
  }

  const startsBefore = await page.evaluate(() => window.__transposeAudioStarts)
  await panel.getByRole('button', { name: '试听转调结果', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__transposeAudioStarts)).toBeGreaterThan(startsBefore)
  const startsAfterPreview = await page.evaluate(() => window.__transposeAudioStarts)
  await panel.getByRole('button', { name: '撤销预览', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  report.artifacts.rollbackFilename = await exportMidi(page, rollbackPath)
  const rollbackBytes = await fs.readFile(rollbackPath)
  assert.deepEqual(rollbackBytes, baselineBytes, 'Export after audition rollback must match the baseline MIDI byte-for-byte')
  report.checks.auditionRollback = {
    audioSourcesStarted: startsAfterPreview - startsBefore,
    exportedMidiMatchesBaselineByteForByte: true,
  }

  const startsBeforeAppliedPreview = await page.evaluate(() => window.__transposeAudioStarts)
  await panel.getByRole('button', { name: '试听转调结果', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__transposeAudioStarts)).toBeGreaterThan(startsBeforeAppliedPreview)
  await panel.getByRole('button', { name: '确认并应用转调', exact: true }).click()
  await expect(page.getByRole('button', { name: '暂停播放', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  report.artifacts.transposedFilename = await exportMidi(page, transposedPath)

  const transposed = inspectMidi(await fs.readFile(transposedPath))
  const beforeSnapshot = musicalSnapshot(baseline)
  const afterSnapshot = musicalSnapshot(transposed)
  assert.equal(afterSnapshot.format, beforeSnapshot.format, 'Transposition must preserve MIDI format')
  assert.equal(afterSnapshot.division, beforeSnapshot.division, 'Transposition must preserve MIDI timing division')
  assert.equal(afterSnapshot.tracks.length, beforeSnapshot.tracks.length, 'Transposition must preserve track count')
  let pitchedNotes = 0
  let drumNotes = 0
  for (let trackIndex = 0; trackIndex < beforeSnapshot.tracks.length; trackIndex++) {
    const beforeTrack = beforeSnapshot.tracks[trackIndex]
    const afterTrack = afterSnapshot.tracks[trackIndex]
    assert.equal(afterTrack.name, beforeTrack.name, `Transposition must preserve track ${trackIndex} name`)
    const expectedNotes = beforeTrack.notes.map(([channel, pitch, velocity, start, end]) => {
      if (channel === 9) {
        drumNotes++
        return [channel, pitch, velocity, start, end]
      }
      pitchedNotes++
      return [channel, pitch + 1, velocity, start, end]
    }).sort((left, right) => left[3] - right[3] || left[4] - right[4] || left[0] - right[0] || left[1] - right[1] || left[2] - right[2])
    assert.deepEqual(afterTrack.notes, expectedNotes, `Transposition must raise pitched notes and preserve drum notes/timing/velocity in track ${trackIndex}`)
  }
  assert.ok(pitchedNotes > 0, 'MIDI must contain pitched notes to validate the transposition')
  assert.deepEqual(report.runtimeErrors, { console: [], page: [], http5xx: [] }, 'Browser run must have no console errors, page errors, or HTTP 5xx responses')
  report.checks.transposition = {
    semitones: 1,
    pitchedNotesRaised: pitchedNotes,
    drumNotesUnchanged: drumNotes,
    timingVelocityAndTracksPreserved: true,
  }
  report.checks.runtimeErrors = report.runtimeErrors
  report.status = 'passed'
} catch (error) {
  failure = error
  report.status = 'failed'
  report.error = error instanceof Error ? { message: error.message, stack: error.stack } : String(error)
  if (page) {
    try { await page.screenshot({ path: screenshotPath, fullPage: true }) } catch {}
  }
} finally {
  if (tracingStarted) {
    try {
      await context.tracing.stop({ path: tracePath })
      report.artifacts.traceCreated = true
    } catch (error) {
      report.traceError = error instanceof Error ? error.message : String(error)
      if (!failure) {
        failure = error
        report.status = 'failed'
      }
    }
  }
  if (context) await context.close().catch(() => {})
  if (browser) await browser.close().catch(() => {})
  report.finishedAt = new Date().toISOString()
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`)
}

if (failure) {
  console.error(`Smoke failed: ${failure instanceof Error ? failure.message : String(failure)}`)
  console.error(`Report: ${reportPath}`)
  console.error(`Trace: ${tracePath}`)
  process.exitCode = 1
} else {
  console.log('Smoke passed: audition rollback is unchanged; whole-song +1 semitone preserves timing, velocity, and drums.')
  console.log(`Artifacts: ${artifactDir}`)
}
NODE
