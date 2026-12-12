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
    const match = /^(底鼓|军鼓|闭合踩镲)，第 (\d+\.\d{2}) 拍$/.exec(label ?? '')
    assert.ok(match, `unexpected timeline marker: ${label}`)
    return { pitch: { 底鼓: 36, 军鼓: 38, 闭合踩镲: 42 }[match[1]], beat: Number(match[2]) }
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
    for (const Source of [OscillatorNode, AudioBufferSourceNode]) {
      const start = Source.prototype.start
      Source.prototype.start = function (...args) {
        window.__scheduledAudioSources++
        return Reflect.apply(start, this, args)
      }
    }
  })

  await page.goto('/#/workstation')
  const recorder = page.getByRole('region', { name: '节奏录制器' })
  await expect(recorder).toBeVisible()
  await page.getByLabel('节奏速度 BPM', { exact: true }).fill('120')
  await page.getByLabel('循环长度', { exact: true }).selectOption('2')
  await page.getByLabel('预备拍', { exact: true }).selectOption('1')
  await page.getByLabel('量化', { exact: true }).selectOption('sixteenth')
  const retainOriginal = page.getByLabel('保留原始时值', { exact: true })
  await expect(retainOriginal).not.toBeChecked()

  const recordStatus = recorder.locator('[aria-live="polite"]')
  await recordStatus.evaluate(element => {
    window.__tapRhythmStatuses = [element.textContent ?? '']
    new MutationObserver(() => window.__tapRhythmStatuses.push(element.textContent ?? ''))
      .observe(element, { childList: true, subtree: true, characterData: true })
  })
  await page.getByRole('button', { name: '录制', exact: true }).click()
  await expect(recordStatus).toHaveText(/预备拍|录制中/)
  await expect(recordStatus).toHaveText('录制中 · 按 A / S / H', { timeout: 5_000 })
  const observedStatuses = await page.evaluate(() => window.__tapRhythmStatuses)
  assert.ok(observedStatuses.some(status => status.startsWith('预备拍 · ')), 'recording should show its count-in')
  // Schedule real window keydown events; the app's A/S/H listener records each tap.
  await page.evaluate(() => {
    const presses = [[40, 'a'], [560, 's'], [1060, 'h'], [1770, 'a']]
    for (const [delay, key] of presses) {
      window.setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', {
        key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true,
      })), delay)
    }
  })
  await expect(recordStatus).toHaveText('就绪', { timeout: 5_000 })

  const originalTimeline = recorder.getByRole('list', { name: '原始节奏' })
  const quantizedTimeline = recorder.getByRole('list', { name: '量化后（十六分音符）' })
  await expect(originalTimeline.getByRole('listitem')).toHaveCount(4)
  await expect(quantizedTimeline.getByRole('listitem')).toHaveCount(4)
  const originalHits = await timelineHits(originalTimeline)
  const quantizedHits = await timelineHits(quantizedTimeline)
  assert.deepEqual(originalHits.map(hit => hit.pitch).sort(), [36, 36, 38, 42])
  assert.ok(quantizedHits.some(hit => !originalHits.some(original => original.pitch === hit.pitch && original.beat === hit.beat)),
    'quantized preview should show at least one moved tap')
  const originalSnare = await originalTimeline.getByRole('listitem', { name: /^军鼓，第 / }).getAttribute('aria-label')
  assert.match(originalSnare ?? '', /^军鼓，第 \d+\.\d{2} 拍$/)

  await retainOriginal.check()
  await expect(recorder.getByText('将按录制时值添加。')).toBeVisible()
  await retainOriginal.uncheck()
  await expect(recorder.getByText('将添加十六分音符量化的节奏。')).toBeVisible()

  let scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '试听原始循环' }).click()
  await expect(recorder.getByText('正在试听循环')).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)
  scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '试听量化循环' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)

  await page.getByRole('button', { name: '添加循环到编曲' }).click()
  await expect(page.getByRole('button', { name: 'Kit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '保存作品' }).click()
  await expect(page.getByText('作品已保存到此浏览器', { exact: true })).toBeVisible()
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
  await page.getByRole('button', { name: '重新打开作品' }).click()
  await expect(page.getByRole('button', { name: 'Kit', exact: true })).toHaveAttribute('aria-pressed', 'true')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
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

  await page.getByLabel('上传旋律 MIDI').setInputFiles(await download.path())
  const importedTrack = page.getByLabel('旋律轨道', { exact: true })
  const drumOption = (await importedTrack.locator('option').allTextContents()).find(option => /^Kit（\d+ 个音符） · 鼓轨$/.test(option))
  assert.ok(drumOption, 'exported MIDI should reopen with its percussion track mapped to channel 10')
  await importedTrack.selectOption({ label: drumOption })
  scheduledBefore = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '试听旋律' }).click()
  await expect(page.getByRole('button', { name: '暂停试听旋律' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(scheduledBefore)
})
