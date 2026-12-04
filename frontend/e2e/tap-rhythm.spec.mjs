import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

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
  const format = read16(8)
  const trackCount = read16(10)
  const division = read16(12)
  const tracks = []
  let offset = 8 + read32(4)

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + read32(offset + 4)
    const cursor = { offset: offset + 8 }
    const noteOns = []
    let tick = 0
    let runningStatus = 0
    let name = ''

    while (cursor.offset < end) {
      tick += readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        runningStatus = status < 0xf0 ? status : 0
      } else {
        assert.ok(runningStatus, 'MIDI channel event has no running status')
        status = runningStatus
      }

      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const size = readVariableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + size)
        cursor.offset += size
        if (type === 0x03) name = payload.toString('utf8')
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        cursor.offset += readVariableLength(bytes, cursor)
        continue
      }

      const command = status >> 4
      const channel = status & 0x0f
      const pitch = bytes[cursor.offset++]
      const velocity = command === 0xc || command === 0xd ? 0 : bytes[cursor.offset++]
      if (command === 0x9 && velocity > 0) noteOns.push({ tick, pitch, velocity, channel })
    }

    tracks.push({ name, noteOns })
    offset = end
  }
  return { format, division, tracks }
}

async function timelineHits(timeline) {
  const markers = await timeline.getByRole('listitem').all()
  return Promise.all(markers.map(async marker => {
    const label = await marker.getAttribute('aria-label')
    const match = /^(Kick|Snare|Closed hat) at (\d+\.\d{2}) beats$/.exec(label ?? '')
    assert.ok(match, `unexpected timeline marker: ${label}`)
    return { pitch: { Kick: 36, Snare: 38, 'Closed hat': 42 }[match[1]], beat: Number(match[2]) }
  }))
}

test('records, previews, saves, reopens, exports, and auditions a tapped drum loop', async ({ page }) => {
  test.setTimeout(60_000)
  const loopBeats = 8
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('tap-rhythm-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('tap-rhythm-smoke-initialized', 'true')
    }
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  const recorder = page.getByRole('region', { name: 'Tap rhythm recorder' })
  await expect(recorder).toBeVisible()
  await page.getByLabel('Rhythm tempo BPM', { exact: true }).fill('120')
  await page.getByLabel('Loop length', { exact: true }).selectOption('2')
  await page.getByLabel('Count-in', { exact: true }).selectOption('1')
  await page.getByLabel('Quantization', { exact: true }).selectOption('sixteenth')
  const retainOriginal = page.getByLabel('Retain original timing', { exact: true })
  await expect(retainOriginal).not.toBeChecked()

  const recordStatus = recorder.locator('[aria-live="polite"]')
  await recordStatus.evaluate(element => {
    window.__tapRhythmStatuses = [element.textContent ?? '']
    new MutationObserver(() => window.__tapRhythmStatuses.push(element.textContent ?? ''))
      .observe(element, { childList: true, subtree: true, characterData: true })
  })
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await expect(recordStatus).toHaveText(/Count-in|Recording/)
  await expect(recordStatus).toHaveText('Recording · tap A / S / H', { timeout: 5_000 })
  const observedStatuses = await page.evaluate(() => window.__tapRhythmStatuses)
  assert.ok(observedStatuses.some(status => status.startsWith('Count-in · ')), 'recording should show its count-in')
  // Schedule real window keydown events; the app's A/S/H listener records each tap.
  await page.evaluate(() => {
    const presses = [[40, 'a'], [560, 's'], [1060, 'h'], [1770, 'a']]
    for (const [delay, key] of presses) {
      window.setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', {
        key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true,
      })), delay)
    }
  })
  await expect(recordStatus).toHaveText('Ready', { timeout: 5_000 })

  const originalTimeline = recorder.getByRole('list', { name: 'Original taps' })
  const quantizedTimeline = recorder.getByRole('list', { name: 'After sixteenth quantization' })
  await expect(originalTimeline.getByRole('listitem')).toHaveCount(4)
  await expect(quantizedTimeline.getByRole('listitem')).toHaveCount(4)
  const originalHits = await timelineHits(originalTimeline)
  const quantizedHits = await timelineHits(quantizedTimeline)
  assert.deepEqual(originalHits.map(hit => hit.pitch).sort(), [36, 36, 38, 42])
  assert.ok(quantizedHits.some(hit => !originalHits.some(original => original.pitch === hit.pitch && original.beat === hit.beat)),
    'quantized preview should show at least one moved tap')
  const originalSnare = await originalTimeline.getByRole('listitem', { name: /^Snare at / }).getAttribute('aria-label')
  assert.match(originalSnare ?? '', /^Snare at \d+\.\d{2} beats$/)

  await retainOriginal.check()
  await expect(recorder.getByText('Adding captured timing as tapped.')).toBeVisible()
  await retainOriginal.uncheck()
  await expect(recorder.getByText('Adding sixteenth-note quantized timing.')).toBeVisible()

  let scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: 'Preview original loop' }).click()
  await expect(recorder.getByText('Previewing loop')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)
  scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: 'Preview quantized loop' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)

  await page.getByRole('button', { name: 'Add loop to arrangement' }).click()
  await expect(page.getByRole('button', { name: 'Kit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Save project' }).click()
  await expect(page.getByRole('status')).toContainText(/saved/i)
  const savedProject = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null'))
  assert.ok(savedProject)
  const savedScore = savedProject.score
  const drumTrack = savedScore.tracks.find(track => track.name === 'Kit')
  assert.ok(drumTrack?.is_drum)
  assert.equal(drumTrack.channel, 9)
  const loopStart = savedScore.total_beats - loopBeats
  const savedTaps = drumTrack.notes.filter(note => note.start >= loopStart && note.start < loopStart + loopBeats)
    .map(note => ({ pitch: note.pitch, start: note.start, velocity: note.velocity }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const expectedSavedTaps = quantizedHits.map(({ pitch, beat }) => ({ pitch, start: loopStart + beat, velocity: 96 }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  assert.deepEqual(savedTaps, expectedSavedTaps)

  await page.reload()
  await page.getByRole('button', { name: 'Reopen project' }).click()
  await expect(page.getByRole('button', { name: 'Kit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'MIDI', exact: true }).click(),
  ])
  const exported = inspectMidi(await readFile(await download.path()))
  assert.equal(exported.format, 1)
  assert.equal(exported.division, 480)
  const exportedDrums = exported.tracks.find(track => track.name === 'Kit')
  assert.ok(exportedDrums)
  const exportedTaps = exportedDrums.noteOns.filter(note => note.channel === 9 &&
    note.tick >= loopStart * exported.division && note.tick < (loopStart + loopBeats) * exported.division)
    .map(note => ({ pitch: note.pitch, tick: note.tick, velocity: note.velocity }))
    .sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  const expectedExportedTaps = quantizedHits.map(({ pitch, beat }) => ({
    pitch, tick: Math.round((loopStart + beat) * exported.division), velocity: 96,
  })).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  assert.deepEqual(exportedTaps, expectedExportedTaps)

  await page.getByLabel('Upload melody MIDI').setInputFiles(await download.path())
  const importedTrack = page.getByLabel('Melody track', { exact: true })
  const drumOption = (await importedTrack.locator('option').allTextContents()).find(option => /^Kit \(\d+ notes\) · drums$/.test(option))
  assert.ok(drumOption, 'exported MIDI should reopen with its percussion track mapped to channel 10')
  await importedTrack.selectOption({ label: drumOption })
  scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: 'Play melody preview' }).click()
  await expect(page.getByRole('button', { name: 'Pause melody preview' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)
})
