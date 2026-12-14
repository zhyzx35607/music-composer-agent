#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
frontend_dir="$repo_root/frontend"
tmp_root="${TMPDIR:-/tmp}"
run_dir="$(mktemp -d "${tmp_root%/}/bar-loop-export-smoke.XXXXXX")"
artifact_dir="$run_dir/artifacts"
server_log="$run_dir/vite.log"
mkdir -p "$artifact_dir"

if [[ ! -x "$frontend_dir/node_modules/.bin/vite" ]]; then
  echo "Vite dependencies are missing; install frontend dependencies first." >&2
  exit 1
fi

chromium="${CHROMIUM_EXECUTABLE:-}"
if [[ -z "$chromium" ]]; then
  browser_cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
  for candidate in "$browser_cache"/chromium-*/chrome-linux64/chrome "$browser_cache"/chromium-*/chrome-linux/chrome; do
    if [[ -x "$candidate" ]]; then chromium="$candidate"; fi
  done
fi
if [[ -z "$chromium" || ! -x "$chromium" ]]; then
  echo "No cached Chromium executable found. Set CHROMIUM_EXECUTABLE to a cached browser; this script never installs one." >&2
  exit 1
fi

port="${SMOKE_PORT:-}"
if [[ -z "$port" ]]; then
  port="$(node -e 'const net = require("node:net"); const server = net.createServer(); server.listen(0, "127.0.0.1", () => { console.log(server.address().port); server.close(); });')"
fi
base_url="http://127.0.0.1:$port"
vite_pid=""
cleanup() {
  if [[ -n "$vite_pid" ]]; then
    kill "$vite_pid" 2>/dev/null || true
    wait "$vite_pid" 2>/dev/null || true
  fi
  rm -f "$server_log"
}
trap cleanup EXIT

cd "$frontend_dir"
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "$port" --strictPort >"$server_log" 2>&1 &
vite_pid=$!
ready=0
for _ in $(seq 1 120); do
  if curl -fsS "$base_url" >/dev/null 2>&1; then
    ready=1
    break
  fi
  if ! kill -0 "$vite_pid" 2>/dev/null; then break; fi
  sleep 0.25
done
if [[ "$ready" != 1 ]]; then
  echo "Vite did not become ready at $base_url" >&2
  cat "$server_log" >&2
  exit 1
fi

CHROMIUM_EXECUTABLE="$chromium" BASE_URL="$base_url" ARTIFACT_DIR="$artifact_dir" node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from '@playwright/test'

const baseUrl = process.env.BASE_URL
const artifactDir = process.env.ARTIFACT_DIR
await mkdir(artifactDir, { recursive: true })

function readVariable(bytes, cursor, end) {
  let value = 0
  for (let count = 0; count < 4; count++) {
    assert.ok(cursor.offset < end, 'Unexpected end of MIDI variable-length value')
    const byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
    if (!(byte & 0x80)) return value
  }
  throw new Error('Invalid MIDI variable-length value')
}

