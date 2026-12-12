import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const projectRoot = resolve(import.meta.dirname, '../..')
const examplePath = resolve(projectRoot, 'examples/piano_roll/short-melody.mid')
const multiTrackMidiPath = resolve(projectRoot, 'examples/range_transpose/after-rain.mid')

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
    const meters = []
    const programChanges = []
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
        if (metaType === 0x58 && size >= 2) meters.push({ tick, meter: `${payload[0]}/${2 ** payload[1]}` })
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
        programChanges.push({ tick, channel, program: pitch })
        continue
      }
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
    tracks.push({ name, notes, tempos, meters, programChanges })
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

function meterEvents(midi) {
  return midi.tracks.flatMap((track, index) => track.meters.map((meter) => ({ track: index, ...meter })))
}

function trackMetadata(midi) {
  return midi.tracks.map(({ name, programChanges }) => ({ name, programChanges }))
}

async function openMidiImportDialog(page, filePath) {
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await fileChooser.setFiles(filePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  return dialog
}

async function chooseMidiTrack(dialog, trackName) {
  if (trackName) {
    const option = dialog.getByRole('radio', { name: new RegExp(trackName) })
    await expect(option).toBeVisible()
    await option.check()
  }
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
}

async function importMidiViaEditor(page, filePath, trackName) {
  const dialog = await openMidiImportDialog(page, filePath)
  await chooseMidiTrack(dialog, trackName)
}

test('导入、编辑、试听、保存重开并导出 MIDI 旋律', async ({ page }) => {
  test.setTimeout(180_000)
  const consoleErrors = []
  const pageErrors = []
  const serverErrors = []
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('response', response => { if (response.status() >= 500) serverErrors.push(`${response.status()} ${response.url()}`) })
  const sourceBytes = await readFile(multiTrackMidiPath)
  const sourceMidi = inspectMidi(sourceBytes)
  const sourceMelody = sourceMidi.tracks.find((track) => track.name === '雨天散步 - 旋律')
  const sourceHarmony = sourceMidi.tracks.find((track) => track.name === '和弦铺底')
  const sourceDrums = sourceMidi.tracks.find((track) => track.name === '轻节奏鼓轨')
  assert.ok(sourceMelody?.notes.length)
  assert.ok(sourceHarmony?.notes.length)
  assert.ok(sourceDrums?.notes.length)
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
  await expect(page.getByRole('heading', { name: '可播放变奏' })).toBeVisible()
  const importDialog = await openMidiImportDialog(page, multiTrackMidiPath)
  await expect(importDialog.locator('p')).toContainText('96 BPM')
  await expect(importDialog.getByRole('radio')).toHaveCount(sourceMidi.tracks.filter((track) => track.notes.length).length)
  const melodyOption = importDialog.getByRole('radio', { name: new RegExp(`${sourceMelody.name}.*${sourceMelody.notes.length} 个音符.*C4–C5`) })
  await expect(melodyOption).toBeVisible()
  await chooseMidiTrack(importDialog, sourceMelody.name)
  await expect(page.getByRole('button', { name: sourceMelody.name, exact: true })).toBeVisible()
  const canvas = page.getByRole('img', { name: '所选轨道钢琴卷帘' })
  await canvas.scrollIntoViewIfNeeded()
  const noteX = 58 + (originalNote.tick / sourceMidi.division) * 30 + 5
  const noteY = 30 + (84 - originalNote.pitch) * 18 + 9
  const sourcesBeforeAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await canvas.click({ position: { x: noteX, y: noteY } })
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeAudition)
  await expect(page.getByLabel('音符时值')).toBeVisible()
  await expect(page.getByText(new RegExp(`音高 ${originalNote.pitch}`))).toBeVisible()
  const noteDuration = page.getByLabel('音符时值')
  const originalDuration = originalNote.duration / sourceMidi.division
  const editedDuration = originalDuration === 0.5 ? 0.75 : 0.5
  await noteDuration.focus()
  await noteDuration.press('Home')
  for (let step = 0; step < editedDuration / 0.25 - 1; step += 1) await noteDuration.press('ArrowRight')
  await expect(noteDuration).toHaveValue(String(editedDuration))
  const sourcesBeforeEditedAudition = await page.evaluate(() => window.__scheduledAudioSources)
  await canvas.click({ position: { x: noteX, y: noteY } })
  await expect(noteDuration).toHaveValue(String(editedDuration))
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(sourcesBeforeEditedAudition)

  await canvas.click({ position: { x: noteX, y: 15 } })
  const sourcesBeforeScorePlayback = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '播放作品' }).click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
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
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await page.getByRole('button', { name: '保存作品' }).click()
  await expect(page.getByText('作品已保存到此浏览器', { exact: true })).toBeVisible()
  const savedProject = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null'))
  expect(savedProject).toBeTruthy()
  const editedSavedNote = savedProject.score.tracks[savedProject.selected_track].notes.find((note) => note.start === originalNote.tick / sourceMidi.division)
  expect(editedSavedNote).toMatchObject({ pitch: originalNote.pitch, duration: editedDuration })
  await page.reload()
  await page.getByRole('button', { name: '重新打开作品' }).click()
  await expect(page.getByRole('button', { name: sourceMelody.name, exact: true })).toBeVisible()

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const exportedMidi = inspectMidi(await readFile(await download.path()))
  expect(exportedMidi.format).toBe(sourceMidi.format)
  expect(exportedMidi.division).toBe(sourceMidi.division)
  expect(trackMetadata(exportedMidi)).toEqual(trackMetadata(sourceMidi))
  expect(tempoEvents(exportedMidi)).toEqual(tempoEvents(sourceMidi))

  const exportedMelody = exportedMidi.tracks.find((track) => track.name === sourceMelody.name)
  expect(exportedMelody).toBeTruthy()
  const exportedHarmony = exportedMidi.tracks.find((track) => track.name === sourceHarmony.name)
  const exportedDrums = exportedMidi.tracks.find((track) => track.name === sourceDrums.name)
  expect(exportedHarmony).toBeTruthy()
  expect(exportedDrums).toBeTruthy()
  expect(noteEvents(exportedHarmony)).toEqual(noteEvents(sourceHarmony))
  expect(noteEvents(exportedDrums)).toEqual(noteEvents(sourceDrums))
  const expectedMelodyNotes = noteEvents(sourceMelody).map((note) => note.tick === originalNote.tick && note.pitch === originalNote.pitch
    ? { ...note, duration: Math.round(editedDuration * sourceMidi.division) }
    : note).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  expect(noteEvents(exportedMelody)).toEqual(expectedMelodyNotes)
  const editedNote = exportedMelody.notes.find((note) => note.tick === originalNote.tick && note.pitch === originalNote.pitch)
  expect(editedNote).toBeTruthy()
  expect(editedNote.duration).toBe(Math.round(editedDuration * sourceMidi.division))

  await page.getByRole('button', { name: '保存版本', exact: true }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length)).toBe(1)
  const savedRevision = (await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]')))[0]
  expect(savedRevision.score.tracks.map(track => track.name)).toEqual(sourceMidi.tracks.filter(track => track.notes.length).map(track => track.name))
  const revisionMelody = savedRevision.score.tracks.find(track => track.name === sourceMelody.name)
  expect(revisionMelody.notes).toHaveLength(sourceMelody.notes.length)
  expect(revisionMelody.notes.find(note => note.start === originalNote.tick / sourceMidi.division))
    .toMatchObject({ pitch: originalNote.pitch, duration: editedDuration })

  await page.reload()
  const versionTree = page.locator('section').filter({ has: page.getByRole('heading', { name: '版本树' }) })
  await versionTree.getByRole('button', { name: new RegExp(savedRevision.title) }).click()
  await versionTree.getByRole('button', { name: '恢复到编辑器' }).click()
  const [reopenedDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const reopenedMidi = inspectMidi(await readFile(await reopenedDownload.path()))
  expect(trackMetadata(reopenedMidi)).toEqual(trackMetadata(exportedMidi))
  expect(reopenedMidi.tracks.map(noteEvents)).toEqual(exportedMidi.tracks.map(noteEvents))

  await importMidiViaEditor(page, await reopenedDownload.path(), sourceMelody.name)
  await expect(page.getByRole('button', { name: sourceMelody.name, exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: '所选轨道钢琴卷帘' })).toBeVisible()
  expect(consoleErrors).toEqual([])
  expect(pageErrors).toEqual([])
  expect(serverErrors).toEqual([])
})

