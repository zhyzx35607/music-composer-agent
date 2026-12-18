import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const sourcePath = resolve(import.meta.dirname, '../../examples/melody_transpose/雨后散步.mid')
const melodyName = '雨后散步·旋律'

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
  const midi = { format: read16(8), division: read16(12), tracks: [] }
  const trackCount = read16(10)
  let offset = 8 + read32(4)

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    assert.equal(bytes.toString('ascii', offset, offset + 4), 'MTrk')
    const end = offset + 8 + read32(offset + 4)
    const cursor = { offset: offset + 8 }
    const track = { name: '', notes: [], tempos: [], meters: [], programs: [], endTick: 0 }
    const active = new Map()
    let tick = 0
    let runningStatus = 0

    while (cursor.offset < end) {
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
        cursor.offset += size
        if (type === 0x03) track.name = payload.toString('utf8')
        if (type === 0x51 && size === 3) track.tempos.push({ tick, value: payload.readUIntBE(0, 3) })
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
      const queue = active.get(key) ?? []
      if (kind === 0x90 && velocity > 0) queue.push({ tick, pitch, velocity, channel })
      else {
        const started = queue.shift()
        if (started) track.notes.push({ ...started, duration: tick - started.tick })
      }
      active.set(key, queue)
    }

    track.notes.sort((left, right) => left.tick - right.tick || left.pitch - right.pitch)
    midi.tracks.push(track)
    offset = end
  }
  return midi
}

