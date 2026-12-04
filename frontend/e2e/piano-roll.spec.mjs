import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/piano_roll/short-melody.mid')

function readVariableLength(bytes, cursor) {
  let value = 0
  let byte
  do {
    byte = bytes[cursor.offset++]
    value = (value << 7) | (byte & 0x7f)
  } while (byte & 0x80)
  return value
}

function inspectMidi(bytes) {
  const read16 = (offset) => bytes.readUInt16BE(offset)
  const read32 = (offset) => bytes.readUInt32BE(offset)
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const format = read16(8)
  const trackCount = read16(10)
  const division = read16(12)
  let offset = 8 + read32(4)
  const tracks = []

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const length = read32(offset + 4)
    const end = offset + 8 + length
    const cursor = { offset: offset + 8 }
    let tick = 0
    let runningStatus = 0
    let name = ''
    const notes = []
    const tempos = []
    const active = new Map()

    while (cursor.offset < end) {
      tick += readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) cursor.offset++
      else {
        assert.ok(runningStatus, 'MIDI channel event has no running status')
        status = runningStatus
      }

      if (status === 0xff) {
        const metaType = bytes[cursor.offset++]
        const size = readVariableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + size)
        cursor.offset += size
        if (metaType === 0x03) name = payload.toString('utf8')
        if (metaType === 0x51 && size === 3) tempos.push({ tick, microseconds: payload.readUIntBE(0, 3) })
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
      if (kind !== 0x80 && kind !== 0x90) continue
      const key = `${channel}:${pitch}`
      const queue = active.get(key) ?? []
      if (kind === 0x90 && velocity > 0) queue.push({ tick, velocity, pitch, channel })
      else {
        const started = queue.shift()
        if (started) notes.push({ ...started, duration: tick - started.tick })
      }
      active.set(key, queue)
    }

    notes.sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
    tracks.push({ name, notes, tempos })
    offset = end
  }

  return { format, division, tracks }
}

function noteEvents(track) {
  return track.notes.map(({ tick, pitch, velocity, duration, channel }) => ({ tick, pitch, velocity, duration, channel }))
}

function tempoEvents(midi) {
  return midi.tracks.flatMap((track, index) => track.tempos.map((tempo) => ({ track: index, ...tempo })))
}