test('分析目标音域、试听并另存移调版，往返导出时保留节奏力度与鼓轨', async ({ page }) => {
  test.setTimeout(240_000)
  const rangeTransposeExamplePath = resolve(projectRoot, 'examples/range_transpose/after-rain.mid')
  const sourceMidi = inspectMidi(await readFile(rangeTransposeExamplePath))
  const sourceMelody = sourceMidi.tracks.find((track) => track.name === '雨天散步 - 旋律')
  const sourceDrums = sourceMidi.tracks.find((track) => track.name === '轻节奏鼓轨')
  assert.ok(sourceMelody?.notes.length)
  assert.ok(sourceDrums?.notes.length)

  await page.addInitScript(() => {
    localStorage.clear()
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await importMidiViaEditor(page, rangeTransposeExamplePath)
  await expect(page.getByLabel('移调有音高轨道')).toBeVisible()
  await page.getByLabel('移调有音高轨道').selectOption({ label: '雨天散步 - 旋律' })

  const panel = page.locator('section[aria-labelledby="range-transpose-title"]')
  const rangeFields = panel.locator('div.grid.grid-cols-2').filter({ hasText: '移调前最低音' }).locator(':scope > div')
  await expect(rangeFields.nth(0).locator('b')).toHaveText('C4')
  await expect(rangeFields.nth(1).locator('b')).toHaveText('C5')
  await page.getByLabel('目标音域最低音').fill('62')
  await page.getByLabel('目标音域最高音').fill('74')
  await expect(rangeFields.nth(4).locator('b')).toHaveText('3 个音符')
  await expect(panel.getByRole('button').filter({ hasText: /半音 ·/ })).toHaveCount(1)
  await expect(panel.getByRole('button', { name: /^\+2 半音/ })).toBeVisible()

  await page.getByLabel('目标音域最低音').fill('64')
  await page.getByLabel('目标音域最高音').fill('67')
  await expect(panel.getByText(/跨度超过目标音域，无法仅靠整体移调/)).toBeVisible()
  await page.getByLabel('自选移调半音数').fill('2')
  await expect(page.getByLabel('自选移调半音数')).toHaveValue('2')
  await page.getByLabel('目标音域最低音').fill('62')
  await page.getByLabel('目标音域最高音').fill('74')
  await panel.getByRole('button', { name: /^\+2 半音/ }).click()

  const originalProjectSave = page.getByRole('button', { name: '保存作品', exact: true })
  await originalProjectSave.click()
  const originalProject = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  const originalScore = JSON.parse(originalProject).score
  const originalPlayCount = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听原版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources), { timeout: 15_000 }).toBeGreaterThan(originalPlayCount)
  const transposedPlayCount = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听移调版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources), { timeout: 15_000 }).toBeGreaterThan(transposedPlayCount)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await panel.getByRole('button', { name: '另存为独立版本' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length)).toBe(1)
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
  const revisions = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]'))
  expect(revisions).toHaveLength(1)
  expect(revisions[0].title).toContain('移调版 +2 半音')
  const savedAsNewScore = revisions[0].score
  expect(savedAsNewScore.tracks[0].notes.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity })))
    .toEqual(originalScore.tracks[0].notes.map(({ pitch, start, duration, velocity }) => ({ pitch: pitch + 2, start, duration, velocity })))
  expect(savedAsNewScore.tracks[1].notes).toEqual(originalScore.tracks[1].notes)

  const versionTree = page.locator('section').filter({ has: page.getByRole('heading', { name: '版本树' }) })
  await versionTree.getByRole('button', { name: /移调版 \+2 半音/ }).click()
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: '导出移调 MIDI' }).click(),
  ])
  const exportedMidi = inspectMidi(await readFile(await download.path()))
  expect(exportedMidi.format).toBe(sourceMidi.format)
  expect(exportedMidi.division).toBe(sourceMidi.division)
  expect(trackMetadata(exportedMidi)).toEqual(trackMetadata(sourceMidi))
  expect(tempoEvents(exportedMidi)).toEqual(tempoEvents(sourceMidi))
  const exportedMelody = exportedMidi.tracks.find((track) => track.name === sourceMelody.name)
  const exportedDrums = exportedMidi.tracks.find((track) => track.name === sourceDrums.name)
  expect(noteEvents(exportedMelody)).toEqual(noteEvents(sourceMelody).map((note) => ({ ...note, pitch: note.pitch + 2 })))
  expect(noteEvents(exportedDrums)).toEqual(noteEvents(sourceDrums))

  await importMidiViaEditor(page, await download.path())
  await expect(rangeFields.nth(0).locator('b')).toHaveText('D4')
  await expect(rangeFields.nth(1).locator('b')).toHaveText('D5')
  await expect(rangeFields.nth(4).locator('b')).toHaveText('0 个音符')
  await expect(page.getByRole('button', { name: sourceMelody.name, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: sourceDrums.name, exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)

  const [importedJsonDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON', exact: true }).click(),
  ])
  const importedScore = JSON.parse(await readFile(await importedJsonDownload.path(), 'utf8'))
  const firstTempo = tempoEvents(exportedMidi).sort((a, b) => a.tick - b.tick)[0]
  const firstMeter = meterEvents(exportedMidi).sort((a, b) => a.tick - b.tick)[0]
  assert.ok(firstTempo, 'exported MIDI contains tempo metadata')
  assert.ok(firstMeter, 'exported MIDI contains time-signature metadata')
  expect(importedScore.tempo_bpm).toBe(Math.round(60_000_000 / firstTempo.microseconds))
  expect(importedScore.time_signature).toBe(firstMeter.meter)

  const expectedImportedTracks = exportedMidi.tracks.flatMap(track => {
    const channels = [...new Set(track.notes.map(note => note.channel))]
    return channels.map(channel => {
      const channelNotes = track.notes.filter(note => note.channel === channel)
      const lastNoteTick = Math.max(...channelNotes.map(note => note.tick))
      const program = track.programChanges.filter(change => change.channel === channel && change.tick <= lastNoteTick).at(-1)?.program ?? 0
      return {
        name: channels.length > 1 ? `${track.name} · ch ${channel + 1}` : track.name,
        channel,
        program,
        is_drum: channel === 9,
        notes: channelNotes.map(({ pitch, tick, duration, velocity }) => ({
          pitch,
          start: tick / exportedMidi.division,
          duration: duration / exportedMidi.division,
          velocity,
        })),
      }
    })
  })
  const importedTrackSummaries = importedScore.tracks.map(({ name, channel, program, is_drum, notes }) => ({
    name, channel, program, is_drum,
    notes: notes.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity })),
  }))
  expect(importedTrackSummaries).toEqual(expectedImportedTracks)
  expect(importedScore.tracks.some(track => track.is_drum)).toBe(true)

  const [roundTripDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const roundTripMidi = inspectMidi(await readFile(await roundTripDownload.path()))
  expect(roundTripMidi.format).toBe(exportedMidi.format)
  expect(roundTripMidi.division).toBe(exportedMidi.division)
  expect(trackMetadata(roundTripMidi)).toEqual(trackMetadata(exportedMidi))
  expect(tempoEvents(roundTripMidi)).toEqual(tempoEvents(exportedMidi))
  expect(roundTripMidi.tracks.map(noteEvents)).toEqual(exportedMidi.tracks.map(noteEvents))
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
})