async function importMidi(page, filePath, trackName) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: '导入 MIDI', exact: true }).click(),
  ])
  await chooser.setFiles(filePath)
  const dialog = page.getByRole('dialog', { name: '检测到 MIDI 轨道' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radio', { name: new RegExp(trackName) }).check()
  await dialog.getByRole('button', { name: '在工作站中编辑选中轨道' }).click()
  await expect(dialog).toBeHidden()
}

test('真实工作站导入《雨后散步》，验证音域、移调试听、越界保护和移调 MIDI 导出', async ({ page }) => {
  test.setTimeout(180_000)
  const originalBytes = await readFile(sourcePath)
  const originalMidi = inspectMidi(originalBytes)
  const melodyIndex = originalMidi.tracks.findIndex((track) => track.name === melodyName)
  assert.ok(melodyIndex >= 0 && originalMidi.tracks[melodyIndex].notes.length)

  await page.addInitScript(() => {
    if (!sessionStorage.getItem('melody-transpose-smoke-initialized')) {
      localStorage.clear()
      sessionStorage.setItem('melody-transpose-smoke-initialized', 'true')
    }
    window.__scheduledAudioSources = 0
    window.__oscillatorFrequencies = []
    const sourceStart = AudioScheduledSourceNode.prototype.start
    AudioScheduledSourceNode.prototype.start = function (...args) {
      window.__scheduledAudioSources++
      return Reflect.apply(sourceStart, this, args)
    }
    const oscillatorStart = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (...args) {
      window.__oscillatorFrequencies.push(this.frequency.value)
      return Reflect.apply(oscillatorStart, this, args)
    }
  })
  await page.goto('/#/workstation')
  await importMidi(page, sourcePath, melodyName)
  await expect(page.getByRole('button', { name: melodyName, exact: true })).toBeVisible()

  const panel = page.locator('section[aria-labelledby="range-transpose-title"]')
  await page.getByLabel('移调有音高轨道').selectOption({ label: melodyName })
  await page.getByLabel('目标音域最低音').fill('62')
  await page.getByLabel('目标音域最高音').fill('74')
  await expect(panel.getByText('3 个音符', { exact: true })).toBeVisible()
  const candidate = panel.getByRole('button', { name: '+2 半音 · D4–D5', exact: true })
  await expect(candidate).toBeVisible()

  const semitonesInput = page.getByLabel('自选移调半音数')
  await panel.getByRole('button', { name: '升高一个半音', exact: true }).click()
  await expect(semitonesInput).toHaveValue('1')
  await panel.getByRole('button', { name: '降低一个半音', exact: true }).click()
  await expect(semitonesInput).toHaveValue('0')

  await candidate.click()
  await expect(semitonesInput).toHaveValue('2')
  await expect(candidate).toHaveAttribute('aria-pressed', 'true')
  const originalPlayCount = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听原版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(originalPlayCount)
  const transposedPlayCount = await page.evaluate(() => window.__scheduledAudioSources)
  await panel.getByRole('button', { name: '试听移调版' }).click()
  await expect.poll(() => page.evaluate(() => window.__scheduledAudioSources)).toBeGreaterThan(transposedPlayCount)
  await expect.poll(() => page.evaluate(() => window.__oscillatorFrequencies.some((frequency) =>
    Math.abs(frequency - 440 * 2 ** ((66 - 69) / 12)) < 0.01))).toBe(true)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  await semitonesInput.fill('-2')
  await page.evaluate(() => { window.__oscillatorFrequencies = [] })
  await panel.getByRole('button', { name: '试听移调版' }).click()
  await expect.poll(() => page.evaluate(() => window.__oscillatorFrequencies.some((frequency) =>
    Math.abs(frequency - 440 * 2 ** ((70 - 69) / 12)) < 0.01))).toBe(true)
  await page.getByRole('button', { name: '停止播放', exact: true }).click()

  const transposedPreview = panel.getByRole('button', { name: '试听移调版', exact: true })
  const saveRevision = panel.getByRole('button', { name: '另存为独立版本', exact: true })
  const exportTransposed = panel.getByRole('button', { name: '导出移调 MIDI', exact: true })
  await semitonesInput.fill('127')
  await expect(panel.getByRole('alert')).toContainText('16 个音符超出 MIDI 音高范围 0–127')
  await expect(transposedPreview).toBeDisabled()
  await expect(saveRevision).toBeDisabled()
  await expect(exportTransposed).toBeDisabled()
  await semitonesInput.fill('-127')
  await expect(panel.getByRole('alert')).toContainText('16 个音符超出 MIDI 音高范围 0–127')
  await expect(transposedPreview).toBeDisabled()
  await expect(saveRevision).toBeDisabled()
  await expect(exportTransposed).toBeDisabled()
  await panel.getByRole('button', { name: '恢复原始音高', exact: true }).click()
  await expect(semitonesInput).toHaveValue('0')
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(transposedPreview).toBeEnabled()
  await expect(saveRevision).toBeEnabled()
  await expect(exportTransposed).toBeEnabled()

  await page.getByRole('button', { name: '保存作品', exact: true }).click()
  const originalProject = await page.evaluate(() => localStorage.getItem('composer-v2.project'))
  await semitonesInput.fill('2')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    exportTransposed.click(),
  ])
  const exportedBytes = await readFile(await download.path())
  const exportedMidi = inspectMidi(exportedBytes)
  expect(exportedMidi.format).toBe(originalMidi.format)
  expect(exportedMidi.division).toBe(originalMidi.division)
  expect(exportedMidi.tracks.map(({ name, programs, tempos, meters, endTick }) => ({ name, programs, tempos, meters, endTick })))
    .toEqual(originalMidi.tracks.map(({ name, programs, tempos, meters, endTick }) => ({ name, programs, tempos, meters, endTick })))
  expect(exportedMidi.tracks.map((track, index) => track.notes.map((note) => index === melodyIndex
    ? { ...note, pitch: note.pitch - 2 }
    : note)))
    .toEqual(originalMidi.tracks.map((track) => track.notes))

  await panel.getByRole('button', { name: '另存为独立版本' }).click()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions') ?? '[]').length)).toBe(1)
  const revisionTitle = (await page.evaluate(() => JSON.parse(localStorage.getItem('composer-v2.revisions'))))[0].title

  await page.reload()
  await page.getByRole('button', { name: '重新打开作品', exact: true }).click()
  await expect(page.getByRole('button', { name: melodyName, exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('composer-v2.project'))).toBe(originalProject)
  const versionTree = page.locator('section').filter({ has: page.getByRole('heading', { name: '版本树' }) })
  await versionTree.getByRole('button', { name: revisionTitle }).click()
  await versionTree.getByRole('button', { name: '恢复到编辑器' }).click()

  await importMidi(page, await download.path(), melodyName)
  await expect(page.getByRole('button', { name: melodyName, exact: true })).toBeVisible()
  expect(await readFile(sourcePath)).toEqual(originalBytes)
})
