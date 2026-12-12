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
  const read16 = offset => bytes.readUInt16BE(offset)
  const read32 = offset => bytes.readUInt32BE(offset)
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const trackCount = read16(10)
  const division = read16(12)
  let offset = 8 + read32(4)
  const tracks = []

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex += 1) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + read32(offset + 4)
    const cursor = { offset: offset + 8 }
    let tick = 0
    let runningStatus = 0
    let name = ''
    const active = new Map()
    const notes = []

    while (cursor.offset < end) {
      tick += readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) cursor.offset += 1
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
      if (kind === 0x90 && velocity > 0) queue.push({ tick, pitch, velocity })
      else {
        const started = queue.shift()
        if (started) notes.push({ ...started, duration: tick - started.tick })
      }
      active.set(key, queue)
    }

    notes.sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
    tracks.push({ name, notes })
    offset = end
  }

  return { division, tracks }
}

async function exportMidi(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  return inspectMidi(await readFile(await download.path()))
}

function notesInBar(track, startTick, endTick) {
  return track.notes.filter(note => note.tick >= startTick && note.tick < endTick)
}

function rhythmInBar(track, barIndex, barTicks) {
  const startTick = barIndex * barTicks
  const endTick = startTick + barTicks
  return notesInBar(track, startTick, endTick).map(note => [
    note.tick - startTick,
    Math.min(note.duration, endTick - note.tick),
  ])
}

function inspectWav(bytes) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
  assert.equal(bytes.readUInt16LE(20), 1, 'WAV must use PCM encoding')
  const channels = bytes.readUInt16LE(22)
  const sampleRate = bytes.readUInt32LE(24)
  const bitsPerSample = bytes.readUInt16LE(34)
  const dataSize = bytes.readUInt32LE(40)
  assert.equal(bitsPerSample, 16)
  assert.equal(bytes.length, 44 + dataSize)
  assert.ok(dataSize > 0, 'WAV must contain audio samples')

  let peak = 0
  let squaredTotal = 0
  for (let offset = 44; offset < 44 + dataSize; offset += 2) {
    const sample = bytes.readInt16LE(offset)
    peak = Math.max(peak, Math.abs(sample))
    squaredTotal += sample * sample
  }

  return {
    channels,
    sampleRate,
    duration: dataSize / (sampleRate * channels * bitsPerSample / 8),
    peak,
    rms: Math.sqrt(squaredTotal / (dataSize / 2)),
  }
}