function inspectMidi(bytes) {
  const read16 = offset => bytes.readUInt16BE(offset)
  const read32 = offset => bytes.readUInt32BE(offset)
  assert.ok(bytes.length >= 14, 'MIDI file is too short')
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const headerSize = read32(4)
  assert.ok(headerSize >= 6 && 8 + headerSize <= bytes.length, 'Invalid MIDI header length')
  const midi = { format: read16(8), division: read16(12), tracks: [] }
  const trackCount = read16(10)
  let offset = 8 + headerSize

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk', `Missing MIDI track ${trackIndex}`)
    const dataStart = offset + 8
    const end = dataStart + read32(offset + 4)
    assert.ok(end <= bytes.length, `Truncated MIDI track ${trackIndex}`)
    const cursor = { offset: dataStart }
    const track = { name: '', notes: [], tempos: [], meters: [], programs: [], endTick: null }
    const activeNotes = new Map()
    let tick = 0
    let runningStatus = 0

    while (cursor.offset < end) {
      tick += readVariable(bytes, cursor, end)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        if (status < 0xf0) runningStatus = status
      } else {
        assert.ok(runningStatus, 'MIDI channel event has no running status')
        status = runningStatus
      }

      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const size = readVariable(bytes, cursor, end)
        assert.ok(cursor.offset + size <= end, 'MIDI meta event exceeds its track')
        const payload = bytes.subarray(cursor.offset, cursor.offset + size)
        cursor.offset += size
        if (type === 0x03) track.name = payload.toString('utf8')
        if (type === 0x51 && size === 3) track.tempos.push({ tick, microsecondsPerBeat: payload.readUIntBE(0, 3) })
        if (type === 0x58 && size >= 2) track.meters.push({ tick, value: `${payload[0]}/${2 ** payload[1]}` })
        if (type === 0x2f) track.endTick = tick
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        const size = readVariable(bytes, cursor, end)
        assert.ok(cursor.offset + size <= end, 'MIDI system event exceeds its track')
        cursor.offset += size
        runningStatus = 0
        continue
      }

      const kind = status & 0xf0
      const channel = status & 0x0f
      const first = bytes[cursor.offset++]
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[cursor.offset++]
      assert.ok(cursor.offset <= end, 'Truncated MIDI channel event')
      if (kind === 0xc0) {
        track.programs.push({ tick, channel, program: first })
        continue
      }
      if (kind !== 0x80 && kind !== 0x90) continue
      const key = `${channel}:${first}`
      const queue = activeNotes.get(key) ?? []
      if (kind === 0x90 && second > 0) queue.push({ tick, pitch: first, velocity: second, channel })
      else {
        const started = queue.shift()
        assert.ok(started, `Unmatched MIDI note-off for channel ${channel}, pitch ${first}`)
        track.notes.push({ ...started, endTick: tick, duration: tick - started.tick })
      }
      activeNotes.set(key, queue)
    }

    assert.ok([...activeNotes.values()].every(queue => queue.length === 0), `Unclosed MIDI note in track ${trackIndex}`)
    track.notes.sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
    midi.tracks.push(track)
    offset = end
  }
  assert.equal(offset, bytes.length, 'Unexpected trailing data after MIDI tracks')
  return midi
}

function assertSongMidi(midi, { endTick, beats, noteCounts }) {
  assert.equal(midi.format, 1, 'Expected a type-1 MIDI file')
  assert.equal(midi.division, 480, 'Expected 480 ticks per beat')
  assert.equal(endTick / midi.division, beats, 'Unexpected MIDI duration in beats')
  assert.deepEqual(midi.tracks.map(track => track.name), ['Afterglow', 'Lead', 'Keys', 'Bass', 'Kit'])

  const tempoEvents = midi.tracks.flatMap(track => track.tempos)
  assert.equal(tempoEvents.length, 1, 'Expected one tempo event')
  assert.equal(tempoEvents[0].tick, 0, 'Tempo event should start at tick zero')
  assert.ok(Math.abs(60_000_000 / tempoEvents[0].microsecondsPerBeat - 104) < 0.01, 'Expected 104 BPM')
  const meterEvents = midi.tracks.flatMap(track => track.meters)
  assert.equal(meterEvents.length, 1, 'Expected one time-signature event')
  assert.deepEqual(meterEvents[0], { tick: 0, value: '4/4' })

  const musicalTracks = midi.tracks.slice(1)
  assert.deepEqual(musicalTracks.map(track => track.notes.length), noteCounts)
  assert.deepEqual(musicalTracks.map(track => track.programs[0]?.program), [0, 4, 38, undefined])
  for (const track of midi.tracks) assert.equal(track.endTick, endTick, `${track.name} track end tick`)
  for (const track of musicalTracks) {
    assert.ok(track.notes.length > 0, `${track.name} should contain notes`)
    assert.equal(Math.min(...track.notes.map(note => note.tick)), 0, `${track.name} should begin at tick zero`)
    assert.ok(track.notes.every(note => note.duration > 0 && note.tick >= 0 && note.endTick <= endTick),
      `${track.name} notes must stay within the exported range`)
  }
}

