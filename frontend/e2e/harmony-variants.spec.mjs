import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const examplePath = resolve(import.meta.dirname, '../../examples/track_mix/after-rain.music.json')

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
  assert.equal(bytes.toString('ascii', 0, 4), 'MThd')
  const division = bytes.readUInt16BE(12)
  const trackCount = bytes.readUInt16BE(10)
  const tracks = []
  let offset = 8 + bytes.readUInt32BE(4)

  for (let index = 0; index < trackCount; index++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + bytes.readUInt32BE(offset + 4)
    const cursor = { offset: offset + 8 }
    const active = new Map()
    const notes = []
    let tick = 0
    let running = 0
    let name = ''

    while (cursor.offset < end) {
      tick += readVariableLength(bytes, cursor)
      let status = bytes[cursor.offset]
      if (status & 0x80) {
        cursor.offset++
        running = status < 0xf0 ? status : 0
      } else status = running

      if (status === 0xff) {
        const type = bytes[cursor.offset++]
        const length = readVariableLength(bytes, cursor)
        const payload = bytes.subarray(cursor.offset, cursor.offset + length)
        cursor.offset += length
        if (type === 3) name = payload.toString('utf8')
        if (type === 0x2f) break
        continue
      }
      if (status === 0xf0 || status === 0xf7) {
        cursor.offset += readVariableLength(bytes, cursor)
        continue
      }

      const command = status >> 4
      const channel = status & 15
      const pitch = bytes[cursor.offset++]
      const velocity = command === 0xc || command === 0xd ? 0 : bytes[cursor.offset++]
      if (command !== 8 && command !== 9) continue
      const key = `${channel}:${pitch}`
      const queue = active.get(key) ?? []
      if (command === 9 && velocity > 0) queue.push({ tick, pitch, velocity, channel })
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

function expectedNotes(track, division) {
  return track.notes.map(note => ({
    tick: Math.round(note.start * division),
    pitch: note.pitch,
    velocity: note.velocity,
    duration: Math.max(1, Math.round(note.duration * division)),
    channel: track.channel,
  })).sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
}

test('和声变体可生成试听、应用撤销、保存重开并导出 MIDI', async ({ page }) => {
  test.setTimeout(120_000)
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('harmony-variants-e2e-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('harmony-variants-e2e-initialized', 'true')
    }
    window.__harmonyAudioStarts = 0
    const start = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__harmonyAudioStarts++
      return Reflect.apply(start, this, args)
    }
  })

  await page.goto('/#/workstation')
  await page.getByLabel('打开乐谱或版本记录').setInputFiles(examplePath)
  const melodyName = '旋律一 · 雨滴'
  const melodyButton = page.getByRole('button', { name: melodyName, exact: true })
  await expect(melodyButton).toBeVisible()
  await melodyButton.click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()

  const original = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const originalMelody = original.tracks.find(track => track.name === melodyName)
  assert.ok(originalMelody?.notes.length)

  const panel = page.getByTestId('harmony-variants-panel')
  await expect(panel).toBeVisible()
  await page.getByTestId('harmony-variants-generate').click()
  const options = panel.getByRole('radio', { name: /和声方案/ })
  const optionCount = await options.count()
  assert.ok(optionCount > 0 && optionCount <= 3, `expected 1–3 generated options, got ${optionCount}`)
  await expect(panel.getByRole('radio', { name: '和声方案 1：下方三度' })).toBeChecked()

  const startsBeforePreview = await page.evaluate(() => window.__harmonyAudioStarts)
  await page.getByTestId('harmony-variant-preview-1').click()
  await expect(page.getByRole('button', { name: '暂停播放' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__harmonyAudioStarts)).toBeGreaterThan(startsBeforePreview)
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score),
    original,
    'generating and previewing a harmony does not modify the score',
  )

  await page.getByTestId('harmony-variant-apply-1').click()
  const harmonyName = '和声变体 · 下方三度'
  const harmonyButton = page.getByRole('button', { name: harmonyName, exact: true })
  await expect(harmonyButton).toBeVisible()
  await expect(harmonyButton).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const applied = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const appliedHarmony = applied.tracks.find(track => track.name === harmonyName)
  assert.equal(appliedHarmony?.role, 'harmony')
  assert.notEqual(appliedHarmony.channel, originalMelody.channel)
  assert.ok(appliedHarmony.notes.length)
  assert.deepEqual(applied.tracks.find(track => track.name === melodyName).notes, originalMelody.notes)

  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(harmonyButton).toHaveCount(0)
  await expect(melodyButton).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score),
    original,
    'undo removes the applied harmony track',
  )

  await page.getByRole('button', { name: '重做', exact: true }).click()
  await expect(harmonyButton).toBeVisible()
  await expect(harmonyButton).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  await expect(harmonyButton).toHaveCount(0)
  await expect(melodyButton).toHaveAttribute('aria-pressed', 'true')

  await melodyButton.click()
  await page.getByTestId('harmony-variants-generate').click()
  await page.getByTestId('harmony-variant-apply-1').click()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const draftScore = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const draftHarmony = draftScore.tracks.find(track => track.name === harmonyName)
  assert.ok(draftHarmony?.notes.length)

  const draftTitle = `和声变体 E2E-${Date.now()}`
  await page.getByRole('textbox', { name: '草稿名称', exact: true }).fill(draftTitle)
  await page.getByRole('button', { name: '另存为草稿', exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText(draftTitle, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重新打开', exact: true }).click()
  await expect(page.getByRole('button', { name: harmonyName, exact: true })).toBeVisible()
  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const reopened = await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.project')).score)
  const reopenedHarmony = reopened.tracks.find(track => track.name === harmonyName)
  assert.deepEqual(reopenedHarmony.notes, draftHarmony.notes, 'the applied harmony survives draft reopen')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 MIDI', exact: true }).click(),
  ])
  const midi = inspectMidi(await readFile(await download.path()))
  const exportedHarmony = midi.tracks.find(track => track.name === harmonyName)
  assert.ok(exportedHarmony?.notes.length)
  assert.deepEqual(exportedHarmony.notes, expectedNotes(reopenedHarmony, midi.division))

  await page.getByRole('button', { name: `删除草稿 ${draftTitle}`, exact: true }).click()
  await expect(page.getByText(draftTitle, { exact: true })).toHaveCount(0)
})