test('保存并应用命名节奏型，试听所选乐句并导出有效 WAV', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    localStorage.clear()
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources += 1
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(examplePath)

  const importDialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(importDialog).toBeVisible()
  await importDialog.getByRole('radio', { name: /Morning Sketch - Melody/ }).check()
  await importDialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(importDialog).toBeHidden()
  await expect(page.getByRole('img', { name: '所选轨道钢琴卷帘' })).toBeVisible()

  const initialMidi = await exportMidi(page)
  const melody = initialMidi.tracks.find(track => track.name === 'Morning Sketch - Melody')
  assert.ok(melody?.notes.length, 'example MIDI should contain an editable melody')
  const barTicks = initialMidi.division * 4
  const sourceBarIndex = 0
  const targetBarIndex = 1
  const sourceNotes = notesInBar(melody, sourceBarIndex * barTicks, (sourceBarIndex + 1) * barTicks)
  const originalTargetNotes = notesInBar(melody, targetBarIndex * barTicks, (targetBarIndex + 1) * barTicks)
  const sourceRhythm = rhythmInBar(melody, sourceBarIndex, barTicks)
  expect(sourceNotes).toHaveLength(8)
  expect(originalTargetNotes).toHaveLength(sourceNotes.length)

  const targetNote = originalTargetNotes[0]
  const canvas = page.getByRole('img', { name: '所选轨道钢琴卷帘' })
  const noteX = 58 + (targetNote.tick / initialMidi.division) * 30 + 1
  const highestPitch = Math.max(84, ...melody.notes.map(note => note.pitch))
  const noteY = 30 + (highestPitch - targetNote.pitch) * 18 + 9
  await canvas.scrollIntoViewIfNeeded()
  console.log('rhythm selection debug', targetNote, { noteX, noteY, highestPitch }, await canvas.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      canvas: { width: element.width, height: element.height },
      parents: [element.parentElement, element.parentElement?.parentElement].map(parent => parent && ({
        scrollLeft: parent.scrollLeft, scrollWidth: parent.scrollWidth, clientWidth: parent.clientWidth,
      })) }
  }))
  await canvas.evaluate((element, targetX) => {
    let parent = element.parentElement
    while (parent && parent.scrollWidth <= parent.clientWidth) parent = parent.parentElement
    if (parent) parent.scrollLeft = Math.max(0, Math.min(
      parent.scrollWidth - parent.clientWidth,
      targetX - parent.clientWidth / 2,
    ))
  }, noteX)
  await canvas.click({ position: { x: noteX, y: noteY }, force: true })
  const noteDuration = page.getByLabel('音符时值')
  await expect(noteDuration).toBeVisible()
  const editedTargetDuration = targetNote.duration / initialMidi.division === 0.25 ? 0.5 : 0.25
  await noteDuration.evaluate((element, duration) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(element, String(duration))
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, editedTargetDuration)
  await expect(noteDuration).toHaveValue(String(editedTargetDuration))

  const beforeApplyMidi = await exportMidi(page)
  const beforeApplyMelody = beforeApplyMidi.tracks.find(track => track.name === 'Morning Sketch - Melody')
  assert.ok(beforeApplyMelody)
  const targetNotesBefore = notesInBar(beforeApplyMelody, targetBarIndex * barTicks, (targetBarIndex + 1) * barTicks)
  expect(targetNotesBefore).toHaveLength(sourceNotes.length)
  expect(sourceRhythm).not.toEqual(rhythmInBar(beforeApplyMelody, targetBarIndex, barTicks))

  const patternPanel = page.getByTestId('rhythm-patterns-panel')
  await expect(patternPanel).toHaveCount(1)
  await patternPanel.getByLabel('起始小节').fill(String(sourceBarIndex + 1))
  await patternPanel.getByLabel('结束小节').fill(String(sourceBarIndex + 1))
  await patternPanel.getByLabel('节奏型名称').fill('Smoke melody rhythm')
  await patternPanel.getByRole('button', { name: '命名并保存当前范围节奏', exact: true }).click()

  const personalPatterns = patternPanel.getByLabel('选择个人节奏型')
  await expect(personalPatterns.locator('option', { hasText: 'Smoke melody rhythm' })).toHaveCount(1)
  await personalPatterns.selectOption({ label: 'Smoke melody rhythm' })
  await patternPanel.getByLabel('起始小节').fill(String(targetBarIndex + 1))
  await patternPanel.getByLabel('结束小节').fill(String(targetBarIndex + 1))
  await patternPanel.getByRole('button', { name: '应用到范围', exact: true }).click()

  const updatedMidi = await exportMidi(page)
  const updatedMelody = updatedMidi.tracks.find(track => track.name === 'Morning Sketch - Melody')
  assert.ok(updatedMelody)
  const sourcePattern = notesInBar(updatedMelody, sourceBarIndex * barTicks, (sourceBarIndex + 1) * barTicks)
  const targetNotesAfter = notesInBar(updatedMelody, targetBarIndex * barTicks, (targetBarIndex + 1) * barTicks)
  const targetStartTick = targetBarIndex * barTicks
  expect(targetNotesAfter).toHaveLength(targetNotesBefore.length)
  expect(targetNotesAfter.map(note => [note.pitch, note.velocity])).toEqual(
    targetNotesBefore.map(note => [note.pitch, note.velocity]),
  )
  expect(targetNotesAfter.map(note => note.tick - targetStartTick)).toEqual(
    sourcePattern.map(note => note.tick - sourceBarIndex * barTicks),
  )
  expect(targetNotesAfter.map(note => note.duration)).toEqual(
    sourceRhythm.map(([, duration]) => duration),
  )

  const sourcesBeforeAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await patternPanel.getByRole('button', { name: '试听范围', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeAudition)

  await page.getByRole('button', { name: '导出音频', exact: true }).click()
  const audioDialog = page.getByRole('dialog', { name: '导出音频' })
  await expect(audioDialog).toBeVisible()
  await audioDialog.getByLabel('文件格式').selectOption('wav')
  await audioDialog.getByLabel('音频文件名').fill('rhythm-pattern-smoke.wav')
  await audioDialog.getByTestId('audio-export-confirm').click()

  const player = page.getByTestId('audio-preview-player')
  await expect(player).toBeVisible()
  const [wavDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('audio-preview-download').click(),
  ])
  expect(wavDownload.suggestedFilename()).toBe('rhythm-pattern-smoke.wav')
  const wav = inspectWav(await readFile(await wavDownload.path()))
  expect(wav.channels).toBeGreaterThan(0)
  expect(wav.sampleRate).toBeGreaterThan(0)
  expect(wav.duration).toBeGreaterThan(1)
  expect(wav.peak).toBeGreaterThan(0)
  expect(wav.rms).toBeGreaterThan(0)
})
