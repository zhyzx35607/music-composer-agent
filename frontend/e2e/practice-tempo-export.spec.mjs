import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const division = 480
const tempoSourceName = 'tempo-map-complete.mid'
const noTempoSourceName = 'tempo-less-complete.mid'

function variableLength(value) {
  const bytes = [value & 0x7f]
  value >>>= 7
  while (value) {
    bytes.unshift((value & 0x7f) | 0x80)
    value >>>= 7
  }
  return bytes
}

function metaEvent(type, payload) {
  return [0xff, type, ...variableLength(payload.length), ...payload]
}

function textEvent(type, text) {
  return metaEvent(type, [...Buffer.from(text, 'utf8')])
}

function tempoEvent(mpqn) {
  return metaEvent(0x51, [(mpqn >>> 16) & 0xff, (mpqn >>> 8) & 0xff, mpqn & 0xff])
}

function trackChunk(events) {
  const ordered = [...events, { tick: 1920, bytes: [0xff, 0x2f, 0] }]
    .map((event, order) => ({ ...event, order }))
    .sort((left, right) => left.tick - right.tick || left.order - right.order)
  const body = []
  let previousTick = 0
  for (const event of ordered) {
    body.push(...variableLength(event.tick - previousTick), ...event.bytes)
    previousTick = event.tick
  }
  return Buffer.concat([
    Buffer.from('MTrk'),
    uint32(body.length),
    Buffer.from(body),
  ])
}

function uint16(value) {
  const bytes = Buffer.alloc(2)
  bytes.writeUInt16BE(value)
  return bytes
}

function uint32(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function makeMidi({ includeTempos }) {
  const conductorEvents = [
    { tick: 0, bytes: textEvent(0x03, 'Conductor') },
    { tick: 0, bytes: metaEvent(0x58, [4, 2, 24, 8]) },
  ]
  if (includeTempos) {
    conductorEvents.push(
      { tick: 0, bytes: tempoEvent(500_000) },
      { tick: 960, bytes: tempoEvent(600_000) },
    )
  }

  const pianoEvents = [
    { tick: 0, bytes: textEvent(0x03, 'Piano') },
    { tick: 0, bytes: [0xc0, 0] },
    { tick: 0, bytes: [0x90, 60, 91] },
    { tick: 480, bytes: [0x80, 60, 0] },
    { tick: 960, bytes: [0x90, 64, 82] },
    { tick: 1440, bytes: [0x80, 64, 0] },
  ]
  const bassEvents = [
    { tick: 0, bytes: textEvent(0x03, 'Bass') },
    { tick: 0, bytes: [0xc1, 40] },
    { tick: 240, bytes: [0x91, 48, 88] },
    { tick: 720, bytes: [0x81, 48, 0] },
    { tick: 1440, bytes: [0x91, 50, 79] },
    { tick: 1920, bytes: [0x81, 50, 0] },
  ]
  const tracks = [trackChunk(conductorEvents), trackChunk(pianoEvents), trackChunk(bassEvents)]
  return Buffer.concat([
    Buffer.from('MThd'), uint32(6), uint16(1), uint16(tracks.length), uint16(division), ...tracks,
  ])
}

function readVariableLength(bytes, cursor) {
  let value = 0
  let byte
  do {
    assert.ok(cursor.offset < bytes.length, 'truncated MIDI variable-length value')
    byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
  } while (byte & 0x80)
  return value
}

function inspectMidi(bytes) {
  const read16 = offset => bytes.readUInt16BE(offset)
  const read32 = offset => bytes.readUInt32BE(offset)
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const midi = { format: read16(8), division: read16(12), tracks: [] }
  let offset = 8 + read32(4)

  for (let trackIndex = 0; trackIndex < read16(10); trackIndex++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const trackEnd = offset + 8 + read32(offset + 4)
    const cursor = { offset: offset + 8 }
    const track = { name: '', notes: [], tempos: [], meters: [], programs: [], endTick: 0 }
    const activeNotes = new Map()
    let tick = 0
    let runningStatus = 0

    while (cursor.offset < trackEnd) {
      tick += readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) cursor.offset++
      else {
        assert.ok(runningStatus, 'MIDI channel event has no running status')
        status = runningStatus
      }

      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const size = readVariableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + size)
        assert.equal(payload.length, size, 'truncated MIDI metadata payload')
        cursor.offset += size
        if (type === 0x03) track.name = payload.toString('utf8')
        if (type === 0x51 && size === 3) track.tempos.push({ tick, mpqn: payload.readUIntBE(0, 3) })
        if (type === 0x58 && size >= 2) track.meters.push({ tick, value: `${payload[0]}/${2 ** payload[1]}` })
        if (type === 0x2f) track.endTick = tick
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        cursor.offset += readVariableLength(bytes, cursor)
        continue
      }

      runningStatus = status
      const kind = status & 0xf0
      const channel = status & 0x0f
      const pitch = bytes[cursor.offset++]
      const velocity = kind === 0xc0 || kind === 0xd0 ? 0 : bytes[cursor.offset++]
      if (kind === 0xc0) {
        track.programs.push({ tick, channel, program: pitch })
        continue
      }
      if (kind !== 0x80 && kind !== 0x90) continue
      const key = `${channel}:${pitch}`
      const queue = activeNotes.get(key) ?? []
      if (kind === 0x90 && velocity > 0) queue.push({ tick, pitch, velocity, channel })
      else {
        const started = queue.shift()
        if (started) track.notes.push({ ...started, duration: tick - started.tick })
      }
      activeNotes.set(key, queue)
    }

    track.notes.sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
    midi.tracks.push(track)
    offset = trackEnd
  }
  assert.equal(offset, bytes.length, 'unexpected bytes after MIDI tracks')
  return midi
}