async function waitFor(check, description, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`Timed out waiting for ${description}`)
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true })
const pageErrors = []
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  page.on('pageerror', error => pageErrors.push(error.message))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('barLoopSmokeInitialized')) return
    localStorage.clear()
    sessionStorage.clear()
    sessionStorage.setItem('barLoopSmokeInitialized', 'true')
  })
  await page.goto(`${baseUrl}/#/workstation`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(async () => {
    const { demoScore } = await import('/src/daw/score.ts')
    const score = demoScore()
    score.tracks[0].notes.find(note => note.start === 7.25).duration = 1.25
    score.tracks[0].notes.find(note => note.start === 15.25).duration = 1.25
    localStorage.setItem('composer-v2.project', JSON.stringify({ score, selected_track: 0 }))
  })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()

  const startInput = page.getByTestId('bar-loop-start')
  const endInput = page.getByTestId('bar-loop-end')
  await startInput.fill('3')
  await endInput.fill('4')
  assert.equal(await startInput.inputValue(), '3')
  assert.equal(await endInput.inputValue(), '4')
  const loopToggle = page.getByTestId('bar-loop-toggle')
  await loopToggle.click()
  assert.equal(await loopToggle.getAttribute('aria-pressed'), 'true')

  await page.getByRole('button', { name: '播放作品', exact: true }).click()
  const wrapCounter = page.getByTestId('bar-loop-wraps')
  await waitFor(async () => Number((await wrapCounter.textContent())?.match(/\d+/)?.[0] ?? 0) > 0,
    'the playback loop counter to advance')
  await page.getByTestId('bar-loop-panel').locator('xpath=..').screenshot({
    path: path.join(artifactDir, 'bar-loop-playback.png'),
  })

  const [rangeDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('bar-loop-export').click(),
  ])
  const rangePath = path.join(artifactDir, 'bars-3-4.mid')
  await rangeDownload.saveAs(rangePath)
  const rangeMidi = inspectMidi(await readFile(rangePath))
  assertSongMidi(rangeMidi, { endTick: 3_840, beats: 8, noteCounts: [9, 8, 4, 24] })
  const leadRangeNotes = rangeMidi.tracks[1].notes
  assert.ok(leadRangeNotes.some(note => note.pitch === 79 && note.tick === 0 && note.duration === 240),
    'A note crossing the selected start bar should be clipped and shifted to tick zero')
  assert.ok(leadRangeNotes.some(note => note.pitch === 67 && note.tick === 3_480 && note.endTick === 3_840),
    'A note crossing the selected end bar should be clipped at the MIDI track end')

  await page.getByTestId('bar-loop-reset').click()
  assert.equal(await loopToggle.getAttribute('aria-pressed'), 'false', 'Reset should turn looping off')
  assert.match((await wrapCounter.textContent()) ?? '', /已循环\s*0\s*次/, 'Reset should clear the wrap counter')
  await page.getByRole('button', { name: '暂停播放', exact: true }).waitFor({ state: 'visible' })

  const [fullDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).first().click(),
  ])
  const fullPath = path.join(artifactDir, 'full-song.mid')
  await fullDownload.saveAs(fullPath)
  const fullMidi = inspectMidi(await readFile(fullPath))
  assertSongMidi(fullMidi, { endTick: 15_360, beats: 32, noteCounts: [32, 32, 16, 96] })
  assert.deepEqual(pageErrors, [], 'Browser page should not report runtime errors')

  console.log(`Bar-loop export smoke passed: 3–4 bars = 8 beats / 3,840 ticks; full song = 32 beats / 15,360 ticks.`)
  console.log(`Artifacts: ${artifactDir}`)
} finally {
  await browser.close()
}
NODE

echo "Inspect artifacts: $artifact_dir"