test('imports, edits, auditions, saves, reopens, and exports a MIDI melody', async ({ page }) => {
  test.setTimeout(60_000)
  const sourceBytes = await readFile(examplePath)
  const sourceMidi = inspectMidi(sourceBytes)
  const sourceMelody = sourceMidi.tracks.find((track) => track.name === 'Morning Sketch - Melody')
  const sourceBass = sourceMidi.tracks.find((track) => track.name === 'Warm Bass - untouched')
  assert.ok(sourceMelody?.notes.length)
  assert.ok(sourceBass?.notes.length)
  const originalNote = sourceMelody.notes.find((note) => note.tick >= sourceMidi.division * 6)
  assert.ok(originalNote)

  await page.addInitScript(() => {
    if (!sessionStorage.getItem('piano-roll-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('piano-roll-smoke-initialized', 'true')
    }
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await expect(page.getByRole('heading', { name: 'Playable variations' })).toBeVisible()
  await page.getByLabel('Upload melody MIDI').setInputFiles(examplePath)
  await expect(page.getByRole('button', { name: 'Morning Sketch - Melody', exact: true })).toBeVisible()
  const canvas = page.getByRole('img', { name: 'Selected track piano roll' })
  await canvas.scrollIntoViewIfNeeded()
  const originalDuration = originalNote.duration / sourceMidi.division
  const noteX = 58 + (originalNote.tick / sourceMidi.division) * 30 + 5
  const noteY = 30 + (84 - originalNote.pitch) * 18 + 9
  const editedNoteY = noteY - 18
  const sourcesBeforeAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await canvas.click({ position: { x: noteX, y: noteY } })
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeAudition)
  await expect(page.getByLabel('Note duration')).toBeVisible()
  await expect(page.getByText(new RegExp(`pitch ${originalNote.pitch}`))).toBeVisible()
  await canvas.press('ArrowUp')
  await expect(page.getByText(new RegExp(`pitch ${originalNote.pitch + 1}`))).toBeVisible()
  await page.getByLabel('Note duration').fill('0.75')
  await page.getByRole('button', { name: 'Undo' }).click()
  await canvas.click({ position: { x: noteX, y: editedNoteY } })
  await expect(page.getByText(`${originalDuration.toFixed(2)} beats`)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await canvas.click({ position: { x: noteX, y: noteY } })
  await expect(page.getByText(new RegExp(`pitch ${originalNote.pitch}`))).toBeVisible()
  await page.getByRole('button', { name: 'Redo' }).click()
  await page.getByRole('button', { name: 'Redo' }).click()
  const sourcesBeforeEditedAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await canvas.click({ position: { x: noteX, y: editedNoteY } })
  await expect(page.getByLabel('Note duration')).toHaveValue('0.75')
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeEditedAudition)

  await canvas.click({ position: { x: noteX, y: 15 } })
  const sourcesBeforeScorePlayback = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: 'Play score' }).click()
  await expect(page.getByRole('button', { name: 'Pause playback' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeScorePlayback)
  await page.waitForTimeout(350)
  const playheadX = await canvas.evaluate((element) => {
    const context = element.getContext('2d')
    if (!context) return -1
    const ratio = window.devicePixelRatio || 1
    const pixels = context.getImageData(0, 0, element.width, Math.min(element.height, 12 * ratio)).data
    let rightmost = -1
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] > 230 && pixels[index + 1] > 70 && pixels[index + 1] < 150 && pixels[index + 2] > 100) {
        rightmost = Math.max(rightmost, Math.floor(index / 4) % element.width)
      }
    }
    return rightmost / ratio
  })
  expect(playheadX).toBeGreaterThan(noteX + 5)
  await page.getByRole('button', { name: 'Stop playback' }).click()

  await page.getByRole('button', { name: 'Save project' }).click()
  await expect(page.getByRole('status')).toContainText(/saved/i)
  const savedProject = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null'))
  expect(savedProject).toBeTruthy()
  const editedSavedNote = savedProject.score.tracks[savedProject.selected_track].notes.find((note) => note.start === originalNote.tick / sourceMidi.division)
  expect(editedSavedNote).toMatchObject({ pitch: originalNote.pitch + 1, duration: 0.75 })
  await page.reload()
  await page.getByRole('button', { name: 'Reopen project' }).click()
  await expect(page.getByRole('button', { name: 'Morning Sketch - Melody', exact: true })).toBeVisible()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'MIDI', exact: true }).click(),
  ])
  const exportedMidi = inspectMidi(await readFile(await download.path()))
  expect(exportedMidi.format).toBe(sourceMidi.format)
  expect(exportedMidi.division).toBe(sourceMidi.division)
  expect(tempoEvents(exportedMidi)).toEqual(tempoEvents(sourceMidi))

  const exportedMelody = exportedMidi.tracks.find((track) => track.name === 'Morning Sketch - Melody')
  const exportedBass = exportedMidi.tracks.find((track) => track.name === 'Warm Bass - untouched')
  expect(exportedMelody).toBeTruthy()
  expect(exportedBass).toBeTruthy()
  expect(noteEvents(exportedBass)).toEqual(noteEvents(sourceBass))
  const expectedMelodyNotes = noteEvents(sourceMelody).map((note) => note.tick === originalNote.tick && note.pitch === originalNote.pitch
    ? { ...note, pitch: originalNote.pitch + 1, duration: Math.round(0.75 * sourceMidi.division) }
    : note).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  expect(noteEvents(exportedMelody)).toEqual(expectedMelodyNotes)
  const editedNote = exportedMelody.notes.find((note) => note.tick === originalNote.tick && note.pitch === originalNote.pitch + 1)
  expect(editedNote).toBeTruthy()
  expect(editedNote.duration).toBe(Math.round(0.75 * sourceMidi.division))

  await page.getByLabel('Upload melody MIDI').setInputFiles(await download.path())
  await expect(page.getByRole('button', { name: 'Morning Sketch - Melody', exact: true })).toBeVisible()
  await expect(page.getByText(/Original · Morning Sketch - Melody · 16 notes/)).toBeVisible()
})