function assertMusicPreserved(source, exported) {
  assert.equal(exported.format, source.format)
  assert.equal(exported.division, source.division)
  assert.equal(exported.tracks.length, source.tracks.length)
  assert.deepEqual(exported.tracks.map(({ name, notes, meters, programs, endTick }) => ({ name, notes, meters, programs, endTick })),
    source.tracks.map(({ name, notes, meters, programs, endTick }) => ({ name, notes, meters, programs, endTick })))
}

function midiDurationSeconds(midi) {
  const endTick = Math.max(...midi.tracks.flatMap(track => track.notes.map(note => note.tick + note.duration)))
  const tempos = midi.tracks.flatMap(track => track.tempos).sort((left, right) => left.tick - right.tick)
  let seconds = 0
  let cursorTick = 0
  let currentMpqn = 500_000
  for (const tempo of tempos) {
    if (tempo.tick > endTick) break
    seconds += (tempo.tick - cursorTick) / midi.division * currentMpqn / 1_000_000
    cursorTick = tempo.tick
    currentMpqn = tempo.mpqn
  }
  return seconds + (endTick - cursorTick) / midi.division * currentMpqn / 1_000_000
}

async function setupImport(page, fileName, bytes) {
  await page.goto('/#/workstation')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await chooser.setFiles({ name: fileName, mimeType: 'audio/midi', buffer: bytes })
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('selected-track-midi-panel')).toBeVisible()
  return dialog
}

async function downloadPractice(page, dialog, ratio, destination) {
  await dialog.getByTestId('practice-tempo-ratio').fill(String(ratio * 100))
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('practice-tempo-download').click(),
  ])
  const bytes = await readFile(await download.path())
  await writeFile(destination, bytes)
  return bytes
}

test('导入 JSON 作品后不再显示先前 MIDI 的练习速度面板', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceBytes = makeMidi({ includeTempos: true })
  const dialog = await setupImport(page, tempoSourceName, sourceBytes)
  await dialog.getByRole('button', { name: '关闭轨道选择' }).click()
  await expect(page.getByTestId('selected-track-midi-panel')).toBeVisible()

  const score = JSON.parse(await readFile(resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json'), 'utf8'))
  score.title = 'JSON 练习替换作品'
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '打开作品', exact: true }).click(),
  ])
  await chooser.setFiles({ name: 'replacement.music.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(score)) })

  await expect(page.getByRole('button', { name: /JSON 练习替换作品/ })).toBeVisible()
  await expect(page.getByTestId('selected-track-midi-panel')).toHaveCount(0)
})