test('全曲降调可试听、另存并在重新打开后导出，鼓轨与原作保持不变', async ({ page }) => {
  test.setTimeout(180_000)
  const sourceMidi = inspectMidi(await readFile(multiTrackMidiPath))
  const sourceDrums = sourceMidi.tracks.find(track => track.name === '轻节奏鼓轨')
  const sourcePitchTracks = sourceMidi.tracks.filter(track => track.notes.length && track.name !== sourceDrums?.name)
  assert.equal(sourcePitchTracks.length, 2)
  assert.ok(sourceDrums?.notes.length)

  await page.addInitScript(() => {
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await page.evaluate(() => localStorage.clear())
  await importMidiViaEditor(page, multiTrackMidiPath)
  const panel = page.locator('section[aria-labelledby="range-transpose-title"]')
  await expect(panel).toBeVisible()
  await page.getByLabel('移调有音高轨道').selectOption('all')

  // 极端偏移必须明确阻止试听、另存和导出，并列出具体越界音符。
  await page.getByLabel('自选移调半音数').fill('127')
  const overflowAlert = panel.getByRole('alert').filter({ hasText: '已阻止试听、另存和导出' })
  await expect(overflowAlert).toContainText('请调整移调值')
  await overflowAlert.getByText('查看越界音符').click()
  await expect(overflowAlert).toContainText(sourcePitchTracks[0].name)
  await expect(panel.getByRole('button', { name: '试听移调版' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '另存为独立版本' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '导出移调 MIDI' })).toBeDisabled()

  await page.getByLabel('自选移调半音数').fill('-2')
  await expect(overflowAlert).toBeHidden()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const originalProject = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  const originalScore = JSON.parse(originalProject).score
  expect(originalScore.tracks.map(track => track.name)).toEqual(sourcePitchTracks.concat(sourceDrums).map(track => track.name))

  let audioSources = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听原版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources), { timeout: 15_000 }).toBeGreaterThan(audioSources)
  audioSources = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听移调版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources), { timeout: 15_000 }).toBeGreaterThan(audioSources)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await panel.getByRole('button', { name: '另存为独立版本' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length)).toBe(1)
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
  const revision = (await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]')))[0]
  expect(revision.title).toContain('移调版 -2 半音')
  const summarize = track => ({
    name: track.name,
    is_drum: track.is_drum,
    notes: track.notes.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity })),
  })
  const expectedSavedTracks = originalScore.tracks.map(track => ({
    ...summarize(track),
    notes: track.notes.map(({ pitch, start, duration, velocity }) => ({
      pitch: track.is_drum ? pitch : pitch - 2, start, duration, velocity,
    })),
  }))
  expect(revision.score.tracks.map(summarize)).toEqual(expectedSavedTracks)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: '导出移调 MIDI' }).click(),
  ])
  const exportedMidi = inspectMidi(await readFile(await download.path()))
  expect(trackMetadata(exportedMidi)).toEqual(trackMetadata(sourceMidi))
  expect(tempoEvents(exportedMidi)).toEqual(tempoEvents(sourceMidi))
  for (const track of sourceMidi.tracks) {
    const exportedTrack = exportedMidi.tracks.find(item => item.name === track.name)
    assert.ok(exportedTrack)
    const shift = track.notes.length && track.name !== sourceDrums.name ? -2 : 0
    expect(noteEvents(exportedTrack)).toEqual(noteEvents(track).map(note => ({ ...note, pitch: note.pitch + shift })))
  }

  await page.reload()
  await expect(page.getByRole('button', { name: '保存作品', exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
  const versionTree = page.locator('section').filter({ has: page.getByRole('heading', { name: '版本树' }) })
  await versionTree.getByRole('button', { name: /移调版 -2 半音/ }).click()
  await versionTree.getByRole('button', { name: '恢复到编辑器' }).click()
  const [reopenedDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const reopenedMidi = inspectMidi(await readFile(await reopenedDownload.path()))
  expect(trackMetadata(reopenedMidi)).toEqual(trackMetadata(exportedMidi))
  expect(reopenedMidi.tracks.map(noteEvents)).toEqual(exportedMidi.tracks.map(noteEvents))
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
})

test('在编辑器截取两小节练习四次，试听、导出并重新导入播放器', async ({ page }) => {
  test.setTimeout(120_000)
  const sourceBytes = await readFile(examplePath)
  const sourceMidi = inspectMidi(sourceBytes)
  const sourceMelody = sourceMidi.tracks.find((track) => track.name === 'Morning Sketch - Melody')
  assert.ok(sourceMelody?.notes.length)

  await page.addInitScript(() => {
    localStorage.clear()
    window.__scheduledAudioSources = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(start, this, args)
    }
  })
  await page.goto('/#/workstation')
  await importMidiViaEditor(page, examplePath)
  await page.getByRole('button', { name: '保存作品' }).click()
  const originalProjectScore = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null')?.score)
  expect(originalProjectScore).toBeTruthy()
  const originalScore = JSON.stringify(originalProjectScore)

  const panel = page.getByTestId('practice-excerpt-panel')
  await panel.scrollIntoViewIfNeeded()
  await panel.getByLabel('起始小节').fill('1')
  await panel.getByLabel('结束小节').fill('2')
  await panel.getByLabel('重复次数').fill('4')
  await panel.getByLabel('间隔小节').fill('1')
  const trackBoxes = panel.locator('input[type="checkbox"]')
  for (let index = 0; index < await trackBoxes.count(); index++) {
    if (await trackBoxes.nth(index).isChecked()) await trackBoxes.nth(index).uncheck()
  }
  await panel.getByLabel('Morning Sketch - Melody 轨道').check()
  await expect(page.getByTestId('practice-duration')).toContainText('11')

  const audioSourcesBeforePreview = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByTestId('practice-preview').click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(audioSourcesBeforePreview)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('practice-export').click(),
  ])
  const practiceMidi = inspectMidi(await readFile(await download.path()))
  const practiceTracks = practiceMidi.tracks.filter((track) => track.notes.length)
  expect(practiceTracks).toHaveLength(1)
  expect(practiceTracks[0].name).toBe(sourceMelody.name)

  const sourceMeter = meterEvents(sourceMidi).find(({ tick }) => tick === 0)?.meter ?? '4/4'
  const [numerator, denominator] = sourceMeter.split('/').map(Number)
  const measureTicks = sourceMidi.division * numerator * 4 / denominator
  const excerptTicks = measureTicks * 2
  const selectedNotes = sourceMelody.notes.flatMap((note) => {
    const start = Math.max(note.tick, 0)
    const end = Math.min(note.tick + note.duration, excerptTicks)
    return end > start ? [{ ...note, tick: start, duration: end - start }] : []
  })
  const expectedNotes = Array.from({ length: 4 }, (_, repetition) => selectedNotes.map((note) => ({
    tick: note.tick + repetition * (excerptTicks + measureTicks),
    pitch: note.pitch,
    velocity: note.velocity,
    duration: note.duration,
  }))).flat().sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  const exportedNotes = noteEvents(practiceTracks[0]).map(({ tick, pitch, velocity, duration }) => ({ tick, pitch, velocity, duration }))
  expect(exportedNotes).toEqual(expectedNotes)
  expect(tempoEvents(practiceMidi)).toEqual([{
    track: 0,
    tick: 0,
    microseconds: Math.round(60_000_000 / originalProjectScore.tempo_bpm),
  }])
  expect(meterEvents(practiceMidi)).toEqual([{
    track: 0,
    tick: 0,
    meter: originalProjectScore.time_signature,
  }])
  const expectedProgram = originalProjectScore.tracks.find(({ name }) => name === sourceMelody.name)?.program
  expect(expectedProgram).toBeDefined()
  const exportedProgram = practiceTracks[0].programChanges.filter(({ tick }) => tick === 0).at(-1)?.program ?? 0
  expect(exportedProgram).toBe(expectedProgram)

  const scoreAfterPractice = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('composer-v2.project') ?? 'null')?.score))
  expect(scoreAfterPractice).toBe(originalScore)

  await importMidiViaEditor(page, await download.path())
  await expect(page.getByRole('button', { name: sourceMelody.name, exact: true })).toBeVisible()
  await expect(page.getByText(new RegExp(`原版 · ${sourceMelody.name} · ${expectedNotes.length} 个音符`))).toBeVisible()
  const playerAudioSources = await page.evaluate(() => window.__scheduledAudioSources)
  await page.getByRole('button', { name: '播放作品' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(playerAudioSources)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()
})