test('重新打开本地作品后不再显示先前 MIDI 的练习速度面板', async ({ page }) => {
  test.setTimeout(120_000)
  const score = JSON.parse(await readFile(resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json'), 'utf8'))
  score.title = '本地练习替换作品'
  await page.addInitScript(savedScore => {
    localStorage.setItem('composer-v2.project', JSON.stringify({ score: savedScore }))
  }, score)

  const dialog = await setupImport(page, tempoSourceName, makeMidi({ includeTempos: true }))
  await dialog.getByRole('button', { name: '关闭轨道选择' }).click()
  await expect(page.getByTestId('selected-track-midi-panel')).toBeVisible()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()

  await expect(page.getByRole('button', { name: /本地练习替换作品/ })).toBeVisible()
  await expect(page.getByTestId('selected-track-midi-panel')).toHaveCount(0)
})

test('完整多轨 MIDI 在不同速度下保留全部音乐与控制事件', async ({ page }) => {
  test.setTimeout(120_000)
  const artifactDirectory = await mkdtemp(join(tmpdir(), 'practice-tempo-export-smoke-'))
  const originalBytes = makeMidi({ includeTempos: true })
  const sourceMidi = inspectMidi(originalBytes)
  await writeFile(join(artifactDirectory, tempoSourceName), originalBytes)
  assert.deepEqual(sourceMidi.tracks.map(track => track.name), ['Conductor', 'Piano', 'Bass'])
  assert.deepEqual(sourceMidi.tracks[0].tempos, [{ tick: 0, mpqn: 500_000 }, { tick: 960, mpqn: 600_000 }])
  assert.deepEqual(sourceMidi.tracks[0].meters, [{ tick: 0, value: '4/4' }])
  assert.deepEqual(sourceMidi.tracks.slice(1).map(track => track.notes.length), [2, 2])

  const dialog = await setupImport(page, tempoSourceName, originalBytes)
  await expect(dialog.getByTestId('selected-track-midi-track-1')).toBeChecked()
  await expect(dialog.getByTestId('selected-track-midi-track-2')).toBeChecked()

  for (const ratio of [0.5, 1, 1.25]) {
    const suffix = String(ratio).replace('.', '_')
    const outputBytes = await downloadPractice(page, dialog, ratio, join(artifactDirectory, `practice-${suffix}x.mid`))
    const outputMidi = inspectMidi(outputBytes)
    assertMusicPreserved(sourceMidi, outputMidi)
    assert.deepEqual(outputMidi.tracks[0].tempos, sourceMidi.tracks[0].tempos.map(tempo => ({
      ...tempo,
      mpqn: Math.round(tempo.mpqn / ratio),
    })))
  }

  const [fullSelectionDownload] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('selected-track-midi-download').click(),
  ])
  const selectedExport = await readFile(await fullSelectionDownload.path())
  await writeFile(join(artifactDirectory, 'selected-all-tracks.mid'), selectedExport)
  assert.deepEqual(selectedExport, originalBytes, 'selecting all music tracks should preserve source bytes exactly')

  await dialog.getByTestId('selected-track-midi-track-2').uncheck()
  await expect(dialog.getByTestId('selected-track-midi-track-1')).toBeChecked()
  await expect(dialog.getByTestId('selected-track-midi-track-2')).not.toBeChecked()
  const partialSelectionPractice = await downloadPractice(page, dialog, 0.5, join(artifactDirectory, 'practice-0_5x-with-bass-filtered.mid'))
  const partialSelectionMidi = inspectMidi(partialSelectionPractice)
  assertMusicPreserved(sourceMidi, partialSelectionMidi)
  assert.deepEqual(partialSelectionMidi.tracks[0].tempos, [{ tick: 0, mpqn: 1_000_000 }, { tick: 960, mpqn: 1_200_000 }])
  console.log(`MIDI tempo export artifacts: ${artifactDirectory}`)
})

test('没有显式速度事件的完整 MIDI 在半速导出时加入速度并加倍时长', async ({ page }) => {
  test.setTimeout(120_000)
  const artifactDirectory = await mkdtemp(join(tmpdir(), 'practice-tempo-export-no-tempo-'))
  const originalBytes = makeMidi({ includeTempos: false })
  const sourceMidi = inspectMidi(originalBytes)
  await writeFile(join(artifactDirectory, noTempoSourceName), originalBytes)
  assert.ok(sourceMidi.tracks.every(track => track.tempos.length === 0))

  const dialog = await setupImport(page, noTempoSourceName, originalBytes)
  const halfSpeedBytes = await downloadPractice(page, dialog, 0.5, join(artifactDirectory, 'practice-0_5x.mid'))
  const halfSpeedMidi = inspectMidi(halfSpeedBytes)
  assertMusicPreserved(sourceMidi, halfSpeedMidi)
  assert.deepEqual(halfSpeedMidi.tracks[0].tempos, [{ tick: 0, mpqn: 1_000_000 }])
  expect(midiDurationSeconds(halfSpeedMidi)).toBeCloseTo(midiDurationSeconds(sourceMidi) * 2, 8)
  console.log(`MIDI tempo export artifacts: ${artifactDirectory}`)
})
